"""Which actions wait for the user's Approve tap, and which Theta may just do (Settings > Security > Approvals).

Only what matters asks by default: anything that reaches other people, spends money or can't be undone (texts,
unsubscribing and deleting events included). Undoable tidy actions on the user's own things (the last field in
POLICY, the one place defaults live) run without a tap unless the user turns them off; a calendar change
that would email guests still asks unless the user turned that action on themselves. Two kinds, with one guard:
- tidy actions (trash, unsubscribe, delete or move an event, Drive trash) work on the user's own stuff and can
  mostly be undone; when allowed, they run in any turn.
- outward actions (email, text, calls, invites, sharing, website submits) reach other people or spend money; when
  allowed, they still need a turn the user typed (not a routine, not a picked-back-up request) in which nothing
  read outside text (mail, web pages, files), so an email can never get Theta to send something on its own.
Texts keep their own reviewer on top (server/texts.py); their switch is the "texts_auto" setting (off by default).

    GET  /api/approvals/policy             [{tool, label, what, auto, outward}]
    POST /api/approvals/policy {tool, auto}
"""
from . import db

SETTING = "auto_approve"
POLICY = [  # (tool, label, what it does, outward, runs without a tap by default)
    ("send_email_draft", "Send emails", "Emails you asked for, from your Gmail", True, False),
    ("send_text", "Send texts", "To saved contacts, after a second model reviews each one", True, False),
    ("call_someone", "Call people", "Calls to shops, offices and others for you", True, False),
    ("calendar_invite", "Send calendar invites", "Google emails each guest", True, False),
    ("drive_share", "Share Drive files", "Google emails them the link", True, False),
    ("browse_submit", "Submit on websites", "Buying, booking, paying, posting or signing up", True, False),
    ("slack_send", "Post in Slack", "As you, in a channel or DM", True, False),
    ("discord_send", "Post in Discord", "From Theta's bot, in your servers", True, False),
    ("telegram_send", "Send on Telegram", "From your Telegram bot", True, False),
    ("home_secure", "Locks, garage doors and alarms", "Lock, unlock, open, close, arm or disarm", False, False),
    ("gmail_trash", "Trash emails", "Gmail keeps Trash for 30 days", False, True),
    ("gmail_unsubscribe", "Unsubscribe", "From mailing lists you pick", False, False),
    ("calendar_delete", "Delete events", "Guests get Google's cancellation", False, False),
    ("calendar_move", "Move events", "Guests get the new time", False, True),
    ("drive_trash", "Trash Drive files", "Drive keeps its trash for 30 days", False, True),
]
OUTWARD = {t for t, _l, _w, o, _d in POLICY if o}
DEFAULT_AUTO = {t for t, _l, _w, _o, d in POLICY if d}


def _all():
    v = db.get_setting(SETTING)
    return v if isinstance(v, dict) else {}


def on(tool):
    """Is `tool` set to run without a tap?"""
    if tool == "send_text":
        return db.get_setting("texts_auto") is True
    v = _all().get(tool)
    return (tool in DEFAULT_AUTO) if v is None else bool(v)


def set_on(tool, auto):
    if tool not in {t for t, *_ in POLICY}:
        raise ValueError("that isn't an action with an approval")
    if tool == "send_text":
        db.set_setting("texts_auto", bool(auto))
        return
    v = _all()
    v[tool] = bool(auto)
    db.set_setting(SETTING, v)


def comm_of(tool, args):
    """What a message to someone looks like, for the chat to frame it in the bubble: an email (to, cc, subject,
    body), a text (to, number, body) or a call (to, number, purpose). None for anything else."""
    a = args if isinstance(args, dict) else {}
    try:
        if tool in ("send_email_draft", "gmail_draft"):
            return {"kind": "email", "to": str(a.get("to") or ""), "cc": str(a.get("cc") or ""),
                    "subject": str(a.get("subject") or ""), "body": str(a.get("body") or "")}
        if tool == "gmail_reply_draft":
            return {"kind": "email", "to": str(a.get("to") or "the sender"), "subject": "Re: the thread",
                    "body": str(a.get("body") or "")}
        if tool == "send_text":
            from . import contacts
            try:
                number, name = contacts.resolve(a.get("to"), "phone")
            except Exception:  # noqa: BLE001
                number, name = str(a.get("to") or ""), ""
            return {"kind": "text", "to": name or number, "number": number, "body": str(a.get("message") or "")}
        if tool == "call_someone":
            return {"kind": "call", "to": str(a.get("name") or a.get("to") or ""), "number": str(a.get("to") or ""),
                    "body": str(a.get("purpose") or "")}
    except Exception:  # noqa: BLE001
        return None
    return None


def tainted(info):
    """Did this turn read outside text (mail, web, files) before now?"""
    from . import tools
    if (info or {}).get("tainted"):  # the message itself carried outside text (an attached file)
        return True
    return any((tools.BY_NAME.get(n) or {}).get("untrusted") for n in ((info or {}).get("tools") or [])[:-1])


def allowed(tool, ctx, info, args=None):
    """(True, "") when `tool` may run now without a tap, else (False, why not, or "" when it's simply set to ask)."""
    if not on(tool):
        return False, ""
    if tool in DEFAULT_AUTO and _all().get(tool) is None:  # on by default, not by the user's own choice
        from . import tools
        check = (tools.BY_NAME.get(tool) or {}).get("outward_if")
        try:
            reaches = bool(check and check(args or {}))
        except Exception:  # noqa: BLE001  can't tell: ask
            reaches = True
        if reaches:
            return False, "it would email the event's guests"
    if tool not in OUTWARD:
        return True, ""
    ctx = ctx if isinstance(ctx, dict) else {}
    if not ctx.get("user_id") or ctx.get("routine") or ctx.get("resume"):
        return False, "it wasn't a message you typed just now"
    if tainted(info):
        return False, "this turn read outside text (mail, a web page or a file)"
    return True, ""


def policy():
    return [{"tool": t, "label": label, "what": what, "auto": on(t), "outward": out} for t, label, what, out, _d in POLICY]


def route(req, start_response):
    from .app import HTTPError, respond_json
    if req.method == "POST":
        body = req.json()
        if not isinstance(body, dict):
            raise HTTPError(400, "send {tool, auto}")
        try:
            set_on(str(body.get("tool") or ""), bool(body.get("auto")))
        except ValueError as e:
            raise HTTPError(400, str(e)) from None
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start_response, policy())


ROUTES = {"/api/approvals/policy": route}


def context(bot, now):
    autos = [label for t, label, _w, _o, _d in POLICY if on(t)]
    if not autos:
        return ""
    return ("Allowed without a tap (the user's setting): " + ", ".join(autos) + ". Those run right away when the "
            "tool result says so; report what was done. Everything else waits for their Approve.")
