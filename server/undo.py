"""Undo: every undoable thing Theta does can be put back with one tap on its receipt ("done becomes a dot").

A tool that changed something calls offer(ctx, ...) with the steps that put it back: other tools and the exact
args, worked out when it ran (the message ids it archived, the folder a file came from, the old name, the event's
old time). record() stores the offers when the turn ends (or the approval runs) and returns {id, text, what} for
the message's receipts; POST /api/undo {id} runs the steps, once.

Only these tools can be an undo step (UNDO_TOOLS). A step runs directly, without the approval card its tool would
otherwise need, because the person's own tap on Undo is the yes (the app's signed-in connection, never chat text
or a model call). Offers keep for KEEP seconds (Gmail and Drive keep trash for 30 days).

    POST /api/undo {id}  -> {ok, text}   (409 when it was already undone, 410 when it's too old)
"""
import json
import secrets
import threading
import time

from . import db

KEEP = 30 * 86400
UNDO_TOOLS = ("gmail_restore", "gmail_filter_delete", "drive_restore", "drive_rename", "drive_move",
              "calendar_delete", "calendar_move", "home_control", "todoist_reopen", "icloud_event_delete")
_lock = threading.Lock()


def _conn():
    c = db._conn()
    c.execute("CREATE TABLE IF NOT EXISTS undo_log (id TEXT PRIMARY KEY, t REAL NOT NULL, bot TEXT, text TEXT, "
              "what TEXT, steps TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'ready', result TEXT)")
    return c


def offer(ctx, text, what, steps, done=None):
    """From a tool's run: `text` is the receipt ("Archived 14 emails."), `what` what Undo puts back ("14 emails,
    back into your inbox"), `steps` [(tool, args)], `done` the receipt after undoing."""
    if ctx is None or not steps:
        return
    steps = [{"tool": t, "args": a} for t, a in steps if t in UNDO_TOOLS]
    if steps:
        ctx.setdefault("undo_offers", []).append({"text": str(text)[:160], "what": str(what)[:160],
                                                  "steps": steps, "done": str(done or "Put back.")[:160]})


def record(ctx, bot="theta"):
    """Store the turn's offers; [{id, text, what}] for the message's receipts. Clears them from ctx."""
    offers = (ctx or {}).pop("undo_offers", None) or []
    out = []
    if not offers:
        return out
    c = _conn()
    for o in offers[:8]:
        uid = secrets.token_hex(8)
        c.execute("INSERT INTO undo_log (id, t, bot, text, what, steps) VALUES (?, ?, ?, ?, ?, ?)",
                  (uid, time.time(), bot, o["text"], o["what"], json.dumps({"steps": o["steps"], "done": o["done"]})))
        out.append({"id": uid, "text": o["text"], "what": o["what"]})
    c.commit()
    return out


def receipts(entries):
    """The receipts for a message's meta: one line each, with Undo (the app's dots draw them)."""
    return [{"text": e["text"], "undo": {"path": "/api/undo", "body": {"id": e["id"]}, "what": e["what"]}} for e in entries]


def get(uid):
    row = _conn().execute("SELECT id, t, bot, text, what, steps, state, result FROM undo_log WHERE id = ?", (uid,)).fetchone()
    if not row:
        return None
    keys = ("id", "t", "bot", "text", "what", "steps", "state", "result")
    d = dict(zip(keys, row))
    d["steps"] = json.loads(d["steps"])
    return d


def run(uid, now=None):
    """Put it back. Returns (status, text): 200, 404 (no such undo), 409 (already undone), 410 (too old), 502."""
    from . import tools
    now = time.time() if now is None else now
    with _lock:
        e = get(str(uid or ""))
        if not e:
            return 404, "There's nothing to undo there."
        if e["state"] != "ready":
            return 409, e.get("result") or "That was already put back."
        if now - float(e["t"]) > KEEP:
            return 410, "That's too old to undo now."
        c = _conn()
        c.execute("UPDATE undo_log SET state = 'running' WHERE id = ? AND state = 'ready'", (e["id"],))
        c.commit()
    tools._ext()
    done, failed = [], None
    for step in e["steps"]["steps"]:
        tool = tools.BY_NAME.get(step["tool"])
        if tool is None or step["tool"] not in UNDO_TOOLS:
            failed = f"{step['tool']} isn't available"
            break
        try:
            args = tools.validate(tool, dict(step["args"]))
            done.append(str(tool["run"](args, {"bot": e["bot"] or "theta", "now": now, "undo": True})))
        except Exception as ex:  # noqa: BLE001  a ToolError or a service error: say it, keep what worked
            failed = str(ex)[:200]
            break
    ok = failed is None
    text = (e["steps"].get("done") or "Put back.") if ok else ("Only part of it went back: " if done else "Couldn't put it back: ") + failed
    c = _conn()
    c.execute("UPDATE undo_log SET state = ?, result = ? WHERE id = ?", ("undone" if ok else ("partial" if done else "ready"), text, e["id"]))
    c.commit()
    if ok:
        _mark_undone(e, text)
    return (200 if ok else 502), text


def _mark_undone(e, text):
    """The receipt (or approval card) that offered this undo says it was put back, so a reload shows no Undo."""
    try:
        for m in reversed(db.messages(e["bot"] or "theta", limit=300)):
            meta = m.get("meta") or {}
            hit = False
            recs = [dict(r, undone=text) if isinstance(r, dict) and ((r.get("undo") or {}).get("body") or {}).get("id") == e["id"]
                    else r for r in meta.get("receipts") or []]
            if recs != (meta.get("receipts") or []):
                meta["receipts"], hit = recs, True
            cards = [dict(cd, undone=text, undo=None) if isinstance(cd, dict) and ((cd.get("undo") or {}).get("body") or {}).get("id") == e["id"]
                     else cd for cd in meta.get("cards") or []]
            if cards != (meta.get("cards") or []):
                meta["cards"], hit = cards, True
            if hit:
                db.update_message(m["id"], meta=meta)
                return
    except Exception:  # noqa: BLE001  the undo happened; only the old receipt's label is stale
        pass


def route(req, start):
    from . import app
    if req.method != "POST":
        raise app.HTTPError(405, "method not allowed")
    body = req.json()
    status, text = run(body.get("id"))
    if status == 200:  # the chat says what happened too, quietly, as Theta
        try:
            db.add_message((get(body.get("id")) or {}).get("bot") or "theta", "assistant", text,
                           {"source": "undo", "undo": body.get("id")})
        except Exception:  # noqa: BLE001
            pass
    return app.respond_json(start, {"ok": status == 200, "text": text}, status)


ROUTES = {"/api/undo": route}
