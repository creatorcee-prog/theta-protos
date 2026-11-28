"""The suggested next message (like Claude Code's): after Theta's reply, the box shows, greyed, what the user would
most likely say next, and the send button (or Enter) sends it as is. Typing replaces it.

    GET /api/suggest?id=<reply id>   -> {"id", "text": "..." | ""}

The suggestion is the reply's first choice chip when it has them (no model call); otherwise one small call on the
quick tier (DeepSeek), asked for the user's likely next message in their own voice, or nothing when no next message
is natural (a goodbye, a silent read). It's worked out once, when the app asks, and kept in the reply's
meta.suggest. Nothing is ever sent without the user's tap.
"""
import re

from . import db

MAX_CHARS = 80
_SYSTEM = ("You suggest the user's next message in a chat with their assistant, Theta. Write the single most likely "
           "thing they'd send next, in their own voice and style (match their casing and length), under 12 words: a "
           "natural follow-up, a yes to an offer, or the obvious next ask. Never something Theta would say, never a "
           "question back to themselves, no quotes. If nothing natural follows (a goodbye, a thanks, a finished "
           "topic), answer exactly NONE.")


def log(*a):
    try:
        from .app import log as _l
        _l("suggest: " + " ".join(str(x) for x in a))
    except Exception:  # noqa: BLE001
        pass


def _clean(text):
    t = re.sub(r"\s+", " ", str(text or "")).strip().strip('"“”').strip()
    if not t or t.upper().startswith("NONE") or len(t) > MAX_CHARS:
        return ""
    return t


def compute(reply, history):
    """The suggestion for this reply ("" for none)."""
    meta = reply.get("meta") or {}
    if reply.get("role") != "assistant" or meta.get("ack"):
        return ""
    acts = meta.get("actions") or []
    if acts and isinstance(acts[0], dict):  # the reply already offers choices: the first is the likeliest
        return _clean(acts[0].get("label") or acts[0].get("value"))
    if meta.get("silent"):
        return ""
    from . import models, router
    cands = router.candidates("quick")
    if not cands:
        return ""
    lines = []
    for m in list(history or [])[-8:]:
        t = (m.get("text") or "").strip()
        if t and not (m.get("meta") or {}).get("ack"):
            lines.append(("User" if m["role"] == "user" else "Theta") + ": " + t[:500])
    if not lines:
        return ""
    provider, model = cands[0]
    try:
        res = models.call(provider, model, [{"role": "system", "content": _SYSTEM},
                                            {"role": "user", "content": "The chat so far:\n" + "\n".join(lines) +
                                             "\n\nThe user's most likely next message:"}], None, 40, timeout=12)
    except models.ModelError as e:
        log(f"no suggestion: {e}")
        return ""
    return _clean(res.get("text"))


def _route(req, start):
    from .app import HTTPError, respond_json
    try:
        mid = int(req.query.get("id") or 0)
    except ValueError:
        raise HTTPError(400, "id must be a message id")
    reply = db.get_message(mid)
    if not reply:
        raise HTTPError(404, "no such message")
    meta = reply.get("meta") or {}
    if "suggest" in meta:
        return respond_json(start, {"id": mid, "text": meta["suggest"]})
    newest = db.messages(reply["bot"], limit=1)
    if newest and newest[-1]["id"] != mid:  # the chat moved on: a suggestion for an older reply is no use
        return respond_json(start, {"id": mid, "text": ""})
    history = [m for m in db.messages(reply["bot"], limit=9) if m["id"] <= mid]
    text = compute(reply, history)
    db.update_message(mid, meta={"suggest": text})
    return respond_json(start, {"id": mid, "text": text})


ROUTES = {"/api/suggest": _route}
