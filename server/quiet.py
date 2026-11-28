"""Read, react, act, or reply: not every message needs words back, as in any texting app.

- A bare acknowledgement ("ok", "sounds good", "got it", "👍") when Theta offered nothing: no reply at all. Their
  message shows "Read 9:41 AM" and that's the answer. A thank-you gets a ❤️ on their message as well, and no words.
- The same words when Theta's last message offered something (a question, choice chips) or something is waiting for
  their OK: that's a yes. The turn goes to the model with a note to do it now, and to answer `[read]` when the result
  needs no words (a card shows it, or it's simply done). It is never an approval: approvals run only from the card's
  own buttons (app.decide_approval).
- Any turn may end with exactly `[read]` (persona.STYLE says when): the reply is stored silent (meta.silent, no text),
  so the app shows no bubble, only the Read receipt, a reaction and the line saying what was done. The token is held
  back from the stream, so it never flashes on screen. In history the model sees a silent reply as `[read]`.
"""
import re
import time

from . import db

TOKEN = "[read]"
_ACK = re.compile(r"^\s*(?:ok(?:ay)?|k+|kk|sounds (?:good|great|perfect)|got it|gotcha|cool|nice|great|perfect|alright|"
                  r"all right|sure|yep|yup|yes|yeah|ya|will do|noted|works for me|that works|fine|bet|word|"
                  r"👍|👌|🙏|✅|👍🏻|👍🏼|👍🏽|👍🏾|👍🏿)(?:[\s,.!]+(?:thanks?|thank you|thx|ty))?[\s.!]*$", re.I)
_THANKS = re.compile(r"^\s*(?:thanks?(?: (?:you|so much|a lot|again))?|thank you(?: so much)?|thx|ty|tysm|"
                     r"appreciate (?:it|you)|you'?re the best|love (?:it|you|that)|❤️|🫶|🙏)[\s.!❤️]*$", re.I)
NOTE = ("\n\n[They agreed to what you offered. Do it now with your tools. If the result needs no words (a card shows "
        "it, or it's simply done), answer with exactly [read] and nothing else; otherwise one short line.]")


def kind(text):
    """'thanks', 'ack', or None."""
    t = str(text or "").strip()
    if not t or len(t) > 40:
        return None
    if _THANKS.match(t):
        return "thanks"
    if _ACK.match(t):
        return "ack"
    return None


def offered(bot, history):
    """Did Theta's last real message offer something (a question or choices), or is an approval waiting?"""
    for m in reversed(list(history or [])):
        meta = m.get("meta") or {}
        if m.get("role") == "user":
            break
        if meta.get("ack") or meta.get("silent"):
            continue
        if m.get("role") == "assistant":
            if meta.get("actions") or meta.get("approvals") or re.search(r"\?\s*$", m.get("text") or ""):
                return True
            break
    try:
        return any((a.get("action") or {}).get("bot", "theta") == bot for a in db.approvals("pending", 20))
    except Exception:  # noqa: BLE001
        return False


def is_token(text):
    return str(text or "").strip().lower() in (TOKEN, "[read].", "(read)")


class Hold:
    """Holds streamed text while it could still be the [read] token; release() lets the rest through."""
    def __init__(self, emit):
        self.emit, self.buf, self.open = emit, "", True

    def delta(self, text):
        if not self.open:
            self.emit("delta", {"text": text})
            return
        self.buf += text or ""
        if TOKEN.startswith(self.buf.strip().lower()):
            return
        self.open = False
        self.emit("delta", {"text": self.buf})

    def release(self):
        """End of stream: let a held part through unless it's the token. True when it was the token."""
        if self.open and self.buf.strip() and not is_token(self.buf):
            self.emit("delta", {"text": self.buf})
            self.open = False
            return False
        return self.open and is_token(self.buf)


def handle(bot, text, user, history, emit):
    """A bare acknowledgement with nothing offered: answered with Read (and ❤️ for thanks), no model call.
    Returns the silent reply, "act" when it's a yes to an offer (the caller adds NOTE), or None (a normal turn)."""
    k = kind(text)
    if not k:
        return None
    if offered(bot, history):
        return "act" if k == "ack" else None   # a thank-you after a question is still just thanks: a normal turn
    meta = {"silent": True, "read": True, "reply_to": user["id"], "tier": "action", "why": "read"}
    if k == "thanks":
        try:
            from . import reactions
            r = reactions.set(user["id"], "theta", "❤️")
            if r:
                meta["reacted"] = "❤️"
                fresh = db.get_message(user["id"])
                if fresh:
                    emit("user", fresh)
        except Exception:  # noqa: BLE001
            pass
    emit("route", {"model": "none", "provider": "theta", "tier": "action", "why": "read, no reply needed"})
    reply = db.add_message(bot, "assistant", "", meta)
    emit("done", reply)
    return reply
