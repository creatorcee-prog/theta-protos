"""Undo on receipts (server/undo.py): an undoable action offers its way back with exactly what it changed; the turn's
offers become receipts; POST /api/undo runs the steps once (the user's tap is the yes, so a step whose tool would
otherwise need an approval card runs); approved actions get Undo on their card; the old receipt says it was put back.
Google's API is faked; nothing leaves the machine."""
import io, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_TZ="America/Denver", PROTOS_QUIET="1")
from server import app, db, ext, gdrive, google, tools, undo  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
CALLS = []
EVENTS = {"solo123": {"id": "solo123", "summary": "Dentist", "start": {"dateTime": "2026-12-01T09:00:00-07:00"},
                      "end": {"dateTime": "2026-12-01T10:00:00-07:00"}}}
FILES = {"1AbCdEfGhIjK": {"id": "1AbCdEfGhIjK", "name": "Taxes 2025", "parents": ["0FoLdErOlDdD"]}}


def fake_api(method, url, body=None, params=None, raw=False, headers=None, _retry=True):
    CALLS.append((method, url, body, params))
    if "/events/" in url and method == "GET":
        return EVENTS[url.rsplit("/", 1)[-1]]
    if "/calendars/primary/events" in url and method == "POST":
        return {"id": "newev789", "htmlLink": "https://calendar.example/e"}
    if "/files/" in url and method == "GET":
        return FILES[url.rsplit("/", 1)[-1].split("?")[0]]
    if "/files/" in url and method == "PATCH":
        return {"id": url.rsplit("/", 1)[-1], "name": "Taxes 2025"}
    return {}


google.api = fake_api
google._need = lambda service: None
google.connected = lambda *a, **k: True
google.account = lambda: "me@example.com"
gdrive._full = lambda ctx: None
IDS = ["18c2f0a1b2c3d4e5", "28c2f0a1b2c3d4e6"]

# ---------------------------------------------------------------- an action offers its way back
ctx = {"bot": "theta"}
ok, out = tools.execute("gmail_archive", {"message_ids": IDS}, ctx)
offers = ctx.get("undo_offers") or []
check("archiving offers an undo with exactly the ids it moved",
      ok and len(offers) == 1 and offers[0]["steps"] == [{"tool": "gmail_restore", "args": {"message_ids": IDS}}], offers)
made = undo.record(ctx, "theta")
rec = undo.receipts(made)
check("the turn's offers become receipts with Undo", len(rec) == 1 and rec[0]["text"] == "Archived 2 emails."
      and rec[0]["undo"]["path"] == "/api/undo" and rec[0]["undo"]["body"]["id"] == made[0]["id"], rec)
check("and leave the turn", "undo_offers" not in ctx)
msg = db.add_message("theta", "assistant", "Archived the two sale emails.", {"receipts": rec})

# ---------------------------------------------------------------- POST /api/undo


def post(path, body, key="k"):
    raw = json.dumps(body).encode()
    env = {"REQUEST_METHOD": "POST", "PATH_INFO": path, "QUERY_STRING": "", "CONTENT_LENGTH": str(len(raw)),
           "CONTENT_TYPE": "application/json", "wsgi.input": io.BytesIO(raw), "wsgi.url_scheme": "http", "REMOTE_ADDR": "1.2.3.4"}
    if key:
        env["HTTP_X_PROTOS_KEY"] = key
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out or b"{}")


check("signed out: refused", post("/api/undo", {"id": made[0]["id"]}, key=None)[0] == 401)
n0 = len(CALLS)
st, res = post("/api/undo", {"id": made[0]["id"]})
check("Undo puts them back: untrash and into the inbox", st == 200 and res["ok"] and any(c[1].endswith("/untrash") for c in CALLS[n0:])
      and CALLS[-1][2]["addLabelIds"] == ["INBOX"] and "back in your inbox" in res["text"], (st, res))
st2, res2 = post("/api/undo", {"id": made[0]["id"]})
check("once: a second tap changes nothing", st2 == 409 and len([c for c in CALLS[n0:] if c[1].endswith("/untrash")]) == 2, (st2, res2))
check("an unknown id", post("/api/undo", {"id": "nope"})[0] == 404)
after = [m for m in db.messages("theta", limit=20) if m["id"] == msg["id"]][0]
check("the old receipt now says it was put back (no Undo after a reload)", after["meta"]["receipts"][0].get("undone"), after["meta"])
check("and the chat has a receipt line saying so", any((m.get("meta") or {}).get("source") == "undo" for m in db.messages("theta", limit=5)))

# ---------------------------------------------------------------- approved actions get Undo on their card
aid = db.add_approval({"tool": "gmail_trash", "args": {"message_ids": IDS}, "bot": "theta", "preview": "**Move 2 emails to Trash**"})
db.add_message("theta", "assistant", "Want these gone?", {"cards": app.approval_cards([{"id": aid, "tool": "gmail_trash", "args": {"message_ids": IDS}}])})
r = app.decide_approval(aid, "approve")
check("an approved trash answers with its Undo", r["state"] == "done" and r.get("undo", {}).get("path") == "/api/undo"
      and "inbox" in r["undo"]["what"], r)
card = next(c for m in db.messages("theta", limit=10) for c in (m.get("meta") or {}).get("cards") or [] if c.get("id") == aid)
check("and the card keeps it, so it's there after a reload", card.get("undo") == r["undo"], card)
st, res = post("/api/undo", {"id": r["undo"]["body"]["id"]})
card = next(c for m in db.messages("theta", limit=10) for c in (m.get("meta") or {}).get("cards") or [] if c.get("id") == aid)
check("undoing it marks the card", st == 200 and card.get("undone") and not card.get("undo"), card)

# ---------------------------------------------------------------- the other undoable actions
ctx = {"bot": "theta"}
tools.execute("calendar_add", {"title": "Coffee with Dana", "start": "2026-12-03T15:00:00-07:00"}, ctx)
o = (ctx.get("undo_offers") or [{}])[-1]
check("adding an event offers to delete exactly that event", o.get("steps") == [{"tool": "calendar_delete", "args": {"event_id": "newev789"}}], ctx.get("undo_offers"))
ctx = {"bot": "theta"}
tools.run_approved({"tool": "calendar_move", "args": {"event_id": "solo123", "start": "2026-12-01T11:00"}}, ctx)
o = (ctx.get("undo_offers") or [{}])[-1]
check("moving an event offers to move it back to its old time", o.get("steps") == [{"tool": "calendar_move", "args": {
    "event_id": "solo123", "start": "2026-12-01T09:00:00-07:00", "end": "2026-12-01T10:00:00-07:00"}}], ctx.get("undo_offers"))
ctx = {"bot": "theta"}
tools.execute("drive_rename", {"file_id": "1AbCdEfGhIjK", "name": "Taxes (done)"}, ctx)
o = (ctx.get("undo_offers") or [{}])[-1]
check("renaming a file offers its old name back", o.get("steps") == [{"tool": "drive_rename", "args": {"file_id": "1AbCdEfGhIjK", "name": "Taxes 2025"}}], o)
ctx = {"bot": "theta"}
tools.execute("drive_move", {"file_id": "1AbCdEfGhIjK", "folder_id": "0NeWfOlDeRrR"}, ctx)
o = (ctx.get("undo_offers") or [{}])[-1]
check("moving a file offers to move it back where it was", o.get("steps") == [{"tool": "drive_move", "args": {"file_id": "1AbCdEfGhIjK", "folder_id": "0FoLdErOlDdD"}}], o)
made = undo.record(ctx, "theta")
n0 = len(CALLS)
st, res = post("/api/undo", {"id": made[0]["id"]})
check("and Undo does it", st == 200 and any(c[0] == "PATCH" and (c[3] or {}).get("addParents") == "0FoLdErOlDdD" for c in CALLS[n0:]), CALLS[n0:])
ctx = {}
undo.offer(ctx, "x", "y", [("send_email_draft", {"to": "a@b.c"}), ("gmail_restore", {"message_ids": IDS})])
check("only putting-back tools can be undo steps", [s["tool"] for s in ctx["undo_offers"][0]["steps"]] == ["gmail_restore"])
check("too old to undo", undo.run(undo.record({"undo_offers": [{"text": "a", "what": "b", "done": "c", "steps": [{"tool": "gmail_restore", "args": {"message_ids": IDS}}]}]})[0]["id"],
                                  now=__import__("time").time() + undo.KEEP + 5)[0] == 410)

js = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "features", "dotchat.js"), encoding="utf-8").read()
check("the app draws a reply's receipts with Undo, and an Undo message as a receipt line",
      "meta.receipts" in js and 'meta.source === "undo"' in js and "D.undoFor" in js)
if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all undo tests passed")
