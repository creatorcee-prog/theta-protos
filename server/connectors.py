"""Connectors: apps Theta reaches with the user's own credentials, entered once in Settings > Apps > <app>.

Three ways in, one registry (APPS), filled by the app_*.py modules with register():
- "key":     a key the user makes in the app itself (a personal access token, an API key, a bot token, plus a
             server address for self-hosted ones like Home Assistant and Plex). The app's check() runs before it's
             saved, so a wrong key is caught at once; it returns the account it belongs to ("@sam").
- "oauth":   the app's own sign-in (Slack, Spotify, Strava, Fitbit, Zoom, Dropbox). Whoever runs Theta registers a
             developer app once and sets <ID>_CLIENT_ID and <ID>_CLIENT_SECRET on the server, with the redirect
             <site>/api/apps/<id>/callback. Tokens refresh on their own.
- "browser": no API for people (Uber, DoorDash, Netflix...): the user signs in once in Theta's own browser (Settings
             opens it on the sign-in page), and Theta uses the site with its browse_* tools, approvals as always.

Credentials live in the database (setting "app:<id>"), are never sent to the app or the model, and are dropped by
DELETE. Every call goes through http(), which turns failures into a ToolError the model can read.

    GET    /api/apps/<id>            {id, name, kind, connected, account, fields, how, link, note}
    POST   /api/apps/<id>            {field: value...}  check and save (key apps)
    GET    /api/apps/<id>/start      begin the sign-in (oauth apps; a redirect)
    GET    /api/apps/<id>/callback   the app sends the user back here (oauth apps)
    DELETE /api/apps/<id>            forget it
"""
import base64
import json
import os
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

from . import db
from .tools import ToolError

APPS = {}
PUBLIC_ROUTES = {}  # each sign-in app's callback: the app sends the browser back here, maybe without Theta's cookie


def register(spec):
    """spec: id, name, cat, what, kind ("key" | "oauth" | "browser"), and by kind:
    key: fields [{key, label, secret, placeholder}], check(cred) -> account label, how (steps), link
    oauth: auth_url, token_url, scopes, extra (auth params), account(cred) -> label, basic (client auth in a header)
    browser: site (sign-in URL), domains (cookies that mean signed in)
    optional: home(cred, now) -> [{title, sub, image, url}] for Home's app tiles."""
    APPS[spec["id"]] = spec
    if spec.get("kind") == "oauth":
        PUBLIC_ROUTES[f"/api/apps/{spec['id']}/callback"] = route  # route() checks the one-time state
    return spec


def _key(app_id):
    return "app:" + app_id


def cred(app_id):
    v = db.get_setting(_key(app_id))
    return v if isinstance(v, dict) and v.get("ok") else None


def save(app_id, data):
    db.set_setting(_key(app_id), dict(data, ok=True, t=time.time()))


def forget(app_id):
    db.set_setting(_key(app_id), None)


def need(app_id):
    """The app's credentials, refreshed if they're an expiring sign-in; a ToolError the model can say if it isn't
    connected."""
    spec = APPS.get(app_id) or {}
    c = cred(app_id)
    if not c:
        raise ToolError(f"{spec.get('name', app_id)} isn't connected. The user connects it in Settings > Apps > "
                        f"{spec.get('name', app_id)}; say so in one line and offer what you can do without it.")
    if spec.get("kind") == "oauth" and c.get("expires") and time.time() > float(c["expires"]) - 60:
        c = _refresh(app_id, c)
    return c


# ---------------------------------------------------------------- HTTP


def http(method, url, headers=None, body=None, form=None, timeout=20, raw=False):
    """JSON in, JSON out (raw=True: bytes). Errors become a short ToolError: the status and the service's words."""
    data, hdrs = None, {"User-Agent": "Theta/1.0 (personal assistant)", "Accept": "application/json"}
    hdrs.update(headers or {})
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        hdrs["Content-Type"] = "application/x-www-form-urlencoded"
    elif body is not None:
        data = json.dumps(body).encode()
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = r.read(8_000_000)
    except urllib.error.HTTPError as e:
        why = ""
        try:
            j = json.loads(e.read(20000) or b"{}")
            why = j.get("message") or j.get("error_description") or j.get("error") or j.get("description") or ""
            why = why if isinstance(why, str) else json.dumps(why)[:200]
        except Exception:  # noqa: BLE001
            pass
        if e.code in (401, 403):
            raise ToolError(f"the service refused the key ({e.code}{': ' + why if why else ''}); it may have expired or "
                            "lack a permission. The user can reconnect in Settings > Apps.") from None
        raise ToolError(f"the service answered {e.code}{': ' + why[:200] if why else ''}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ToolError(f"couldn't reach the service ({getattr(e, 'reason', e)})") from None
    if raw:
        return out
    try:
        return json.loads(out or b"null")
    except ValueError:
        raise ToolError("the service sent something that isn't JSON") from None


def bearer(c, key="token"):
    return {"Authorization": "Bearer " + str(c.get(key) or "")}


def base_url(v):
    """A server address the user typed (Home Assistant, Plex): https:// or http:// only, no trailing slash."""
    v = str(v or "").strip().rstrip("/")
    if not re.fullmatch(r"https?://[^\s/]+(/[^\s]*)?", v):
        raise ValueError("the address must start with https:// (or http://), like https://home.example.com")
    return v


# ---------------------------------------------------------------- OAuth


def _client(app_id):
    up = app_id.upper()
    return os.environ.get(f"{up}_CLIENT_ID", ""), os.environ.get(f"{up}_CLIENT_SECRET", "")


def _redirect(req, app_id):
    from . import tools
    host = tools.public_url() or f"https://{req.environ.get('HTTP_HOST', 'localhost')}"
    return f"{host.rstrip('/')}/api/apps/{app_id}/callback"


def _token(app_id, form):
    spec = APPS[app_id]
    cid, sec = _client(app_id)
    headers = {}
    if spec.get("basic"):
        headers["Authorization"] = "Basic " + base64.b64encode(f"{cid}:{sec}".encode()).decode()
    else:
        form = dict(form, client_id=cid, client_secret=sec)
    t = http("POST", spec["token_url"], headers=headers, form=form)
    if spec.get("token_path"):  # Slack puts the user's token under authed_user
        t = dict(t, **(t.get(spec["token_path"]) or {}))
    if not t or not t.get("access_token"):
        raise ToolError("the sign-in didn't return a token")
    return t


def _store_token(app_id, t, old=None):
    c = dict(old or {})
    c["token"] = t["access_token"]
    if t.get("refresh_token"):
        c["refresh"] = t["refresh_token"]
    c["expires"] = time.time() + float(t["expires_in"]) if t.get("expires_in") else None
    return c


def _refresh(app_id, c):
    if not c.get("refresh"):
        return c
    t = _token(app_id, {"grant_type": "refresh_token", "refresh_token": c["refresh"]})
    c = _store_token(app_id, t, c)
    save(app_id, c)
    return c


# ---------------------------------------------------------------- what Settings and Home see


def _browser_on(spec):
    try:
        from . import browser
        sites = browser.signed_in_sites()
    except Exception:  # noqa: BLE001
        return False
    return any(any(h == d or h.endswith("." + d) for d in spec.get("domains") or ()) for h in sites)


def status(app_id):
    spec = APPS[app_id]
    c = cred(app_id)
    kind = spec["kind"]
    out = {"id": app_id, "name": spec["name"], "cat": spec.get("cat", "Other"), "what": spec.get("what", ""),
           "kind": kind, "how": spec.get("how", ""), "link": spec.get("link", "")}
    if kind == "browser":
        out.update(connected=_browser_on(spec), site=spec.get("site", ""))
    elif kind == "via":  # works through another app (Philips Hue through Home Assistant)
        out.update(connected=bool(cred(spec["via"])), via=spec["via"])
    else:
        out.update(connected=bool(c), account=(c or {}).get("account", ""))
    if kind == "key":
        out["fields"] = [{k: f.get(k) for k in ("key", "label", "secret", "placeholder")} for f in spec.get("fields") or []]
    if kind == "oauth":
        ready = all(_client(app_id))
        out["ready"] = ready
        if not ready and not c:
            out["note"] = (f"Set {app_id.upper()}_CLIENT_ID and {app_id.upper()}_CLIENT_SECRET on the server (a "
                           f"developer app at {spec.get('link', 'the app')}, redirect URL /api/apps/{app_id}/callback).")
    return out


def connections():
    return [dict(status(i), setup=APPS[i]["kind"]) for i in APPS]


def context(bot, now):
    on = [s["name"] for s in (status(i) for i in APPS) if s.get("connected")]
    return ("Connected apps: " + ", ".join(on) + ". Use their tools; for browser apps, Theta's browser is signed in.") if on else ""


def home(now):
    """Small tiles from connected apps for Home (each app's home(), best effort, quick)."""
    tiles = []
    for i, spec in APPS.items():
        fn, c = spec.get("home"), cred(i)
        if not fn or not c:
            continue
        try:
            for t in (fn(c, now) or [])[:3]:
                tiles.append(dict(t, app=i, name=spec["name"]))
        except Exception:  # noqa: BLE001  one app down: Home still opens
            continue
    return tiles[:12]


# ---------------------------------------------------------------- the route


def route(req, start):
    from .app import HTTPError, respond_json
    rest = req.path[len("/api/apps/"):].strip("/")
    app_id, _, action = rest.partition("/")
    if app_id not in APPS:
        raise HTTPError(404, "no such app")
    spec = APPS[app_id]
    if action == "start" and spec["kind"] == "oauth":
        cid, _sec = _client(app_id)
        if not cid:
            raise HTTPError(503, status(app_id).get("note") or "not set up on the server")
        state = secrets.token_urlsafe(18)
        db.set_setting("app_oauth_state", {"state": state, "app": app_id, "t": time.time()})
        q = {"client_id": cid, "redirect_uri": _redirect(req, app_id), "response_type": "code", "state": state}
        if spec.get("scopes"):
            q[spec.get("scope_param", "scope")] = spec.get("scope_sep", " ").join(spec["scopes"])
        q.update(spec.get("extra") or {})
        start("302 Found", [("Location", spec["auth_url"] + "?" + urllib.parse.urlencode(q)), ("Cache-Control", "no-store")])
        return [b""]
    if action == "callback" and spec["kind"] == "oauth":
        st = db.get_setting("app_oauth_state") or {}
        ok = (st.get("app") == app_id and req.query.get("state") and secrets.compare_digest(str(st.get("state")), req.query.get("state"))
              and time.time() - float(st.get("t") or 0) < 900 and req.query.get("code"))
        db.set_setting("app_oauth_state", None)
        dest = "/?"
        if ok:
            try:
                t = _token(app_id, {"grant_type": "authorization_code", "code": req.query["code"], "redirect_uri": _redirect(req, app_id)})
                c = _store_token(app_id, t)
                c["account"] = str((spec.get("account") or (lambda _c: ""))(c) or "")[:80]
                save(app_id, c)
                dest += "app_connected=" + app_id
            except ToolError as e:
                dest += "app_failed=" + urllib.parse.quote(str(e)[:120])
        else:
            dest += "app_failed=" + urllib.parse.quote("the sign-in didn't finish")
        start("302 Found", [("Location", dest), ("Cache-Control", "no-store")])
        return [b""]
    if action:
        raise HTTPError(404, "not found")
    if req.method == "GET":
        return respond_json(start, status(app_id))
    if req.method == "DELETE":
        forget(app_id)
        return respond_json(start, status(app_id))
    if req.method == "POST" and spec["kind"] == "key":
        body = req.json() or {}
        c = {}
        for f in spec.get("fields") or []:
            v = str(body.get(f["key"]) or "").strip()
            if not v and not f.get("optional"):
                raise HTTPError(400, f"{f['label']} is empty")
            c[f["key"]] = v
        try:
            if spec.get("clean"):
                c = spec["clean"](c)
            account = spec["check"](c)
        except (ValueError, ToolError) as e:
            raise HTTPError(400, f"That didn't work: {e}") from None
        c["account"] = str(account or "")[:80]
        save(app_id, c)
        return respond_json(start, status(app_id))
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/apps/": route}
