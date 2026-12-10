"""WSGI app + threaded dev server for theta-protos (see docs/SPEC.md).

    python -m server            # PORT (default 8780), HOST (default 0.0.0.0)

Serves the phone app from web/ and the JSON API under /api/. POST /api/chat
streams Server-Sent Events. push.py and proactive.py are optional modules
imported lazily; their routes answer 501 until they exist.

Tool turns (docs/HARNESS-PLAN.md, Builder B): when a message looks like it needs a tool
(tools.relevant), the chat handler runs agent.run instead of a plain stream. "send"-risk tools
only ever create a pending approval; POST /api/approve {id, decision} (the card's own buttons; never chat
text) runs the stored action
exactly as stored, without asking the model again. Approvals expire after 24 h. Jobs ("remind me
in 10 minutes") are run by the ticker every JOB_SECONDS.
"""

import hmac
import inspect
import json
import mimetypes
import os
import queue
import re
import socketserver
import sys
import threading
import time
import traceback
import urllib.parse
from http.cookies import SimpleCookie
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from . import __version__, agent, db, models, persona, router, tools

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_BODY = 12 * 1024 * 1024  # images can be attached to chat
MAX_TOKENS = int(os.environ.get("PROTOS_MAX_TOKENS", "1200"))
TICK_SECONDS = 300
JOB_SECONDS = 30   # due reminders are checked this often (a "remind me in 2 minutes" can't wait 5)
PING_SECONDS = 15
APPROVAL_TTL = agent.APPROVAL_TTL  # 24 h
_APPROVE_TEXT = re.compile(r"^\s*(approve|deny):(\d{1,12})\s*$", re.I)

class _BotIds:
    """The agents that exist now (Theta and the ones the user made, server/agents.py), read live wherever a bot id
    is checked: `bot in BOT_IDS`."""
    def __contains__(self, bot):
        from . import agents
        return bot in agents.ids()

    def __iter__(self):
        from . import agents
        return iter(sorted(agents.ids()))


BOT_IDS = _BotIds()

SETTINGS_DEFAULTS = {"proactive": True, "quiet": [22, 7], "tz": persona.DEFAULT_TZ, "loc": None, "bot_name": "Theta", "texts_auto": False,
                     "developer": True,
                     "subagent_daily_usd": 0.25, "helpers": True, "two_drafts": False, "lookahead": True,
                     "initiative_on": True, "initiative_hours": 3,
                     "pc_perm": "auto"}  # chat pill: request | default | auto | turbo (server/desktop_tools.py)  # helpers: a worker reads every message (server/helpers.py)  # what all workers together may spend a day (server/workers.py)  # developer details (setup steps, env vars, models, tokens): the owner's account

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
       "font-src 'self' data:; connect-src 'self'; frame-src 'self' https: http:; manifest-src 'self'; worker-src 'self'; media-src 'self' blob:; "
       "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
SECURITY_HEADERS = [
    ("Content-Security-Policy", CSP),
    ("X-Content-Type-Options", "nosniff"),
    ("X-Frame-Options", "DENY"),
    ("Referrer-Policy", "no-referrer"),
    ("Permissions-Policy", "geolocation=(self), camera=(self), microphone=(self)"),
    ("Cross-Origin-Opener-Policy", "same-origin"),
]

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("image/svg+xml", ".svg")


class HTTPError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


_STATUS = {200: "200 OK", 204: "204 No Content", 400: "400 Bad Request", 401: "401 Unauthorized",
           403: "403 Forbidden", 404: "404 Not Found", 405: "405 Method Not Allowed", 409: "409 Conflict",
           413: "413 Payload Too Large", 500: "500 Internal Server Error", 501: "501 Not Implemented",
           502: "502 Bad Gateway", 503: "503 Service Unavailable"}


def web_dir():
    return os.environ.get("PROTOS_WEB") or os.path.join(ROOT, "web")


def log(*a):
    print("[protos]", *a, file=sys.stderr, flush=True)


# ---- request helpers

class Req:
    def __init__(self, environ):
        self.env = environ
        self.method = environ.get("REQUEST_METHOD", "GET").upper()
        self.path = environ.get("PATH_INFO", "/") or "/"
        self.query = {k: v[-1] for k, v in urllib.parse.parse_qs(environ.get("QUERY_STRING", "")).items()}
        self._body = None
        self.upgrade_cookie = None  # set by authed() to swap an old key cookie for a session token

    def header(self, name):
        return self.env.get("HTTP_" + name.upper().replace("-", "_"))

    def cookie(self, name):
        raw = self.env.get("HTTP_COOKIE")
        if not raw:
            return None
        try:
            c = SimpleCookie()
            c.load(raw)
        except Exception:
            return None
        return c[name].value if name in c else None

    def json(self):
        if self._body is None:
            try:
                n = int(self.env.get("CONTENT_LENGTH") or 0)
            except ValueError:
                n = 0
            if n > MAX_BODY:
                raise HTTPError(413, "request too large")
            raw = self.env["wsgi.input"].read(n) if n > 0 else b""
            if not raw.strip():
                self._body = {}
            else:
                try:
                    self._body = json.loads(raw.decode("utf-8"))
                except (ValueError, UnicodeDecodeError):
                    raise HTTPError(400, "body must be JSON") from None
            if not isinstance(self._body, dict):
                raise HTTPError(400, "body must be a JSON object")
        return self._body

    def https(self):
        return (self.env.get("wsgi.url_scheme") == "https" or
                (self.header("X-Forwarded-Proto") or "").lower() == "https")

    def int_arg(self, name, default=None, lo=None, hi=None):
        v = self.query.get(name)
        if v in (None, ""):
            return default
        try:
            n = int(v)
        except ValueError:
            raise HTTPError(400, f"{name} must be an integer") from None
        if lo is not None:
            n = max(lo, n)
        if hi is not None:
            n = min(hi, n)
        return n


def _headers(content_type, extra=None):
    h = [("Content-Type", content_type)] + SECURITY_HEADERS
    return h + list(extra or [])


def respond_json(start, obj, status=200, extra=None):
    body = json.dumps(obj, ensure_ascii=False).encode()
    start(_STATUS.get(status, f"{status} Error"),
          _headers("application/json; charset=utf-8",
                   [("Content-Length", str(len(body))), ("Cache-Control", "no-store")] + list(extra or [])))
    return [body]


# Wrong-key lockout. The server can sit on a public address (Railway), so guessing the app key is capped for
# everyone at once: after LOCK_FAILS wrong keys within LOCK_WINDOW seconds, the key itself is refused until the window
# passes (counting all callers together can't be dodged by changing addresses). A signed-in device never carries the
# key: /api/login and passkeys hand it a random session token instead, and tokens skip the lockout (256 random bits
# can't be guessed), so a guesser can delay a brand-new sign-in for a few minutes but can't lock out the owner's
# phone. Old cookies that still hold the key keep working and are swapped for a token on their next request.
LOCK_FAILS, LOCK_WINDOW = 20, 600
SESSIONS = "sessions"  # setting: {sha256(token): {"t": created}}; never in backups (account.SECRET_SETTINGS)
_fails = []
_fails_lock = threading.Lock()


def _locked(now=None):
    now = time.time() if now is None else now
    with _fails_lock:
        _fails[:] = [t for t in _fails if now - t < LOCK_WINDOW]
        return len(_fails) >= LOCK_FAILS


def _failed(now=None):
    with _fails_lock:
        _fails.append(time.time() if now is None else now)


def _tok_hash(tok):
    import hashlib
    return hashlib.sha256(tok.encode()).hexdigest()


def new_session():
    """A fresh session token for a device that just proved it has the key (login, passkey)."""
    import secrets
    tok = "s." + secrets.token_urlsafe(32)
    v = db.get_setting(SESSIONS)
    v = v if isinstance(v, dict) else {}
    v[_tok_hash(tok)] = {"t": time.time()}
    if len(v) > 50:  # keep the newest 50 devices
        v = dict(sorted(v.items(), key=lambda kv: -kv[1].get("t", 0))[:50])
    db.set_setting(SESSIONS, v)
    return tok


def end_session(tok):
    v = db.get_setting(SESSIONS)
    if isinstance(v, dict) and tok and v.pop(_tok_hash(tok), None) is not None:
        db.set_setting(SESSIONS, v)


def session_cookie(req, tok, max_age=400 * 86400):
    c = SimpleCookie()
    c["protos_key"] = tok
    c["protos_key"]["path"] = "/"
    c["protos_key"]["httponly"] = True
    c["protos_key"]["samesite"] = "Lax"
    c["protos_key"]["max-age"] = str(max_age)
    if req.https():
        c["protos_key"]["secure"] = True
    return ("Set-Cookie", c["protos_key"].OutputString())


def authed(req):
    key = os.environ.get("PROTOS_KEY", "")
    if not key:
        return True
    got = req.header("x-protos-key") or req.cookie("protos_key") or ""
    if not got:
        return False
    if got.startswith("s."):  # a session token: no lockout, no key comparison
        v = db.get_setting(SESSIONS)
        return isinstance(v, dict) and _tok_hash(got) in v
    if _locked():
        return False
    ok = hmac.compare_digest(got.encode(), key.encode())
    if not ok:
        _failed()
    elif req.cookie("protos_key") == got:  # an old cookie holding the key: swap it for a token on this response
        req.upgrade_cookie = session_cookie(req, new_session())
    return ok


# ---- optional modules

def _optional(name):
    """`from . import <name>`, or None if that module doesn't exist (or can't load) yet."""
    try:
        if name == "push":
            from . import push as mod
        elif name == "proactive":
            from . import proactive as mod
        elif name == "memory":
            from . import memory as mod
        else:
            return None
        return mod
    except ImportError as e:
        if getattr(e, "name", None) != f"server.{name}":
            log(f"{name}.py couldn't be imported: {e}")
        return None


def _first(mod, *names):
    for n in names:
        fn = getattr(mod, n, None)
        if callable(fn):
            return fn
    return None


def _jsonable(x):
    try:
        json.dumps(x)
        return x
    except (TypeError, ValueError):
        return str(x)


def run_proactive(now=None):
    """proactive.run() if the module exists; returns its result, or raises HTTPError(501)."""
    mod = _optional("proactive")
    fn = getattr(mod, "run", None) if mod else None
    if not callable(fn):
        raise HTTPError(501, "proactive isn't installed yet")
    try:
        required = [p for p in inspect.signature(fn).parameters.values()
                    if p.default is p.empty and p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)]
    except (TypeError, ValueError):
        required = []
    return fn(now if now is not None else time.time()) if required else fn()


# ---- chat

def _images(body):
    imgs = []
    for a in (body.get("images") or []) + (body.get("attachments") or []):
        u = a if isinstance(a, str) else (a.get("data") or a.get("url") if isinstance(a, dict) else None)
        if isinstance(u, str) and u.startswith("data:image/"):
            imgs.append(u)
    return imgs[:4]


def _accepts(fn, name):
    try:
        params = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return False
    return any(p.name == name or p.kind == p.VAR_KEYWORD for p in params)


def _stream(provider, model, msgs, usage):
    """models.stream, passing the usage dict when this models.stream takes one (test fakes may not)."""
    if _accepts(models.stream, "usage"):
        return models.stream(provider, model, msgs, MAX_TOKENS, usage=usage)
    return models.stream(provider, model, msgs, MAX_TOKENS)


def _pick(text, history, attachments, bot="theta"):
    from . import agents as _agents
    prov, mod = _agents.model_config(bot)
    if prov == "local":
        if "local" not in models.available():
            raise models.ModelError(
                "This agent is set to run locally, but no local AI server (Ollama or LM Studio) is connected yet. "
                "Open Settings → AI Providers & Keys (or press Ctrl+,) to add it.",
                retryable=False, provider="local",
            )
        m = mod or models.default_model("local")
        return router.Route("local", m, "local", "agent set to local model", (("local", m),), time.time())
    if prov:
        if prov not in models.available():
            raise models.ModelError(
                f"This agent is manually set to {prov}, but no {prov} API key is configured yet. "
                "Add the key in Settings → AI Providers & Keys (or switch the agent back to Auto).",
                retryable=False, provider=prov,
            )
        m = mod or models.default_model(prov)
        fallbacks = [c for c in router.candidates("quick") if c != (prov, m)]
        return router.Route("manual", m, prov, f"agent manually set to {prov}/{m}", tuple([(prov, m)] + fallbacks), time.time())
    last = None
    if callable(getattr(router, "last_route", None)):
        try:
            last = router.last_route(history)
        except Exception:
            last = None
    if last is not None and _accepts(router.pick, "last"):
        return router.pick(text, history, attachments, last=last)
    return router.pick(text, history, attachments)


def _build(history, text, bot, images=None, extra=None, context=None, lean=False):
    """persona.build with the volatile tool context in the latest turn (older persona: in `extra`)."""
    kw = {"images": images, "extra": extra, "bot": bot}
    if lean and _accepts(persona.build, "lean"):
        kw["lean"] = True
    if context and _accepts(persona.build, "context"):
        kw["context"] = context
    elif context:
        kw["extra"] = f"{extra}\n\n{context}" if extra else context
    return persona.build(history, text, **kw)


def _usage_meta(usage, provider, model, extra=()):
    """A reply's meta.usage: {in, out, cached, cost_usd, model} from the turn's summed usage, plus `extra`
    usage records (research helpers: {"usage", "cost_usd"}). None when the provider reported nothing."""
    total = dict(usage or {})
    cost = models.cost(model, total, provider) if total else 0.0
    for rec in extra or ():
        if isinstance(rec, dict) and rec.get("usage"):
            models.add_usage(total, rec["usage"])
            cost += float(rec.get("cost_usd") or 0)
    t_in, t_out = int(total.get("tokens_in") or 0), int(total.get("tokens_out") or 0)
    if not (t_in or t_out):
        return None
    return {"in": t_in, "out": t_out, "cached": int(total.get("cache_read") or 0),
            "cost_usd": round(float(cost or 0), 6), "model": model}


def _usage_row(log_row, usage, provider, model):
    if not usage:
        return
    for k in ("tokens_in", "tokens_out", "cache_read", "cache_write"):
        log_row[k] = int(usage.get(k) or 0)
    log_row["cost_usd"] = models.cost(model, usage, provider)


def _compact_later(bot):
    """memory.compact(bot, summarize=quick model) in the background, after the reply is out."""
    if os.environ.get("PROTOS_COMPACT", "1") == "0":
        return
    mem = _optional("memory")
    if mem is None or not callable(getattr(mem, "compact", None)):
        return

    def work():
        try:
            fn = mem.summarizer() if callable(getattr(mem, "summarizer", None)) else None
            if fn:
                mem.compact(bot, summarize=fn)
        except Exception:
            log("compaction failed:\n" + traceback.format_exc())
    threading.Thread(target=work, name="compact", daemon=True).start()


def _use_tools(text, images, route):
    if images or route.tier == "vision":
        return False
    if not tools.relevant(text):
        return False
    return any(models.supports_tools(p) for p, _m in (route.candidates or [(route.provider, route.model)]))


def approval_cards(approvals):
    """One card per action waiting for a tap: the exact action (code-written preview) with its own Approve and
    Discard. decide_approval() updates the card's state, so it reads Sent / Discarded after a reload too."""
    from . import approvals as A
    out = []
    for a in approvals:
        card = {"type": "approval", "id": a["id"], "tool": a.get("tool") or "", "preview": a.get("preview") or "",
                "state": "pending"}
        args = a.get("args")
        if args is None:
            args = ((db.get_approval(a["id"]) or {}).get("action") or {}).get("args")
        comm = A.comm_of(card["tool"], args)
        if comm:
            card["comm"] = comm  # an email, text or call: framed in the bubble so the words are always visible
        out.append(card)
    return out


def _mark_approval_card(aid, state, result=None, undo=None):
    """Set the state on the card for approval `aid` in the message that carries it (recent messages only)."""
    try:
        for m in reversed(db.messages("theta", limit=300)):
            cards = (m.get("meta") or {}).get("cards") or []
            if any(isinstance(c, dict) and c.get("type") == "approval" and c.get("id") == aid for c in cards):
                new = [dict(c, state=state, result=str(result or "")[:300], **({"undo": undo} if undo else {})) if isinstance(c, dict) and
                       c.get("type") == "approval" and c.get("id") == aid else c for c in cards]
                db.update_message(m["id"], meta={"cards": new})
                return
    except Exception:  # noqa: BLE001
        pass


def _timing(t0, first=None):
    """meta.timing: how long the reply took, and when its first words went out (ms from the message), so "Took 8s"
    under a reply survives a reload."""
    now = time.monotonic()
    return {"total_ms": int((now - t0) * 1000), "first_ms": int((first - t0) * 1000) if first else None}


def _agent_turn(bot, text, history, user, route, ack_text, emit, log_row, t0, tag=None, tainted=False, resume=None, scout=None):
    """A tool turn: agent.run, then the stored reply (with approval chips if a send is waiting).
    `tag` is merged into the meta of every message this turn stores (reply_to, an edit's note)."""
    tag = dict(tag or {})
    cands = list(route.candidates) or [(route.provider, route.model)]
    provider, model = cands[0]
    emit("route", {"model": model, "provider": provider, "tier": route.tier, "why": route.why})
    acked = {"done": False}
    if ack_text:
        emit("ack", db.add_message(bot, "assistant", ack_text, {"ack": True, "tier": route.tier,
                                                                 "reply_to": user["id"]}))
        acked["done"] = True

    rolling = {"id": None}

    def on_note(note):  # the model's own line before its tool calls: the ack, or a line that changes the plan
        acked["done"] = True
        rolling["id"] = None  # the next progress line starts a fresh live bubble under this one
        emit("ack", db.add_message(bot, "assistant", note, {"ack": True, "progress": True, "tier": route.tier,
                                                            **tag, "reply_to": user["id"]}))

    def on_update(line):  # progress on a long job: one live bubble, rewritten each round (server/agent.py)
        acked["done"] = True
        if rolling["id"] is None:
            m = db.add_message(bot, "assistant", line, {"ack": True, "progress": True, "live": True, "tier": route.tier, **tag, "reply_to": user["id"]})
            rolling["id"] = m["id"]
            emit("ack", m)
        else:
            m = db.update_message(rolling["id"], text=line)
            emit("ack_edit", {"id": rolling["id"], "text": line})

    def on_tool_start(_calls):  # no stock "On it." when the model went straight to a tool: the status line shows it
        acked["done"] = True

    from . import drafts, quiet, runtime
    is_local = (provider == "local")
    two = drafts.on() and not is_local  # never waste time/credits running cloud drafts on local GPU turns
    hold = quiet.Hold((lambda ev, data: None) if two else emit)  # a reply that's exactly [read] never reaches the screen

    def emit_held(ev, data):
        if ev == "delta":
            hold.delta((data or {}).get("text") or "")
            return
        if ev == "reset":
            hold.buf, hold.open = "", True
        emit(ev, data)
    ctxb = tools.context_block(bot)
    if scout and not resume:  # the helper's read goes in with the message when it's in by now; otherwise at the next step
        from . import helpers
        scout.wait(helpers.WAIT)
        hn = scout.notes()
        if hn:
            ctxb = f"{ctxb}\n\n{hn}" if ctxb else hn
    try:
        from . import hooks
        h_note = hooks.on_user_prompt(bot, text, provider=provider)
        if h_note:
            ctxb = f"{ctxb}\n\n{h_note}" if ctxb else h_note
    except Exception:  # noqa: BLE001
        pass
    msgs = resume or _build(history, text, bot, context=ctxb, lean=is_local)
    info = {"tainted": True} if tainted else {}  # an attached file is outside text: it can't make Theta send
    tctx = {"bot": bot, "user_id": user["id"], "recent_tools": runtime.recent_tools(history),
            "user_text": (user.get("meta") or {}).get("prompt") or user.get("text") or text}
    run = runtime.begin(bot, user["id"], route)
    tctx["inbox"] = run.take
    if scout:
        tctx["notes"] = scout.notes
    tctx["stopped"] = lambda: run.stopped
    tctx["checkpoint"] = lambda m, i: runtime.checkpoint(bot, user["id"], route, m, i)
    # Apply per-agent (or per-message composer pill) thinking effort for this turn
    try:
        from . import agents as _agents
        _eff = (tag or {}).get("think") or _agents.think_config(bot)
        models.set_think(_eff)
    except Exception:  # noqa: BLE001
        pass
    try:
        final = agent.run(route, msgs, emit_held, info=info, ctx=tctx,
                          on_tool_start=on_tool_start, on_note=on_note, on_update=on_update, max_tokens=agent.MAX_TOKENS)
    finally:
        models.set_think("auto")
        runtime.end(bot, run)
        log_row["tried"] = info.get("tried") or [f"{provider}/{model}"]
        log_row.update(provider=info.get("provider") or provider, model=info.get("model") or model,
                       steps=info.get("steps"), tools=info.get("tools") or [])
        _usage_row(log_row, info.get("usage"), log_row["provider"], log_row["model"])
        if info.get("ttft"):
            log_row["ttft_ms"] = int((info["ttft"] - t0) * 1000)
    out = (final or "").strip()
    silent = hold.release() or quiet.is_token(out)
    if silent:  # nothing to say: the Read receipt (and any card or reaction) is the answer
        out = ""
    dmeta = {}
    if two and out:  # a second draft and a grader; then the chosen reply, whole
        if not info.get("approvals"):
            tone = (getattr(scout, "data", None) or {}).get("tone", "") if scout else ""
            out, dmeta = drafts.choose((user.get("meta") or {}).get("prompt") or user.get("text") or text, history, out,
                                       tools_used=info.get("tools") or [], tone=tone,
                                       cards=[c.get("type") for c in (tctx.get("cards") or []) if isinstance(c, dict)])
        emit("delta", {"text": out})
    # images a tool made (generate_image, a browser screenshot) always show, even if the model left out the marker
    cards = [c for c in (tctx.get("cards") or []) if isinstance(c, dict) and c.get("type")][:6]
    for image_id in tctx.get("images") or []:
        if f"[image:{image_id}]" not in out:
            add = ("\n\n" if out else "") + f"[image:{image_id}]"
            emit("delta", {"text": add})
            out += add
    approvals = info.get("approvals") or []  # shown as approval cards (the exact action, written by code)
    if not out and approvals:
        out = "Ready for your OK." if len(approvals) == 1 else f"{len(approvals)} things are ready for your OK."
        emit("delta", {"text": out})
        silent = False
    if not out and not silent:
        terrs = info.get("tool_errors") or []
        if terrs:
            last_e = str((terrs[-1] or {}).get("error") or "").strip()[:140]
            out = f"Couldn't finish that: {last_e}" if last_e else "Couldn't finish that — one of the steps failed."
        elif info.get("ok_tools") and not info.get("error"):
            out = "Done."
        else:
            out = "Sorry, that didn't work. Try again?"
        emit("delta", {"text": out})
    # Auto-signal the floating Matrix Dot Companion when a multi-step task or approval finishes while Theta isn't focused
    try:
        from . import desktop_tools
        if (desktop_tools.enabled()
                and not silent
                and "pc_get_attention" not in (info.get("tools") or [])
                and (approvals or int(info.get("steps") or 0) >= 2)):
            act_w = desktop_tools._kwin_active_window().lower()
            if "theta-protos" not in act_w:
                brief_msg = (
                    ("Needs your OK: " + approvals[0].get("tool", "action"))
                    if approvals else (out.splitlines()[0].strip()[:110] or "Finished your task!")
                )
                desktop_tools.set_companion("attention", brief_msg, bot=bot, ttl=0.0)
    except Exception:  # noqa: BLE001
        pass
    rmeta = {"model": log_row["model"], "provider": log_row["provider"], "tier": route.tier,
             "steps": info.get("steps") or 0, "updates": info.get("updates") or 0}
    if silent:
        rmeta.update(silent=True, read=True)
    rmeta.update(dmeta)
    if info.get("tools"):
        rmeta["tools"] = info["tools"]
    if info.get("trace"):
        rmeta["trace"] = list(info["trace"])[:12]
    if info.get("activity"):  # "Took 6s · read your inbox, drafted an email" under the reply
        rmeta["activity"] = list(info["activity"])[:40]
    if info.get("progress"):  # the job's phases, as far as Theta said it got (unfinished ones show as not done)
        from . import progress
        rmeta["progress"] = progress.states(info["progress"]["steps"], info["progress"]["done"], final=True)
    rmeta["timing"] = _timing(t0, info.get("ttft"))
    if approvals:
        rmeta["approvals"] = [a["id"] for a in approvals]
    if info.get("sources"):
        rmeta["sources"] = info["sources"]
    used_tools = info.get("tools") or []
    used_browse = any(str(t).startswith("browse_") for t in used_tools) and not tctx.get("last_page_dead")
    used_pc = any(str(t).startswith("pc_") for t in used_tools)
    if used_browse or used_pc:
        try:  # the last picture of Theta's browser or your PC screen, so the reply shows where it ended up
            from . import live
            shot = live.snapshot(bot, mode="pc" if (used_pc and not used_browse) else "browser")
            if shot:
                rmeta["screen"] = shot
        except Exception:  # noqa: BLE001
            pass
    # Only keep explicit interactive/tool cards + grader-requested/connect/approval cards — stop auto-scraping
    # prose into redundant cards that duplicate what Theta already wrote in its reply.
    if dmeta:
        cards = _card_from_grader(text, out, cards, dmeta)
    cards = _connect_from_text(out, cards)
    cards = approval_cards(approvals) + list(cards or [])
    if cards:  # approvals first, then rich cards tools asked for (ctx["cards"]): weather, link, connect...
        try:  # visiting the same page twice never renders two identical link cards
            from . import cards as _C
            cards = _C.dedup(cards)
        except Exception:  # noqa: BLE001
            pass
        rmeta["cards"] = cards
    receipts = _undo_receipts(tctx, bot)
    if receipts:  # what the turn did that can be put back: a receipt line with Undo under the reply
        rmeta["receipts"] = receipts
    usage = _usage_meta(info.get("usage"), log_row["provider"], log_row["model"], tctx.get("research_usage") or ())
    if usage:
        rmeta["usage"] = usage
    rmeta.update(tag)
    if not approvals and not info.get("error"):  # a multi-step job that worked: offer to save it as a workflow
        try:
            from . import workflows
            chips = workflows.maybe_offer({"text": text, "tools": info.get("tools") or [], "bot": bot,
                                           "error": info.get("error"), "approvals": approvals})
            if chips:
                rmeta["actions"] = (rmeta.get("actions") or []) + chips
        except Exception:  # noqa: BLE001
            pass
    if info.get("error"):
        rmeta.update(partial=True, error="the model stopped mid-reply")
        log_row["error"] = info["error"]
    try:
        from . import hooks
        out = hooks.on_stop(bot, out, info.get("tools") or [], provider=log_row.get("provider") or provider)
        if info.get("trace"):
            try:
                from . import verifier
                v_res = verifier.verify_turn(text, info.get("trace") or [], out)
                if v_res.get("checked"):
                    rmeta["verified"] = {
                        "ok": bool(v_res.get("verified", True)),
                        "order_ok": bool(v_res.get("order_ok", True)),
                        "issue": v_res.get("issue") or "",
                        "model": v_res.get("model") or "",
                        "ms": v_res.get("ms") or 0,
                    }
                    already_warned = (
                        "(To be clear: nothing was actually changed this turn.)" in out
                        or "*(Heads-up:" in out
                        or "*(Verifier note:" in out
                    )
                    if not v_res.get("verified") and v_res.get("issue") and not already_warned:
                        out = out.rstrip() + f"\n\n*(Verifier note: {v_res['issue']})*"
            except Exception as e:  # noqa: BLE001
                log(f"verifier failed: {type(e).__name__}: {e}")
        try:
            from . import learn
            learn.maybe_learn_async(bot, text, out, info.get("tools") or [], had_error=bool(info.get("error")))
        except Exception as e:  # noqa: BLE001
            log(f"learn failed: {type(e).__name__}: {e}")
    except Exception as e:  # noqa: BLE001
        log(f"post-turn hooks failed: {type(e).__name__}: {e}")
    reply = db.add_message(bot, "assistant", out, rmeta)
    log_row.update(reply_id=reply["id"], chars_out=len(out), ok=not info.get("error"))
    emit("done", reply)
    broadcast_event("sync", {"bot": bot, "reason": "reply", "id": reply["id"]})
    return reply


def _intercept(bot, text, user):
    try:
        from . import ext
        return ext.intercept(bot, text, user)
    except Exception:  # noqa: BLE001
        return None


def _chat_worker(bot, text, images, client_id, emit, edit=None, show=None, files=None):
    """Runs one chat turn, calling emit(event, data) for
    user, route, [ack], [tool..., approval...], delta..., done | error.
    Think and search turns first get a short templated acknowledgement (its own
    stored Message with meta.ack, no model call); so does a tool turn whose first
    step calls a tool. A message that looks like it needs a tool runs through
    agent.run; quick chat streams straight from the model. The worker runs to completion even if the client goes away, so the
    reply is stored (and shows up in /api/inbox). Every turn is logged to `turns`.
    edit={"user": Message, "deleted": [ids], "note": str|None} (POST /api/messages/edit): the user message
    was already rewritten and the old replies deleted, so this emits deleted, then the updated user message,
    and regenerates the reply; the note (tool effects the old reply had) goes in the reply's meta."""
    t0 = time.monotonic()
    log_row = {"bot": bot, "chars_in": len(text), "ok": False, "tried": []}
    ttft = None
    replied = False
    finfo, fblock = [], ""
    try:
        if edit:
            user = edit["user"]
            if edit.get("followup"):  # sent mid-turn: the reply that turn wrote (after it) belongs in the history
                history = [m for m in db.messages(bot, limit=persona.HISTORY + 1) if m["id"] != user["id"]][-persona.HISTORY:]
            else:
                history = db.messages(bot, before=user["id"], limit=persona.HISTORY)
            tap = None
            emit("deleted", {"ids": list(edit.get("deleted") or []), "user_id": user["id"]})
        else:
            history = db.messages(bot, limit=persona.HISTORY)
            meta = {}
            if client_id:
                meta["client_id"] = str(client_id)[:80]
            if images:
                meta["images"] = len(images)
            if files:
                from . import files as F
                finfo, fblock = F.for_message(files)
                if finfo:
                    meta["files"] = [{k: f.get(k) for k in ("id", "name", "size", "kind")} for f in finfo]
            # approvals run only from POST /api/approve (the card's own buttons): never from chat text, which a
            # model-written choice button or a pasted message could carry
            tap = None
            shown = text
            if show and not tap:
                shown = show
                meta["prompt"] = text[:2000]
            if tap:  # the chat shows the button's word, not "approve:12"
                meta["tap"] = text
                shown = "Approve" if tap.group(1).lower() == "approve" else "Discard"
            user = db.add_message(bot, "user", shown, meta)
        tag = {"reply_to": user["id"]}
        if edit and not edit.get("followup"):
            tag["edited"] = True
            if edit.get("note"):
                tag["note"] = edit["note"]
        log_row["user_id"] = user["id"]
        emit("user", user)
        mtext = text  # what the model reads: the message, plus any attached files' text (framed as outside content)
        if not edit and fblock:
            mtext = f"{text}\n\n{fblock}"
        if not edit and not tap and not images and not fblock:
            claimed = _intercept(bot, text, user)
            if claimed:  # the intro took it (a typed answer): its texts, no model call
                fresh = db.get_message(user["id"])
                if fresh and fresh.get("meta") != user.get("meta"):
                    emit("user", fresh)  # Theta's reaction on their answer
                for m in claimed[:-1]:
                    emit("ack", m)
                emit("route", {"model": "none", "provider": "theta", "tier": "action", "why": "the intro"})
                emit("delta", {"text": claimed[-1]["text"]})
                log_row.update(tier="action", why="intro answer", reply_id=claimed[-1]["id"], ok=True, steps=0, tools=[],
                               chars_out=len(claimed[-1]["text"]))
                emit("done", claimed[-1])
                return
        act = False  # "sounds good" to something Theta offered: do it (server/quiet.py)
        if not edit and not tap and not images and not fblock:
            from . import quiet
            q = quiet.handle(bot, text, user, history, emit)
            if q == "act":
                act, mtext = True, text + quiet.NOTE
            elif q:  # a bare "ok" or "thanks": Read (and a heart), no reply and no model call
                log_row.update(tier="action", why="read, no reply needed", reply_id=q["id"], ok=True, steps=0, tools=[], chars_out=0)
                return
        scout = None  # helpers reading the message alongside Theta (server/helpers.py)
        if not tap and not images:
            try:
                from . import helpers
                scout = helpers.start(bot, text, user, history)
            except Exception:  # noqa: BLE001
                scout = None
        if tap:
            emit("route", {"model": "none", "provider": "theta", "tier": "action", "why": "your tap"})
            res = decide_approval(int(tap.group(2)), tap.group(1).lower(), bot=bot)
            reply = res["message"]
            emit("delta", {"text": reply["text"]})
            log_row.update(tier="action", why="approval tap", reply_id=reply["id"], chars_out=len(reply["text"]),
                           ok=True, steps=0, tools=[])
            emit("done", reply)
            return
        try:
            route = _pick(text, history, [{"type": "image", "data": u} for u in images], bot=bot)
        except models.ModelError as e:
            log_row["error"] = str(e)[:300]
            emit("error", {"error": str(e)})
            return
        log_row.update(tier=route.tier, why=route.why)
        live = router.search_live()
        ack_text = persona.ack(route.tier, text, live=live, seed=user["id"])
        if act or _use_tools(text, images, route) or (fblock and not images):
            try:
                # no canned line ("Good one. Thinking it through now."): the model's own line before its first
                # call is the one acknowledgement, and the "Thinking it through" status covers the wait until then
                # outside text the model will see this turn (an attached file, or an incoming text or other untrusted
                # message since the user last spoke) taints it: nothing in it can make Theta send without a tap
                fresh = list(history or [])[-6:]
                tainted = bool(fblock) or any((m.get("meta") or {}).get("untrusted") for m in fresh)
                _agent_turn(bot, mtext, history, user, route, None, emit, log_row, t0, tag=tag, tainted=tainted, scout=scout)
                replied = True
            except models.ModelError as e:
                log_row["error"] = str(e)[:300]
                emit("error", {"error": f"no model could answer ({str(e)[:160]})"})
            return
        cands = list(route.candidates) or [(route.provider, route.model)]
        last_err = None
        for i, (provider, model) in enumerate(cands):
            why = route.why if i == 0 else f"{route.why}; fallback after: {last_err}"[:200]
            emit("route", {"model": model, "provider": provider, "tier": route.tier, "why": why})
            if i == 0:
                extra, sources = None, []
                if route.tier == "search":
                    extra, sources = router.search_context(text)
                if images and route.tier != "vision":  # no model that can see is configured
                    note = "The user attached an image, but no image-capable model is set up, so say you can't see it."
                    extra = f"{extra}\n\n{note}" if extra else note
                if scout:  # the helper's quick read, if it's in by now (a short wait at most)
                    from . import helpers
                    scout.wait(helpers.WAIT)
                    hn = scout.notes()
                    if hn:
                        extra = f"{extra}\n\n{hn}" if extra else hn
                msgs = _build(history, mtext, bot, images=images if route.tier == "vision" else None, extra=extra, lean=(provider == "local"))
            est_k = max(0.1, round(sum(len(str(m.get("content") or "")) for m in msgs) / 4000.0, 1))
            emit("activity", {"id": "read", "text": f"Reading prompt (~{est_k}k tok) on {model}", "state": "start", "kind": "think"})
            log_row["tried"].append(f"{provider}/{model}")
            log_row.update(provider=provider, model=model, steps=1)
            cleaner = persona.Cleaner()
            sent = False
            usage = {}
            from . import drafts, quiet
            is_local = (provider == "local")
            two = drafts.on() and not is_local  # never waste time/credits running cloud drafts on local GPU turns
            hold = quiet.Hold((lambda ev, data: None) if two else emit)  # exactly [read]: no words (server/quiet.py)
            try:
                for chunk in _stream(provider, model, msgs, usage):
                    if not chunk:
                        continue
                    if ttft is None:
                        ttft = time.monotonic()
                        emit("activity", {"id": "write", "text": f"Writing reply ({model})", "state": "start", "kind": "think"})
                    out = cleaner.feed(chunk)
                    if out:
                        sent = True
                        hold.delta(out)
                tail = cleaner.finish()
                if tail:
                    sent = True
                    hold.delta(tail)
                hold.release()
            except models.ModelError as e:
                last_err = str(e)[:160]
                log(f"chat: {provider}/{model} failed: {last_err}")
                if not sent:
                    ttft = None
                    continue  # nothing reached the user: try the next candidate
                pmeta = {"model": model, "provider": provider, "tier": route.tier,
                         "partial": True, "error": "the model stopped mid-reply", **tag}
                if _usage_meta(usage, provider, model):
                    pmeta["usage"] = _usage_meta(usage, provider, model)
                if sources:
                    pmeta["sources"] = sources
                reply = db.add_message(bot, "assistant", cleaner.text(), pmeta)
                log_row.update(reply_id=reply["id"], chars_out=len(reply["text"]), error=last_err)
                _usage_row(log_row, usage, provider, model)
                emit("done", reply)
                return
            full = cleaner.text()
            if not full.strip():
                last_err = f"{provider} sent an empty reply"
                ttft = None
                continue
            rmeta = {"model": model, "provider": provider, "tier": route.tier, "timing": _timing(t0, ttft)}
            if quiet.is_token(full):
                full = ""
                rmeta.update(silent=True, read=True)
            elif two:
                tone = (getattr(scout, "data", None) or {}).get("tone", "") if scout else ""
                full, dmeta = drafts.choose(text, history, full, tone=tone)
                rmeta.update(dmeta)
                emit("delta", {"text": full})
                gc = _card_from_grader(text, full, [], dmeta)
                if gc:
                    rmeta["cards"] = gc
            if sources:
                rmeta["sources"] = sources
            pc = _connect_from_text(full, rmeta.get("cards") or [])
            if pc:
                rmeta["cards"] = pc
            um = _usage_meta(usage, provider, model)
            if um:
                rmeta["usage"] = um
            rmeta.update(tag)
            reply = db.add_message(bot, "assistant", full, rmeta)
            log_row.update(reply_id=reply["id"], chars_out=len(full), ok=True)
            _usage_row(log_row, usage, provider, model)
            emit("done", reply)
            replied = True
            return
        log_row["error"] = (last_err or "none available")[:300]
        emit("error", {"error": f"no model could answer ({last_err or 'none available'})"})
    except Exception:
        log("chat worker crashed:\n" + traceback.format_exc())
        log_row["error"] = "internal error"
        emit("error", {"error": "internal error"})
    finally:
        now = time.monotonic()
        log_row["total_ms"] = int((now - t0) * 1000)
        if ttft is not None:
            log_row["ttft_ms"] = int((ttft - t0) * 1000)
        try:
            db.add_turn(**log_row)
        except Exception:
            log("turn log failed:\n" + traceback.format_exc())
        if replied:
            _compact_later(bot)
        if log_row.get("reply_id") and log_row.get("ok") and log_row.get("tier") != "action" and log_row.get("chars_out") != 0:  # nothing to review in a silent read
            try:
                from . import selfcheck
                selfcheck.queue(log_row["reply_id"])
            except Exception:  # noqa: BLE001
                pass


# ---- approvals (send-risk actions wait for the user's tap) and jobs

_approve_lock = threading.Lock()


def decide_approval(aid, decision, bot=None, quiet=False):
    """Approve or deny a pending action. On approve, runs the stored action exactly as stored
    (tools.run_approved; no model call). Adds an assistant message saying what happened.
    Returns {"ok", "id", "state", "result", "message"}; raises HTTPError 404/400."""
    if decision not in ("approve", "deny"):
        raise HTTPError(400, "decision must be approve or deny")
    log(f"[approval] tapped id={aid} decision={decision}")
    ap = db.get_approval(aid) if callable(getattr(db, "get_approval", None)) else None
    if not ap:
        log(f"[approval] missing id={aid}")
        msg = db.add_message(bot or "theta", "assistant", "I can't find that request, so nothing was done.",
                             {"approval": aid, "state": "missing"})
        return {"ok": False, "id": aid, "state": "missing", "result": None, "message": msg, "status": 404}
    action = ap.get("action") or {}
    bot = action.get("bot") if action.get("bot") in BOT_IDS else (bot or "theta")
    result, status, undo_card = None, 200, None
    with _approve_lock:
        state = ap["state"]
        expires = float(action.get("expires") or (float(ap.get("t") or 0) + APPROVAL_TTL))
        if state != "pending":
            text = {"done": "That one already went through.", "denied": "That one was already discarded.",
                    "expired": "That request expired, so nothing was sent.",
                    "failed": "That one already failed; ask me again if you still want it."}.get(
                        state, f"That request is already {state}.")
            status = 200  # already settled: a plain answer with the real state, not an error (the card says what happened)
        elif time.time() > expires:
            db.set_approval(aid, "expired", expect="pending")
            state, text = "expired", "That request expired (they last 24 h), so nothing was sent. Ask again if you still want it."
        elif decision == "deny":
            db.set_approval(aid, "denied", expect="pending")
            state, text = "denied", "Discarded. Nothing was sent."
        elif not db.set_approval(aid, "approved", expect="pending"):
            state, text = (db.get_approval(aid) or {}).get("state", "unknown"), "That one was already handled."
        else:
            actx = {}
            ok, result = tools.run_approved(action, actx)
            state = "done" if ok else "failed"
            db.set_approval(aid, state)
            text = f"Done. {result}" if ok else f"That didn't go through: {result}"
            if ok:
                undo_card = _undo_for(actx, bot)
    log(f"[approval] settled id={aid} state={state} result={str(result)[:160]}")
    _mark_approval_card(aid, state, result, undo_card)
    # quiet: tapped in a list of approvals, where the row's own mark says what happened (no bubble per tap)
    # an extra tap on something already handled changes nothing, so it adds nothing to the chat either (the card
    # already shows what happened)
    msg = None if quiet or state not in ("done", "denied", "failed") else db.add_message(bot, "assistant", text, {"approval": aid, "state": state, "source": "approval"})
    return {"ok": status == 200 and state in ("done", "denied"), "id": aid, "state": state, "result": result, "message": msg,
            "status": status, "undo": undo_card}


def _undo_for(ctx, bot):
    """What an approved action offered to undo, as the card's undo {path, body, what} (the first one), or None."""
    try:
        from . import undo
        made = undo.record(ctx, bot)
        return undo.receipts(made)[0]["undo"] if made else None
    except Exception:  # noqa: BLE001
        log("undo record failed:\n" + traceback.format_exc())
        return None


def _undo_receipts(ctx, bot):
    """The turn's undoable actions, as receipts for the reply's meta (server/undo.py)."""
    try:
        from . import undo
        return undo.receipts(undo.record(ctx, bot))
    except Exception:  # noqa: BLE001
        log("undo record failed:\n" + traceback.format_exc())
        return []


def approve(req, start):
    body = req.json()
    try:
        aid = int(body.get("id"))
    except (TypeError, ValueError):
        raise HTTPError(400, "id (the approval id) is required") from None
    decision = str(body.get("decision") or "").lower()
    res = decide_approval(aid, decision, quiet=bool(body.get("quiet")))
    status = res.pop("status", 200)
    return respond_json(start, res, status)


_jobs_lock = threading.Lock()


def _deliver_reminder(job, now):
    p = job.get("payload") or {}
    bot = p.get("bot") if p.get("bot") in BOT_IDS else "theta"
    what = re.sub(r"\s+", " ", str(p.get("text") or "")).strip() or "you asked me to remind you about something"
    text = f"Reminder: {what}"
    if now - float(job.get("due_t") or now) > 600:
        text += f" (this was due {tools.fmt_time(float(job['due_t']), now)})"
    msg = db.add_message(bot, "assistant", text, {"proactive": True, "source": "reminder", "level": 3,
                                                  "job": job["id"]})
    push = _optional("push")
    notify = _first(push, "notify") if push else None
    if notify:
        try:  # the user asked for this one at this time, so quiet hours don't hold it
            notify(title="Theta", body=text[:240], url=f"/?m={msg['id']}", urgent=True)
        except Exception:
            log("reminder push failed:\n" + traceback.format_exc())
    return msg


def _cards_from_text(text, cards, tools_ran=False):
    """Tables in the reply become cards; bulleted lists stay normal markdown lists inside the message
    (checklists are only shown when explicitly requested via show_card)."""
    try:
        from . import cards as C
        have = {c.get("type") for c in cards} | {"checklist"}
        made, rest = C.from_text(text, have=have)
    except Exception:  # noqa: BLE001
        return text, cards
    if made and rest.strip():
        return rest, (cards + made)[:6]
    return text, cards


def _card_from_grader(user_text, reply_text, cards, dmeta):
    """The drafts grader said a card of some kind would help and the reply has none: fill one (server/cards.py)."""
    kind = ((dmeta or {}).get("drafts") or {}).get("card")
    if not kind or any(c.get("type") == kind for c in cards or []) or len(cards or []) >= 2:
        return cards
    try:
        from . import cards as C, tools as T
        card = C.cardify(user_text, reply_text, kind, T.local_time(time.time()).isoformat(timespec="minutes"))
        return list(cards or []) + [card] if card else cards
    except Exception:  # noqa: BLE001
        return cards


def _card_if_fits(user_text, reply_text, cards):
    """When the message calls for a card by its shape and the turn made none of that kind, fill one with a quick
    model call (server/cards.py). Skipped when the turn already has a card the user will see."""
    try:
        from . import cards as C, tools as T
        kind = C.fits(user_text)
        if not kind or any(c.get("type") in (kind, "connect") for c in cards) or len(cards) >= 2:
            return cards
        card = C.cardify(user_text, reply_text, kind, T.local_time(time.time()).isoformat(timespec="minutes"))
        return cards + [card] if card else cards
    except Exception:  # noqa: BLE001
        return cards


def _connect_from_text(text, cards):
    """A reply that says something isn't connected or set up gets that service's connect card, even when no tool
    ran (the model knew from context). Code-made, so it happens every time."""
    try:
        from . import cards as C
        card = C.from_tool_error("", text)
    except Exception:  # noqa: BLE001
        return cards
    if card and not any(c.get("type") == "connect" and c.get("service") == card.get("service") for c in cards):
        cards = cards + [card]
    return cards


def _ext_job(kind):
    try:
        from . import ext
        return ext.job_handler(kind)
    except Exception:  # noqa: BLE001
        return None


def _push_mod_seen():
    try:
        from . import push
        push.seen_app()
    except Exception:  # noqa: BLE001
        pass


def run_features(now=None):
    """Each feature's tick (routines, mail watch, calendar sync...). Returns the messages they sent."""
    try:
        from . import push
        push.flush_held(now)  # what came in during quiet hours, as one notification once they end
    except Exception:  # noqa: BLE001
        pass
    try:
        from . import ext
        return ext.tick(now or time.time())
    except Exception:  # noqa: BLE001
        log("feature tick failed:\n" + traceback.format_exc())
        return []


def run_jobs(now=None):
    """Run every due job once (claimed first, so two ticks can't both run it). Returns the messages sent."""
    fn = getattr(db, "due_jobs", None)
    if not callable(fn):
        return []
    now = now or time.time()
    with _jobs_lock:
        try:
            due = fn(now, claim=True)
        except TypeError:
            due = fn(now)
    sent = []
    for j in due:
        try:
            if j.get("kind") == "remind":
                msg = _deliver_reminder(j, now)
                db.finish_job(j["id"], "done", {"message_id": msg["id"]})
                sent.append(msg)
            elif _ext_job(j.get("kind")):
                msg = _ext_job(j.get("kind"))(j, now)
                db.finish_job(j["id"], "done", {"message_id": msg["id"]} if isinstance(msg, dict) and "id" in msg else None)
                if isinstance(msg, dict):
                    sent.append(msg)
            else:
                db.finish_job(j["id"], "failed", {"error": f"unknown job kind {j.get('kind')!r}"})
        except Exception as e:
            log(f"job {j.get('id')} failed:\n" + traceback.format_exc())
            try:
                db.finish_job(j["id"], "failed", {"error": f"{type(e).__name__}: {str(e)[:160]}"})
            except Exception:
                pass
    return sent


def _sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode()


def bots_route(req, start, p, m):
    """Agents: GET /api/bots (all, with the apps an agent can be given), POST /api/bots (make one),
    POST /api/bots/<id> (change it), DELETE /api/bots/<id> (remove it)."""
    from . import agents
    if p == "/api/bots" and m == "GET":
        return respond_json(start, agents.all_agents() if req.query.get("full") != "1" else
                            {"agents": agents.all_agents(), "apps": [{"key": k, "label": v[0]} for k, v in agents.APPS.items()],
                             "colors": list(agents.COLORS)})
    aid = p[len("/api/bots/"):] if p.startswith("/api/bots/") else None
    try:
        if p == "/api/bots" and m == "POST":
            return respond_json(start, agents.create(req.json()))
        if aid and m == "POST":
            return respond_json(start, agents.update(aid, req.json()))
        if aid and m == "DELETE":
            agents.delete(aid)
            return respond_json(start, {"ok": True})
    except agents.AgentError as e:
        raise HTTPError(400, str(e))
    raise HTTPError(405, "method not allowed")


def chat(req, start):
    body = req.json()
    bot = body.get("bot") or "theta"
    if bot not in BOT_IDS:
        raise HTTPError(404, "unknown bot")
    text = body.get("text")
    if text is not None and not isinstance(text, str):
        raise HTTPError(400, "text must be a string")
    text = (text or "").strip()
    images = _images(body)
    if not text and not images and not body.get("files"):
        raise HTTPError(400, "text is required")
    if len(text) > 20000:
        raise HTTPError(413, "message too long")
    client_id = body.get("client_id")
    # a tapped option sends its full prompt as text and its label as show: the chat keeps the label
    show = body.get("show") if isinstance(body.get("show"), str) and body.get("show").strip() else None
    fids = [str(f) for f in (body.get("files") or []) if isinstance(f, str)][:5]
    if not text and fids:
        text = "I attached " + ("a file." if len(fids) == 1 else f"{len(fids)} files.")
    think = body.get("think") if isinstance(body.get("think"), str) and body.get("think").strip().lower() in ("auto", "off", "low", "medium", "high") else None
    if think:
        try:
            from . import agents as _agents
            _agents.update(bot, {"think_effort": think})
        except Exception:  # noqa: BLE001
            pass
    return _run_chat(req, start, bot, text, images, client_id, show=show[:80].strip() if show else None, files=fids)


_inflight = set()
_inflight_lock = threading.Lock()
SAME_SEND_WAIT = 300  # how long a repeated send waits for the first one's reply


def _sent_before(bot, client_id):
    """The user message this phone already sent with this client_id (a double tap, or "Try again" after a dropped
    stream while the server was still answering), or None."""
    if not client_id:
        return None
    return next((m for m in reversed(db.messages(bot, limit=60)) if m["role"] == "user"
                 and (m.get("meta") or {}).get("client_id") == str(client_id)[:80]), None)


def _replay(bot, user):
    """The events for a message that's already being (or been) answered: its user message, then the reply once
    it exists. Nothing runs twice."""
    yield "user", user
    end = time.time() + SAME_SEND_WAIT
    while time.time() < end:
        reply = next((m for m in db.since(user["id"], bot=bot, limit=50) if m["role"] == "assistant"
                      and (m.get("meta") or {}).get("reply_to") == user["id"] and not (m.get("meta") or {}).get("ack")), None)
        if reply:
            yield "done", reply
            return
        time.sleep(0.5)
    yield "error", {"error": "Still working on your earlier message; it'll show up here when it's done."}


def _run_chat(req, start, bot, text, images, client_id, edit=None, show=None, files=None):
    """Run _chat_worker and answer with its SSE stream (or one JSON object with ?stream=0). The same client_id sent
    twice runs once: the second request gets the first one's reply."""
    key = (bot, str(client_id)[:80]) if client_id and not edit else None
    with _inflight_lock:
        dup = key and (key in _inflight or _sent_before(bot, client_id))
        if key and not dup:
            _inflight.add(key)
    if dup:
        user = _sent_before(bot, client_id)
        for _ in range(20):  # the first request may not have stored it yet
            if user:
                break
            time.sleep(0.1)
            user = _sent_before(bot, client_id)
        events = _replay(bot, user) if user else iter([("error", {"error": "That message is already being sent."})])
        if req.query.get("stream") == "0":
            got = dict(events)
            return respond_json(start, {"user": got.get("user"), "reply": got.get("done")} if "done" in got
                                else {"error": (got.get("error") or {}).get("error")}, 200 if "done" in got else 409)
        start("200 OK", _headers("text/event-stream; charset=utf-8",
                                 [("Cache-Control", "no-cache, no-transform"), ("X-Accel-Buffering", "no")]))
        return (_sse(ev, data) for ev, data in events)
    try:
        return _run_chat_once(req, start, bot, text, images, client_id, edit=edit, show=show, files=files, key=key)
    except BaseException:
        if key:
            with _inflight_lock:
                _inflight.discard(key)
        raise


def _run_chat_once(req, start, bot, text, images, client_id, edit=None, show=None, files=None, key=None):
    if req.query.get("stream") == "0":
        got = {}

        def keep(ev, data):
            got[ev] = data
        try:
            _chat_worker(bot, text, images, client_id, keep, edit=edit, show=show, files=files)
        finally:
            if key:
                with _inflight_lock:
                    _inflight.discard(key)
        if "done" in got:
            out = {"user": got["user"], "reply": got["done"]}
            if "ack" in got:
                out["ack"] = got["ack"]
            return respond_json(start, out)
        return respond_json(start, {"error": got.get("error", {}).get("error", "no reply"),
                                    "user": got.get("user")}, 502)

    q = queue.Queue()

    def work():
        try:
            _chat_worker(bot, text, images, client_id, lambda e, d: q.put((e, d)), edit=edit, show=show, files=files)
        finally:
            if key:
                with _inflight_lock:
                    _inflight.discard(key)
    threading.Thread(target=work, name="chat", daemon=True).start()

    def gen():
        _push_mod_seen()
        yield b": stream open\n\n"
        while True:
            try:
                ev, data = q.get(timeout=PING_SECONDS)
            except queue.Empty:
                _push_mod_seen()  # still connected: the reply will show in the app
                yield b": ping\n\n"
                continue
            _push_mod_seen()
            yield _sse(ev, data)
            if ev in ("done", "error"):
                return

    start("200 OK", _headers("text/event-stream; charset=utf-8",
                             [("Cache-Control", "no-cache, no-transform"), ("X-Accel-Buffering", "no")]))
    return gen()


# ---- message actions: edit your last message, like / dislike a reply

_edit_lock = threading.Lock()
_TOOL_DID = {"memory_edit": "updated what I remember about you", "remind_me": "set a reminder",
             "plan_update": "updated the plan"}


def _did(names):
    out = []
    for n in names:
        tool = tools.BY_NAME.get(n) or {}
        if tool.get("risk") != "write":
            continue
        what = _TOOL_DID.get(n) or f"ran {n.replace('_', ' ')}"
        if what not in out:
            out.append(what)
    return out


def _and(items):
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def _turn_replies(bot, user):
    """The assistant messages that answered `user` (the latest user message): the ack, the reply, approval
    results and anything else stored after it, except proactive texts another source sent meanwhile."""
    out = []
    for m in db.since(user["id"], bot=bot, limit=500):
        meta = m.get("meta") or {}
        if m["role"] != "assistant":
            continue
        if meta.get("proactive") and meta.get("reply_to") != user["id"]:
            continue  # a brief, an alert, a reminder: not part of this turn
        out.append(m)
    return out


def edit_message(req, start):
    """POST /api/messages/edit {id, text}: rewrite the latest user message, drop the replies to it and
    answer again (streams like /api/chat). Tool effects the old reply had stay done; the new reply's
    meta.note says so."""
    body = req.json()
    bot = body.get("bot") or "theta"
    if bot not in BOT_IDS:
        raise HTTPError(404, "unknown bot")
    try:
        mid = int(body.get("id"))
    except (TypeError, ValueError):
        raise HTTPError(400, "id (the message id) is required") from None
    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        raise HTTPError(400, "text is required")
    text = text.strip()
    if len(text) > 20000:
        raise HTTPError(413, "message too long")
    if _APPROVE_TEXT.match(text):
        raise HTTPError(400, "that text is reserved for approval taps")
    with _edit_lock:
        msg = db.get_message(mid)
        if not msg or msg["bot"] != bot or msg["role"] != "user":
            raise HTTPError(404, "no such message")
        last = db.last_user_message(bot)
        if not last or last["id"] != mid:
            raise HTTPError(409, "only your latest message can be edited")
        if (msg.get("meta") or {}).get("tap") or (msg.get("meta") or {}).get("images"):
            raise HTTPError(409, "this message can't be edited")
        old = _turn_replies(bot, msg)
        did, discarded = [], 0
        for m in old:
            meta = m.get("meta") or {}
            did += [d for d in _did(meta.get("tools") or []) if d not in did]
            for aid in meta.get("approvals") or []:
                ap = db.get_approval(aid)
                if ap and ap["state"] == "pending" and db.set_approval(aid, "denied", expect="pending"):
                    discarded += 1  # its card is going away, so it must not be approvable later
                elif ap and ap["state"] == "done" and "sent what you approved" not in did:
                    did.append("sent what you approved")
        note = None
        if did:
            note = f"Note: the earlier reply already {_and(did)}; that wasn't undone."
        if discarded:
            note = (note + " " if note else "Note: ") + "The action that was waiting for your OK was discarded."
        db.delete_messages([m["id"] for m in old])
        user = db.update_message(mid, text=text, meta={"edited": int(time.time())})
    edit = {"user": user, "deleted": [m["id"] for m in old], "note": note}
    return _run_chat(req, start, bot, text, [], None, edit=edit)


def _lesson_list():
    les = persona.lessons()
    try:  # whether each one is working (server/improve.py)
        from . import improve
        improve.record(les)
        st = improve.summary()
    except Exception:  # noqa: BLE001
        st = {}
    keep = ("root_cause", "rationale", "predicted", "observed", "models", "domains")  # the log, in the owner's layout
    out = [{"id": x["id"], "text": x["text"], "n": x["n"], "t": x["t"], "status": (st.get(x["id"]) or {}).get("status"),
            "sim": {k: (st.get(x["id"]) or {}).get(k) for k in keep}} for x in les]
    try:  # lessons Theta proposed about itself that a review hasn't adopted (yet): shown, not used
        from . import selfcheck
        have = {x["id"] for x in out}
        out += [dict(p, proposed=True) for p in selfcheck.proposals() if p["id"] not in have]
    except Exception:  # noqa: BLE001
        pass
    return out


def feedback_route(req, start):
    p, m = req.path, req.method
    if p == "/api/feedback" and m == "POST":
        body = req.json()
        try:
            mid, vote = int(body.get("message_id")), int(body.get("vote"))
        except (TypeError, ValueError):
            raise HTTPError(400, "message_id and vote (1, -1 or 0) are required") from None
        if vote not in (1, -1, 0) or isinstance(body.get("vote"), bool):
            raise HTTPError(400, "vote must be 1, -1 or 0")
        reason = body.get("reason") or ""
        if not isinstance(reason, str):
            raise HTTPError(400, "reason must be a string")
        reason = re.sub(r"\s+", " ", reason).strip()[:300]
        msg = db.get_message(mid)
        if not msg or msg["role"] != "assistant":
            raise HTTPError(404, "no such reply")
        meta = msg.get("meta") or {}
        prompt = db.last_user_message(msg["bot"], before=mid) if not meta.get("proactive") else None
        db.set_feedback(mid, vote, reason if vote < 0 else "", (prompt or {}).get("text", ""), msg["text"],
                        meta.get("model"), meta.get("tier"))
        db.update_message(mid, meta={"vote": vote or None, "vote_reason": (reason if vote < 0 and reason else None)})
        return respond_json(start, {"ok": True, "message_id": mid, "vote": vote, "lessons": _lesson_list()})
    if p == "/api/feedback/summary":
        if m == "DELETE":
            key = req.query.get("id") or ""
            les = next((x for x in persona.lessons() if x["id"] == key), None)
            if les is None and key.startswith("s:"):  # a proposed one not in use yet: removing it mutes it too
                from . import selfcheck
                les = next((x for x in selfcheck.candidates() if x["id"] == key), None)
            if les is None:
                raise HTTPError(404, "no such lesson")
            if key.startswith("s:"):  # one Theta made itself: there are no ratings to dismiss, so mute the cause
                from . import selfcheck
                selfcheck.mute(key[2:])
            else:
                db.dismiss_feedback(les["rows"])
            return respond_json(start, {"ok": True, "lessons": _lesson_list()})
        if m != "GET":
            raise HTTPError(405, "method not allowed")
        rows = db.feedback(limit=5000, include_dismissed=True)
        return respond_json(start, {"lessons": _lesson_list(),
                                    "likes": sum(1 for r in rows if r["vote"] > 0),
                                    "dislikes": sum(1 for r in rows if r["vote"] < 0)})
    if p == "/api/feedback/export" and m == "GET":
        # liked replies as golden-conversation seeds: save as evals/feedback.jsonl
        lines = [json.dumps({"prompt": r["prompt"], "reply": r["reply"], "tier": r["tier"], "model": r["model"]},
                            ensure_ascii=False) for r in reversed(db.feedback(limit=5000, include_dismissed=True, vote=1))]
        data = ("\n".join(lines) + ("\n" if lines else "")).encode()
        start("200 OK", _headers("application/x-ndjson; charset=utf-8",
                                 [("Content-Length", str(len(data))), ("Cache-Control", "no-store"),
                                  ("Content-Disposition", 'attachment; filename="feedback.jsonl"')]))
        return [data]
    raise HTTPError(405 if p in ("/api/feedback", "/api/feedback/export") else 404, "not found")


# ---- push + settings (push.py is optional)

def _push():
    mod = _optional("push")
    if mod is None:
        raise HTTPError(501, "push isn't installed yet")
    return mod


def push_routes(req, start):
    mod = _push()
    sub = req.path[len("/api/push/"):]
    if sub == "key" and req.method == "GET":
        fn = _first(mod, "public_key", "vapid_public_key", "get_public_key", "key")
        key = fn() if fn else getattr(mod, "VAPID_PUBLIC_KEY", None)
        if not key:
            raise HTTPError(503, "push has no VAPID key configured")
        return respond_json(start, {"key": key})
    if sub == "subscribe" and req.method == "POST":
        s = req.json().get("subscription")
        if not isinstance(s, dict) or not isinstance(s.get("endpoint"), str):
            raise HTTPError(400, "subscription with an endpoint is required")
        fn = _first(mod, "subscribe", "add_subscription")
        res = fn(s) if fn else db.add_push_sub(s)
        if isinstance(res, dict) and res.get("ok") is False:
            raise HTTPError(400, str(res.get("error") or "subscription refused"))
        return respond_json(start, {"ok": True})
    if sub == "test" and req.method == "POST":
        fn = _first(mod, "send_test", "test")
        if fn:
            res = fn()
        else:
            notify = _first(mod, "notify")
            if not notify:
                raise HTTPError(501, "push can't send yet")
            res = notify(title="Theta", body="Test notification from Theta.", url="/")
        out = {"ok": True}
        if isinstance(res, dict):
            out.update(res)
        elif res is not None:
            out["result"] = _jsonable(res)
        return respond_json(start, out)
    raise HTTPError(404 if sub not in ("key", "subscribe", "test") else 405, "not found")


def current_settings():
    out = {}
    for k, d in SETTINGS_DEFAULTS.items():
        v = db.get_setting(k)
        out[k] = d if v is None else v
    return out


PC_PERMS = ("request", "default", "auto", "turbo")


def _clean_settings(body):
    out = {}
    if "pc_perm" in body:  # Permissions pill in the chat composer
        perm = str(body["pc_perm"] or "").strip().lower()
        if perm not in PC_PERMS:
            raise HTTPError(400, "pc_perm must be one of: " + ", ".join(PC_PERMS))
        out["pc_perm"] = perm
    if "proactive" in body:
        out["proactive"] = bool(body["proactive"])
    if "quiet" in body:
        q = body["quiet"]
        if q is not None and not (isinstance(q, list) and len(q) == 2 and
                                  all(isinstance(h, int) and not isinstance(h, bool) and 0 <= h <= 23 for h in q)):
            raise HTTPError(400, "quiet must be [start_hour, end_hour] (0-23) or null")
        out["quiet"] = q
    if "tz" in body:
        tz = body["tz"]
        try:
            from zoneinfo import ZoneInfo
            ZoneInfo(str(tz))
        except Exception:
            raise HTTPError(400, "unknown time zone") from None
        out["tz"] = str(tz)
    if "texts_auto" in body:
        out["texts_auto"] = bool(body["texts_auto"])
    if "developer" in body:
        out["developer"] = bool(body["developer"])
    if "helpers" in body:
        out["helpers"] = bool(body["helpers"])
    if "lookahead" in body:  # Theta looks ahead four times a day (server/lookahead.py)
        out["lookahead"] = bool(body["lookahead"])
    if "initiative_on" in body:  # Settings > Notifications: Theta checks in on its own (server/initiative.py)
        out["initiative_on"] = bool(body["initiative_on"])
    if "initiative_hours" in body:  # how often it checks (2, 3 or 6 hours)
        try:
            h = int(body["initiative_hours"])
        except (TypeError, ValueError):
            raise HTTPError(400, "initiative_hours must be 2, 3 or 6")
        if h not in (2, 3, 6):
            raise HTTPError(400, "initiative_hours must be 2, 3 or 6")
        out["initiative_hours"] = h
    if "two_drafts" in body:  # two drafts, the grader sends the better one (server/drafts.py)
        out["two_drafts"] = bool(body["two_drafts"])
    if "subagent_daily_usd" in body:  # Settings > Usage > Workers: 0 turns workers off
        try:
            usd = float(body["subagent_daily_usd"])
        except (TypeError, ValueError):
            raise HTTPError(400, "subagent_daily_usd must be a number of dollars")
        if not 0 <= usd <= 5:
            raise HTTPError(400, "the workers' daily budget is between $0 and $5")
        out["subagent_daily_usd"] = round(usd, 4)
    if "bot_name" in body:
        n = re.sub(r"\s+", " ", str(body["bot_name"] or "")).strip()
        if not re.fullmatch(r"[\w .'-]{1,24}", n):
            raise HTTPError(400, "bot_name must be 1-24 letters, spaces, dots, apostrophes or hyphens")
        out["bot_name"] = n
    if "loc" in body:
        loc = body["loc"]
        if loc is not None:
            try:
                lat, lon = float(loc["lat"]), float(loc["lon"])
            except (TypeError, KeyError, ValueError):
                raise HTTPError(400, "loc must be {lat, lon} or null") from None
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise HTTPError(400, "loc out of range")
            loc = {"lat": round(lat, 4), "lon": round(lon, 4)}
            try:  # the travel log (server/places.py): where the app was when it shared its rounded spot
                from . import places
                places.record(loc["lat"], loc["lon"], "app")
            except Exception:  # noqa: BLE001
                pass
        out["loc"] = loc
    return out


def settings(req, start):
    mod = _push()
    if req.method == "POST":
        changes = _clean_settings(req.json())
        fn = _first(mod, "set_settings", "save_settings")
        if fn:
            fn(changes)
        else:
            for k, v in changes.items():
                db.set_setting(k, v)
        hook = _first(mod, "settings_changed")
        if hook:
            hook(changes)
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    fn = _first(mod, "get_settings")
    s = current_settings()
    if fn:
        got = fn()
        if isinstance(got, dict):
            s.update(got)
    return respond_json(start, s)


# ---- other API

def connections():
    from . import vantage as _vantage
    vantage = _vantage.configured()
    base = [
        {"id": "gmail", "name": "Gmail", "connected": False, "what": "Search, read, draft and send mail"},
        {"id": "calendar", "name": "Google Calendar", "connected": False, "what": "See and add events, reminders"},
        {"id": "drive", "name": "Google Drive", "connected": False, "what": "Find and read your files"},
        {"id": "vantage", "name": "Vantage", "connected": vantage, "what": "Events near you and in the world"},
        {"id": "search", "name": "Web search", "connected": router.search_live(),
         "what": "Live facts, news and prices, with sources" + (
             "" if os.environ.get("TAVILY_API_KEY") else " (through Theta's browser; a Tavily key makes it faster)")},
    ]
    try:
        from . import ext
        built = ext.connections(base)
    except Exception:  # noqa: BLE001
        built = base
    from . import account, catalog
    out = catalog.merge(built)
    return out if account.developer() else [_plain(c) for c in out]


# server setup in a connection's note ("set TELNYX_API_KEY on the server", "Railway: Variables") is for whoever runs
# Theta; everyone else sees one plain line
_SETUP_WORDS = re.compile(r"\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b|\bRailway\b|on the server\b|redeploy|pip install|Dockerfile|"
                          r"Playwright|API key", re.I)
_PLAIN_NOTE = "Not set up on this Theta yet. Whoever runs your Theta can turn it on."


def _plain(c):
    c = dict(c)
    for k in ("note", "how", "fix", "what"):
        if isinstance(c.get(k), str) and _SETUP_WORDS.search(c[k]):
            c[k] = _PLAIN_NOTE if k != "what" else _SETUP_WORDS.split(c[k])[0].rstrip(" ,(") or c[k]
    if isinstance(c.get("what"), str):
        c["what"] = re.sub(r"\s*\([^)]*\bkey\b[^)]*\)", "", c["what"])
    for k in ("steps", "setup"):
        c.pop(k, None)
    return c


def memory_route(req, start):
    mod = _optional("memory")
    if mod is None:
        raise HTTPError(501, "memory isn't installed yet")
    if req.method == "POST":
        body = req.json()
        op = body.get("op")
        if op not in ("add", "replace", "remove"):
            raise HTTPError(400, "op must be add, replace or remove")
        for k in ("text", "old"):
            if body.get(k) is not None and not isinstance(body.get(k), str):
                raise HTTPError(400, f"{k} must be a string")
        res = mod.edit(op, body.get("text") or "", body.get("old"))
        return respond_json(start, {"ok": bool(res.get("ok")), "block": res.get("block", ""),
                                    **({"error": res["error"]} if res.get("error") else {})},
                            200 if res.get("ok") else 400)
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, {"block": mod.block(), "cap": getattr(mod, "CAP", None)})


def login(req, start):
    body = req.json()
    key = os.environ.get("PROTOS_KEY", "")
    got = body.get("key")
    if not isinstance(got, str):
        raise HTTPError(400, "key is required")
    if key and _locked():
        raise HTTPError(429, "Too many wrong keys. Try again in a few minutes.")
    if key and not hmac.compare_digest(got.encode(), key.encode()):
        _failed()
        time.sleep(0.4)  # slow down guessing
        raise HTTPError(401, "wrong key")
    return respond_json(start, {"ok": True, "auth": bool(key)}, extra=[session_cookie(req, new_session() if key else "")])


# which code is running: Railway sets the commit it deployed (shown in the app's Settings, so it's easy to tell
# whether a phone is on the latest version)
BUILD = (os.environ.get("RAILWAY_GIT_COMMIT_SHA") or os.environ.get("PROTOS_BUILD") or "")[:7]


def api(req, start):
    p, m = req.path, req.method
    if p == "/api/health":
        try:  # public: only yes/no, never the path
            from . import account
            saved = account.storage()["persistent"]
        except Exception:  # noqa: BLE001
            saved = None
        return respond_json(start, {"ok": True, "version": __version__, "build": BUILD, "storage_persistent": saved})
    if p == "/api/login":
        if m != "POST":
            raise HTTPError(405, "method not allowed")
        return login(req, start)
    from . import ext
    fn = ext.route(p, public=True)
    if fn:
        return fn(req, start)  # the feature checks the caller itself (OAuth state, webhook signature)
    if not authed(req):
        raise HTTPError(401, "not signed in")
    fn = ext.route(p)
    if fn:
        return fn(req, start)
    if p == "/api/events" and m == "GET":
        return events_route(req, start)
    if p == "/api/hooks" and m == "GET":
        from . import hooks
        return hooks.route_hooks(req, start)
    if p == "/api/research":
        from . import deep_research
        return deep_research.route_research(req, start)
    if p == "/api/learn/pending":
        from . import learn
        return learn.route_learn(req, start)
    if p == "/api/harness/loop":
        from . import harness_loop
        return harness_loop.route_loop(req, start)
    if p == "/api/skills" and m == "GET":
        from . import skills
        return respond_json(start, {"skills": skills.list_skills()})
    if p == "/api/verifier" and m == "GET":
        from . import verifier
        return verifier.route_verifier(req, start)
    if p == "/api/sandbox" and m == "GET":
        from . import sandbox
        return sandbox.route_sandbox(req, start)
    if p == "/api/policies":
        from . import policies
        return policies.route_policies(req, start)
    if p == "/api/trajectories" or p.startswith("/api/trajectories/"):
        from . import trajectories
        return trajectories.route_trajectories(req, start)
    if p == "/api/transcribe" and m == "POST":
        return transcribe_route(req, start)
    if p == "/api/bots" or p.startswith("/api/bots/"):
        res = bots_route(req, start, p, m)
        if m in ("POST", "DELETE"):
            broadcast_event("sync", {"reason": "bots"})
        return res
    if p == "/api/messages" and m == "GET":
        bot = req.query.get("bot") or "theta"
        msgs = db.messages(bot, before=req.int_arg("before"), limit=req.int_arg("limit", 50, 1, 200))
        return respond_json(start, {"messages": msgs})
    if p == "/api/chat" and m == "POST":
        return chat(req, start)
    if p == "/api/messages/edit" and m == "POST":
        return edit_message(req, start)
    if p == "/api/feedback" or p.startswith("/api/feedback/"):
        return feedback_route(req, start)
    if p == "/api/inbox" and m == "GET":
        ua = str(req.header("user-agent") or "")
        if "Electron" not in ua:
            _push_mod_seen()  # phone/browser is open: don't double-push; Electron desktop stays open without muting phone pushes
        return respond_json(start, {"messages": db.since(req.int_arg("since", 0, 0), bot=req.query.get("bot") or None,
                                                         limit=200)})
    if p.startswith("/api/push/"):
        return push_routes(req, start)
    if p == "/api/settings":
        res = settings(req, start)
        if m == "POST":
            broadcast_event("sync", {"reason": "settings"})
        return res
    if p == "/api/turns" and m == "GET":
        return respond_json(start, {"turns": db.turns(req.int_arg("limit", 50, 1, 1000))})
    if p == "/api/connections" and m == "GET":
        return respond_json(start, connections())
    if p == "/api/approve" and m == "POST":
        return approve(req, start)
    if p == "/api/memory":
        return memory_route(req, start)
    if p == "/api/plan" and m == "GET":
        bot = req.query.get("bot") or "theta"
        fn = getattr(db, "get_plan", None)
        return respond_json(start, {"plan": fn(bot) if callable(fn) else None})
    if p == "/api/jobs" and m == "GET":
        fn = getattr(db, "jobs", None)
        state = req.query.get("state") or None
        if state is not None and state not in getattr(db, "JOB_STATES", (state,)):
            raise HTTPError(400, "unknown job state")
        return respond_json(start, {"jobs": fn(state, req.int_arg("limit", 50, 1, 500)) if callable(fn) else []})
    if p.startswith("/api/jobs/") and m == "POST":  # {action: cancel | move, in_minutes | at}: the user's own edit
        try:
            jid = int(p.rsplit("/", 1)[-1])
        except ValueError:
            raise HTTPError(404, "no such job") from None
        body = req.json()
        try:
            out = tools.BY_NAME["reminders"]["run"]({**{k: body.get(k) for k in ("in_minutes", "at") if body.get(k) is not None},
                                                    "action": body.get("action"), "id": jid}, {"bot": "theta"})
        except tools.ToolError as e:
            raise HTTPError(400, str(e)) from None
        return respond_json(start, {"ok": True, "result": out})
    if p == "/api/tick" and m == "POST":
        jobs_sent = run_jobs() + run_features()
        res = run_proactive()
        out = {"ok": True, "jobs": [x["id"] for x in jobs_sent]}
        if isinstance(res, list):
            out["sent"] = [_jsonable(x) for x in res]
        elif isinstance(res, dict):
            out.update({k: _jsonable(v) for k, v in res.items()})
        elif res is not None:
            out["result"] = _jsonable(res)
        return respond_json(start, out)
    known = {"/api/bots", "/api/messages", "/api/chat", "/api/inbox", "/api/connections", "/api/tick", "/api/turns",
             "/api/approve", "/api/plan", "/api/jobs", "/api/messages/edit"}
    raise HTTPError(405 if p in known else 404, "method not allowed" if p in known else "not found")


# ---- Cross-device live sync (/api/events SSE) & server-backed voice transcription (/api/transcribe)

_event_subs = set()
_event_lock = threading.Lock()


def broadcast_event(kind, data=None):
    """Push a lightweight event to all connected devices (Desktop, iPhone PWA, Desk Pet)."""
    payload = {"type": kind, "ts": round(time.time(), 3), **(data or {})}
    with _event_lock:
        subs = list(_event_subs)
    for q in subs:
        try:
            q.put_nowait(payload)
        except Exception:  # noqa: BLE001
            pass


def events_route(req, start):
    """GET /api/events — signed-in SSE stream so Phone, Desktop, and Desk Pet stay in instant sync."""
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    q = queue.Queue(maxsize=64)
    with _event_lock:
        _event_subs.add(q)

    def gen():
        try:
            yield b": events open\n\n"
            while True:
                try:
                    ev = q.get(timeout=25)
                    yield _sse(ev.get("type") or "sync", ev)
                except queue.Empty:
                    yield b": ping\n\n"
        finally:
            with _event_lock:
                _event_subs.discard(q)

    start("200 OK", _headers("text/event-stream; charset=utf-8",
                             [("Cache-Control", "no-cache, no-transform"), ("X-Accel-Buffering", "no")]))
    return gen()


def transcribe_route(req, start):
    """POST /api/transcribe — transcribe recorded audio (webm/mp4/ogg/wav) via Gemini for reliable iPhone PWA voice."""
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    raw = req.raw_body() if hasattr(req, "raw_body") else req.body
    if not raw or len(raw) < 100:
        raise HTTPError(400, "audio is empty")
    if len(raw) > 12 * 1024 * 1024:
        raise HTTPError(413, "audio clip too large (max 12 MB)")
    ct = (req.header("content-type") or "audio/webm").split(";")[0].strip().lower()
    if not ct.startswith("audio/"):
        ct = "audio/webm"
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or ""
    if not api_key:
        raise HTTPError(503, "GEMINI_API_KEY is not configured for voice transcription.")
    import base64
    import urllib.request
    model = "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "contents": [{
            "parts": [
                {"text": "Transcribe the spoken words accurately. Output ONLY the plain transcript text with no quotes, timestamps, or commentary. If silent or unintelligible, output empty string."},
                {"inline_data": {"mime_type": ct, "data": base64.b64encode(raw).decode("ascii")}},
            ]
        }],
        "generationConfig": {"temperature": 0.0, "maxOutputTokens": 512},
    }
    try:
        r = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                   headers={"Content-Type": "application/json"}, method="POST")
        with urllib.request.urlopen(r, timeout=25) as resp:
            body = json.loads(resp.read().decode("utf-8", "replace"))
        parts = (((body.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [])
        text = "".join(str(p.get("text") or "") for p in parts).strip()
        return respond_json(start, {"text": text})
    except Exception as e:  # noqa: BLE001
        raise HTTPError(502, f"Voice transcription failed: {str(e)[:140]}") from None


# ---- static (web/)

_PLACEHOLDER = (b"<!doctype html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width'>"
                b"<title>Theta</title></head><body style='font-family:system-ui;background:#0b0d12;color:#cfd6e4;"
                b"padding:24px'><p>Theta's server is running. The app (web/) isn't built yet.</p></body></html>")


_SW_VER_RE = re.compile(rb'const VERSION = "([^"]+)";')


def _web_asset_hash(base):
    """Short content/mtime digest of web/ shell assets so /sw.js busts PWA cache automatically."""
    import hashlib
    h = hashlib.sha256()
    for root_dir in (base, os.path.join(base, "features")):
        if not os.path.isdir(root_dir):
            continue
        for name in sorted(os.listdir(root_dir)):
            if not name.endswith((".js", ".css", ".html", ".webmanifest")):
                continue
            fp = os.path.join(root_dir, name)
            try:
                st = os.stat(fp)
                h.update(f"{os.path.relpath(fp, base)}:{st.st_size}:{st.st_mtime_ns}\n".encode())
            except OSError:
                continue
    return h.hexdigest()[:10]


def static(req, start):
    if req.method not in ("GET", "HEAD"):
        raise HTTPError(405, "method not allowed")
    base = os.path.realpath(web_dir())
    p = req.path
    if p in ("/", "/index.html"):
        rel = "index.html"
    elif p in ("/sw.js", "/manifest.webmanifest", "/favicon.ico", "/robots.txt"):
        rel = p[1:]
    elif p.startswith("/static/"):
        rel = urllib.parse.unquote(p[len("/static/"):])
    elif p.startswith("/icons/"):
        rel = urllib.parse.unquote(p[1:])
    else:
        raise HTTPError(404, "not found")
    full = os.path.realpath(os.path.join(base, rel))
    if not (full == base or full.startswith(base + os.sep)) or "\x00" in rel:
        raise HTTPError(404, "not found")
    if not os.path.isfile(full):
        if rel == "index.html":
            start("200 OK", _headers("text/html; charset=utf-8", [("Content-Length", str(len(_PLACEHOLDER)))]))
            return [_PLACEHOLDER] if req.method == "GET" else [b""]
        raise HTTPError(404, "not found")
    with open(full, "rb") as f:
        data = f.read()
    if rel == "sw.js":
        tag = _web_asset_hash(base).encode()
        data = _SW_VER_RE.sub(rb'const VERSION = "theta-shell-' + tag + rb'";', data, count=1)
    ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
    if ctype.startswith("text/") or ctype in ("application/json", "application/manifest+json", "image/svg+xml"):
        ctype += "; charset=utf-8"
    extra = [("Content-Length", str(len(data))), ("Cache-Control", "no-cache")]
    if rel == "sw.js":
        extra.append(("Service-Worker-Allowed", "/"))
    start("200 OK", _headers(ctype, extra))
    return [data] if req.method == "GET" else [b""]


# ---- the WSGI app

def app(environ, start_response):
    req = Req(environ)

    def start(status, headers, *a):  # adds the session-token swap, if authed() asked for one
        if req.upgrade_cookie:
            headers = list(headers) + [req.upgrade_cookie]
        return start_response(status, headers, *a)
    try:
        if req.path.startswith("/api/"):
            return api(req, start)
        return static(req, start_response)
    except HTTPError as e:
        return respond_json(start_response, {"error": e.message}, e.status)
    except Exception:
        log(f"{req.method} {req.path} failed:\n" + traceback.format_exc())
        return respond_json(start_response, {"error": "internal error"}, 500)


application = app  # for WSGI servers that look for `application`


# ---- background tick + dev server

_ticker_started = False


def start_ticker(interval=TICK_SECONDS, first=20):
    """Run due jobs every JOB_SECONDS and proactive.run() every `interval` seconds (unless PROTOS_TICK=0)."""
    global _ticker_started
    if _ticker_started or os.environ.get("PROTOS_TICK", "1") == "0":
        return None
    _ticker_started = True

    def loop():
        time.sleep(min(first, JOB_SECONDS))
        next_pro = time.monotonic() + max(0, first - JOB_SECONDS)
        while True:
            try:
                run_jobs()
            except Exception:
                log("jobs tick failed:\n" + traceback.format_exc())
            run_features()
            if time.monotonic() >= next_pro:
                next_pro = time.monotonic() + interval
                try:
                    run_proactive()
                except HTTPError:
                    pass  # proactive.py not there yet
                except Exception:
                    log("proactive tick failed:\n" + traceback.format_exc())
            time.sleep(min(JOB_SECONDS, interval))
    t = threading.Thread(target=loop, name="proactive-tick", daemon=True)
    t.start()
    return t


class ThreadingWSGIServer(socketserver.ThreadingMixIn, WSGIServer):
    daemon_threads = True
    allow_reuse_address = True


class QuietHandler(WSGIRequestHandler):
    def log_message(self, fmt, *args):
        if os.environ.get("PROTOS_QUIET") != "1":
            sys.stderr.write("[http] %s %s\n" % (self.address_string(), fmt % args))


def make(host="0.0.0.0", port=8780):
    return make_server(host, port, app, server_class=ThreadingWSGIServer, handler_class=QuietHandler)


def _need_key():
    """On a public address, no key would mean anyone could read your chats and use your model keys: don't start."""
    if not os.environ.get("PROTOS_KEY") and (os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("PROTOS_PUBLIC")):
        log("PROTOS_KEY is not set. Set it in the service's variables, then redeploy. Not starting.")
        raise SystemExit(2)


def startup():
    """Everything a server does before it takes requests (both runners: this file's threaded server and
    server/asgi.py under uvicorn)."""
    db.init()
    _need_key()
    if not os.environ.get("PROTOS_KEY"):
        log("WARNING: PROTOS_KEY is not set, so the API has no auth. Local dev only.")
    try:  # say it loudly when Theta's memory won't survive the next deploy (no Railway volume)
        from . import account
        st = account.storage()
        log(("storage: " if st["persistent"] else "WARNING storage: ") + st["why"])
    except Exception as e:  # noqa: BLE001
        log(f"storage: couldn't check ({type(e).__name__})")
    avail = models.available()
    log(f"models available: {', '.join(avail) or 'none (set DEEPSEEK_API_KEY or another key)'}")
    if os.environ.get("PROTOS_SELFCHECK", "1") != "0":  # Theta reviews its own replies (server/selfcheck.py)
        from . import selfcheck
        selfcheck.ENABLED = True
    start_ticker()


def _asgi_ready():
    """uvicorn and friends are installed, and not turned off (PROTOS_ASGI=0)."""
    if os.environ.get("PROTOS_ASGI", "1") == "0":
        return False
    import importlib.util
    return all(importlib.util.find_spec(m) for m in ("uvicorn", "starlette", "a2wsgi"))


def serve():
    """`python -m server`: the same as `uvicorn server.asgi:asgi_app --host $HOST --port $PORT` when uvicorn is
    installed (it adds the WebSocket that live phone calls stream over); otherwise the threaded stdlib server."""
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8780"))
    _need_key()  # before uvicorn too, so the process exits with the reason (not uvicorn's lifespan error)
    if _asgi_ready():
        import uvicorn
        log(f"theta-protos {__version__} (ASGI) on http://{host}:{port}")
        uvicorn.run("server.asgi:asgi_app", host=host, port=port, proxy_headers=True, forwarded_allow_ips="*",
                    log_level="warning", timeout_graceful_shutdown=10)
        return
    startup()
    httpd = make(host, port)
    log(f"theta-protos {__version__} on http://{host}:{port}")
    import signal

    def _term(*_a):  # a redeploy sends SIGTERM: shut down like Ctrl-C, so the cleanup below runs
        raise KeyboardInterrupt
    try:
        signal.signal(signal.SIGTERM, _term)
    except ValueError:  # not the main thread (tests)
        pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        if "server.browser" in sys.modules:  # stop the browser's driver before we go, so it doesn't crash on a dead pipe
            sys.modules["server.browser"].shutdown()


def _on_message(msg):  # every stored message passes here: push.on_message pushes an agent's when the app is closed
    from . import push
    push.on_message(msg)


if _on_message not in db.on_message:
    db.on_message.append(_on_message)
