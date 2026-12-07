"""Phone notifications: Web Push with VAPID. Ported from theta-app api/_parts/push.py.

Encryption and signing are done by `pywebpush` (RFC 8291 aes128gcm payload encryption via `http_ece`, and the
VAPID JWT via `py_vapid`, all on top of `cryptography`), as in theta-app. It is optional: without it
problem() says so and notify() sends nothing (returns 0). Install with `pip install pywebpush`.

Keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY from the environment (base64url: the 65-byte uncompressed public point
and the 32-byte private value, the same format theta-app uses, so its pair can be reused). Without them a pair is
generated once (needs `cryptography`) and kept in db settings ("vapid"). VAPID_SUBJECT is the contact the push
services see (mailto: or https:); Apple refuses a missing one.

Quiet hours come from settings ("quiet": [22, 7], "tz"): a non-urgent push waits (returns 0; the message is
still in the inbox), an urgent one (Red, the test push) goes through. Dead subscriptions (404/410) are dropped."""
import base64
import json
import os
import re
import time
from datetime import datetime
from urllib.parse import urlparse

db = None   # server.db, loaded on first use; tests put a fake here
DEFAULT_SUBJECT = "mailto:theta-protos@example.com"
DEFAULT_TZ = "America/Denver"   # the same default as persona.py / app.py settings
TTL = 3600
_PUSH_HOSTS = (("push.apple.com", "iPhone"), ("fcm.googleapis.com", "Android/Chrome"),
               ("push.services.mozilla.com", "Firefox"), ("notify.windows.com", "Windows"))


def _db():
    global db
    if db is None:
        from server import db as real
        db = real
    return db


def _clean(value):
    """Forgive the usual paste slips: spaces, line breaks and quotes."""
    return "".join((value or "").split()).strip("\"'")


def _unb64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


# ---------------------------------------------------------------- keys
def _generate():
    """A fresh VAPID pair (P-256) as {"public", "private"} base64url. Needs `cryptography`."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    key = ec.generate_private_key(ec.SECP256R1())
    return {"public": _b64(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)),
            "private": _b64(key.private_numbers().private_value.to_bytes(32, "big"))}


def _derive_public(private_b64):
    """The public point (65 bytes) that belongs to a raw private key. Needs `cryptography`."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    key = ec.derive_private_key(int.from_bytes(_unb64(private_b64), "big"), ec.SECP256R1())
    return key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def keys():
    """(public, private, where) where is 'env', 'db' or ''. Generates and saves a pair once if there is none."""
    pub, priv = _clean(os.environ.get("VAPID_PUBLIC_KEY")), _clean(os.environ.get("VAPID_PRIVATE_KEY"))
    if pub or priv:
        return pub, priv, "env"
    saved = _db().get_setting("vapid") or {}
    if saved.get("public") and saved.get("private"):
        return saved["public"], saved["private"], "db"
    try:
        pair = _generate()
    except ImportError:
        return "", "", ""
    _db().set_setting("vapid", pair)
    return pair["public"], pair["private"], "db"


def public_key():
    """The VAPID public key (base64url) the phone subscribes with, or "" if there can't be one."""
    pub, priv, _ = keys()
    return "" if _bad_keys(pub, priv) else pub


_NO_LIBRARY = "the push library isn't installed on the server: pip install pywebpush"


def _bad_keys(pub, priv):
    if not pub and not priv:
        return ("no VAPID keys, and they can't be generated without the `cryptography` package: "
                "pip install pywebpush (or set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY)")
    if not pub or not priv:
        missing = "VAPID_PUBLIC_KEY" if not pub else "VAPID_PRIVATE_KEY"
        return f"{missing} is missing: set both, or neither (then a pair is made for you)"
    try:
        p, k = _unb64(pub), _unb64(priv)
    except ValueError:
        return "a VAPID key isn't valid base64url: copy it again exactly"
    if len(p) == 32 and len(k) == 65:
        return "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are swapped"
    if len(p) != 65 or p[0] != 4:
        return "VAPID_PUBLIC_KEY isn't a valid public key (want 65 bytes, base64url)"
    if len(k) != 32:
        return "VAPID_PRIVATE_KEY isn't a valid private key (want 32 bytes, base64url)"
    return None


def problem():
    """Why phone notifications can't work right now, in plain words, or None. Never includes key material."""
    pub, priv, _ = keys()
    bad = _bad_keys(pub, priv)
    if bad:
        return bad
    try:
        import pywebpush  # noqa: F401
        import py_vapid  # noqa: F401
    except ImportError:
        return _NO_LIBRARY
    try:
        derived = _derive_public(priv)
    except ImportError:
        return _NO_LIBRARY
    except Exception:  # noqa: BLE001
        return "VAPID_PRIVATE_KEY isn't a usable P-256 key: generate a new pair"
    if derived != _unb64(pub):
        return "the two VAPID keys aren't a pair (one came from another pair): replace both"
    subject = (os.environ.get("VAPID_SUBJECT") or "").strip()
    if subject and not (re.fullmatch(r"mailto:[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", subject) or re.fullmatch(r"https://[^\s/]+\.[^\s]+", subject)):
        return ("VAPID_SUBJECT must be mailto:you@example.com or an https:// address; Apple refuses every push "
                "otherwise (it's set to something else now)")
    return None


# ---------------------------------------------------------------- subscriptions
def subscribe(sub):
    """Save a browser's PushSubscription ({endpoint, keys: {p256dh, auth}}). Returns {"ok": True} or {"ok": False, "error"}."""
    if isinstance(sub, dict) and isinstance(sub.get("subscription"), dict):
        sub = sub["subscription"]
    if not isinstance(sub, dict):
        return {"ok": False, "error": "a subscription object is needed"}
    endpoint, k = sub.get("endpoint") or "", sub.get("keys") or {}
    if not endpoint.startswith("https://") or not urlparse(endpoint).hostname:
        return {"ok": False, "error": "the subscription has no https endpoint"}
    if not k.get("p256dh") or not k.get("auth"):
        return {"ok": False, "error": "the subscription is missing its keys (p256dh, auth)"}
    clean = {"endpoint": endpoint, "keys": {"p256dh": k["p256dh"], "auth": k["auth"]}, "made": time.time()}
    for extra in ("device", "ua"):
        if sub.get(extra):
            clean[extra] = str(sub[extra])[:80]
    _db().drop_push_sub(endpoint)   # re-subscribing replaces, never duplicates
    _db().add_push_sub(clean)
    return {"ok": True}


def _name(sub):
    host = urlparse(sub.get("endpoint", "")).hostname or "?"
    return sub.get("device") or next((n for h, n in _PUSH_HOSTS if host.endswith(h)), host)


# ---------------------------------------------------------------- quiet hours
def user_tz():
    from zoneinfo import ZoneInfo
    for name in (_db().get_setting("tz"), os.environ.get("PROTOS_TZ"), DEFAULT_TZ):
        if name:
            try:
                return ZoneInfo(name)
            except Exception:  # noqa: BLE001  an unknown zone: try the next
                pass
    return datetime.now().astimezone().tzinfo


def user_now(now=None):
    return datetime.fromtimestamp(now if now is not None else time.time(), user_tz())


def quiet_now(now=None):
    """True inside quiet hours (settings "quiet": [start_hour, end_hour], e.g. [22, 7]; equal hours = none)."""
    q = _db().get_setting("quiet", [22, 7])
    try:
        a, b = int(q[0]), int(q[1])
    except (TypeError, ValueError, IndexError):
        return False
    if a == b:
        return False
    h = user_now(now).hour
    return a <= h < b if a < b else (h >= a or h < b)


# ---------------------------------------------------------------- sending
# ---------------------------------------------------------------- every message, pushed when the app isn't open
# Anything an agent says while the app is closed reaches the phone: a reply that finished after you left, a text
# Theta sent first, a worker's result, one agent writing to another, an escalation. Modules that push their own
# messages still do; a message pushed once is never pushed again. Non-urgent ones wait out quiet hours and go out
# as one notification when they end (flush_held, from the tick). "Open" means the app checked in within
# OPEN_SECONDS (its inbox poll, every 20 s while visible) or a reply is streaming to it right now.
import threading  # noqa: E402
from collections import OrderedDict  # noqa: E402

OPEN_SECONDS = 45
DELAY = 4.0          # a moment, so a module that pushes its own message does it first
_seen = {"t": 0.0}
_pushed = OrderedDict()
_lock = threading.Lock()
_held_lock = threading.Lock()   # two messages arriving together each read and wrote the held list: one was lost


def _hold(mid):
    with _held_lock:
        held = _db().get_setting("push_held") or []
        if mid not in held:
            _db().set_setting("push_held", (held + [mid])[-100:])


def seen_app(now=None):
    _seen["t"] = time.time() if now is None else now


def app_open(now=None):
    return ((time.time() if now is None else now) - _seen["t"]) < OPEN_SECONDS


def _mark(url):
    m = re.search(r"[?&]m=(\d+)", url or "")
    if m:
        with _lock:
            _pushed[int(m.group(1))] = True
            while len(_pushed) > 1000:
                _pushed.popitem(last=False)


def was_pushed(mid):
    with _lock:
        return int(mid) in _pushed


def _background():
    """Like the tick loop: on in the server, off in tests (PROTOS_TICK=0) unless PROTOS_PUSH_ALL=1."""
    return os.environ.get("PROTOS_PUSH_ALL") == "1" or os.environ.get("PROTOS_TICK", "1") != "0"


def on_message(msg):
    meta = msg.get("meta") or {}
    if msg.get("role") != "assistant" or meta.get("ack") or meta.get("silent") or not (msg.get("text") or "").strip():
        return
    if meta.get("a2a") and not about_user(msg.get("text")):  # agents talking among themselves: not a notification
        return
    if not _background():
        return
    t = threading.Timer(DELAY, _later, args=(msg,))
    t.daemon = True
    t.start()


def about_user(text):
    """Does an agent-to-agent message reference the user: you@home, "the user", or their name or nickname?"""
    t = str(text or "")
    if re.search(r"\byou@home\b|\bthe user\b|\buser'?s\b|\bthe owner\b|\bneeds you\b|\bask (?:them|the user)\b", t, re.I):
        return True
    try:
        from . import account
        p = account.profile() or {}
        names = {w for v in (p.get("name"), p.get("nickname")) for w in str(v or "").split() if len(w) >= 2}
    except Exception:  # noqa: BLE001
        names = set()
    return any(re.search(r"\b" + re.escape(n) + r"\b", t, re.I) for n in names)


def _sender(bot):
    try:
        from . import agents
        return (agents.get(bot) or {}).get("name") or "Theta"
    except Exception:  # noqa: BLE001
        return "Theta"


def push_message(msg, now=None):
    """Push one stored message now, unless it was pushed already or the app is open. Returns devices reached."""
    meta = msg.get("meta") or {}
    if was_pushed(msg["id"]) or app_open(now):
        return 0
    urgent = meta.get("level") == 4
    if not urgent and quiet_now(now):
        _hold(msg["id"])
        _mark(f"/?m={msg['id']}")
        return 0
    text = re.sub(r"[*_`#>]", "", msg.get("text") or "")
    return notify(_sender(msg.get("bot") or "theta"), text[:240], f"/?m={msg['id']}", urgent=urgent, now=now)


def _later(msg):
    try:
        push_message(msg)
    except Exception:  # noqa: BLE001
        pass


def flush_held(now=None):
    """When quiet hours end: what came in during them, as one notification."""
    with _held_lock:
        held = _db().get_setting("push_held") or []
        if not held or quiet_now(now):
            return 0
        _db().set_setting("push_held", [])
    first = _db().get_message(held[0]) or {}
    if len(held) == 1:
        body = re.sub(r"[*_`#>]", "", first.get("text") or "")[:240]
        title = _sender(first.get("bot") or "theta")
    else:
        title, body = "Theta", f"{len(held)} messages came in during quiet hours."
    return notify(title, body, f"/?m={held[0]}", urgent=False, now=now)


def _desktop_notify(title, body):
    """Send a native KDE/Linux desktop notification when running locally with PROTOS_DESKTOP_TOOLS=1."""
    try:
        from . import desktop_tools
        if not desktop_tools.enabled():
            return False
        import shutil
        import subprocess
        bin_path = shutil.which("notify-send")
        if not bin_path:
            return False
        cmd = [bin_path, "-a", "Theta"]
        icon = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "desktop", "icon.png")
        if os.path.exists(icon):
            cmd += ["-i", icon]
        cmd += [str(title or "Theta")[:100], str(body or "")[:240]]
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return True
    except Exception:  # noqa: BLE001
        return False


def notify(title, body, url="/", urgent=False, now=None, desktop=True):
    """Push to every subscribed device; returns how many got it. Non-urgent pushes wait out quiet hours (0).
    Quietly does nothing (0) until keys, the library and a subscription exist; the reason is in settings
    "push_error". Dead subscriptions (404/410) are dropped."""
    _mark(url)  # pushed (or held) once: the catch-all above won't send it again
    if not urgent and quiet_now(now):
        _db().set_setting("push_error", "quiet hours: held (not urgent)")
        m = re.search(r"[?&]m=(\d+)", url or "")
        if m:  # held, not dropped: it goes out when quiet hours end (flush_held)
            _hold(int(m.group(1)))
        return 0
    desktop_sent = _desktop_notify(title, body) if desktop else False
    why = problem()
    if why:
        _db().set_setting("push_error", why)
        return 1 if desktop_sent else 0
    subs = _db().push_subs()
    if not subs:
        _db().set_setting("push_error", "" if desktop_sent else "no device has subscribed yet")
        return 1 if desktop_sent else 0
    try:
        from py_vapid import Vapid02
        from pywebpush import WebPushException, webpush
    except ImportError:
        _db().set_setting("push_error", _NO_LIBRARY)
        return 0
    _, priv, _ = keys()
    vapid = Vapid02.from_raw(priv.encode())
    subject = os.environ.get("VAPID_SUBJECT") or DEFAULT_SUBJECT
    payload = json.dumps({"title": title, "body": (body or "")[:240], "url": url})
    sent, error, results = 0, "", []
    for sub in subs:
        wire = {"endpoint": sub["endpoint"], "keys": sub["keys"]}
        try:
            # high urgency: phones in Low Power Mode otherwise hold pushes back (theta-app does the same)
            r = webpush(wire, payload, vapid_private_key=vapid, vapid_claims={"sub": subject}, ttl=TTL, timeout=10,
                        headers={"Urgency": "high"})
            sent += 1
            results.append({"device": _name(sub), "ok": True, "code": getattr(r, "status_code", None)})
        except WebPushException as e:
            resp = getattr(e, "response", None)
            code = getattr(resp, "status_code", None)
            reason = ""
            try:
                reason = (resp.json() or {}).get("reason", "") if resp is not None else ""
            except Exception:  # noqa: BLE001
                reason = (getattr(resp, "text", "") or "")[:80]
            stale = code in (404, 410) or "mismatch" in reason.lower() or code == 400 and "vapid" in str(e).lower()
            if stale:   # gone, or signed up with an older key: drop it; the app signs up again on its next open
                _db().drop_push_sub(sub["endpoint"])
            if stale:
                why = "this phone's sign-up was old or made with a different key, so it was dropped: open Theta and it signs up again"
            elif code == 403 and "jwt" in reason.lower():
                why = "Apple refused Theta's signature (BadJwtToken): check VAPID_SUBJECT is mailto:you@example.com"
            else:
                why = f"the push service said {code}{' (' + reason + ')' if reason else ''}"
            error = why
            results.append({"device": _name(sub), "ok": False, "code": code, "why": why})
        except Exception as e:  # noqa: BLE001  network trouble shouldn't break a round
            error = f"push failed: {e!r}"[:160]
            results.append({"device": _name(sub), "ok": False, "code": None, "why": error})
    _db().set_setting("push_error", error)
    _db().set_setting("push_last", {"at": time.time(), "results": results})
    return sent + (1 if desktop_sent else 0)


def test():
    """Settings' test push: urgent, so quiet hours never hold it. {"ok", "sent", "error", "results"}."""
    why = problem()
    if why:
        return {"ok": False, "sent": 0, "error": why, "results": []}
    has_subs = bool(_db().push_subs())
    n = notify("Theta", "Test: notifications from Theta work. Real ones look like this.", "/", urgent=True)
    last = _db().get_setting("push_last") or {}
    results = list(last.get("results") or [])
    if not has_subs and n > 0:
        results.insert(0, {"device": "Linux Desktop", "ok": True, "code": 200})
        return {"ok": True, "sent": n,
                "error": "Desktop notification sent! To also get pushes on iPhone, open Theta on your iPhone Home Screen and tap Turn on.",
                "results": results}
    if not has_subs:
        return {"ok": False, "sent": 0, "error": "no device has subscribed yet: tap Turn on in the app first", "results": []}
    return {"ok": n > 0, "sent": n, "error": "" if n else (_db().get_setting("push_error") or "nothing was sent"),
            "results": results}
