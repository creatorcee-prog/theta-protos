"""Names the app knows, for the message box (web/features/mentions.js): it highlights them as you type, and suggests
them, Discord-style, after "@" or the first letters of one. Also highlighted in the chat.

    GET /api/vocab -> {"items": [{"text", "kind", "sub", "insert"}]}

kind: agent (inserted as its address, job-hunter@home), contact, chip, routine, worker (a background job's
address), app (Calendar, Gmail...). Names only, plus what an item is: no phone numbers or emails leave here.
"""
from . import db

APPS = ["Calendar", "Gmail", "Google Drive", "Phone calls", "Texts", "Browser", "Bank", "Workers", "Chips",
        "Routines", "Memory", "Reminders", "Weather", "Contacts", "Settings", "Vantage"]


def items():
    out, seen = [], set()

    def add(text, kind, sub="", insert=None):
        t = str(text or "").strip()
        if not t or len(t) > 48 or (t.lower(), kind) in seen:
            return
        seen.add((t.lower(), kind))
        out.append({"text": t, "kind": kind, "sub": sub, "insert": insert or t})
    try:
        from . import agents, workers
        for a in agents.all_agents():
            add(a["name"], "agent", workers.address(a["id"]), workers.address(a["id"]))
        for j in workers.all_jobs()[-8:]:
            add(j.get("address"), "worker", j.get("title", ""))
    except Exception:  # noqa: BLE001
        pass
    try:
        from . import contacts
        for c in contacts.everyone()[:300]:
            add(c.get("name"), "contact", "Contact")
    except Exception:  # noqa: BLE001
        pass
    try:
        from . import chips
        for c in chips.all_chips():
            if c.get("on", True):
                add(c.get("name"), "chip", "Chip")
    except Exception:  # noqa: BLE001
        pass
    try:
        from . import routines
        for r in routines.all_routines():
            add(r.get("name"), "routine", "Routine")
    except Exception:  # noqa: BLE001
        pass
    for a in APPS:
        add(a, "app", "App")
    return out


def _route(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, {"items": items()})


ROUTES = {"/api/vocab": _route}
