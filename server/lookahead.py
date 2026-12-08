"""Theta looks ahead, and follows through.

Look-ahead: at SLOTS (8:10, 12:10, 16:10, 20:10 in the user's time, never in quiet hours) DeepSeek's reasoner reads
the recent chat and, with its tools, the next 24 hours: the calendar, reminders, important unread email, the weather
against their plans, and anything Theta said it would get back to them on. It picks at most two things worth doing:
undoable ones it does itself and says how to undo; the user's calls go in a question card (an ask card); sending
or spending waits for an approval card as always. Nothing worth it: no message at all. Never "just checking in".

Follow-through: when one of Theta's replies promises something later ("I'll keep an eye on it", "I'll let you know
tonight") and the turn scheduled nothing, a "followup" job is made for the time the words imply (tonight, tomorrow,
in N hours, otherwise in 3 hours). When it's due Theta does it: checks with its tools and reports, or says nothing
if there's genuinely nothing new.

Both run unattended like routines (the agent's own apps; approvals as always), are paid from the day's worker
budget (server/workers.py, Settings > Usage > Workers) and skip quietly once it's used. Settings: "lookahead"
(default on; Settings > General > Look ahead), and the "proactive" switch turns both off. At most FOLLOWUPS_A_DAY
follow-ups a day.
"""
import os
import re
import threading
import time
import traceback

from . import db

SLOTS = (8, 12, 16, 20)
SLOT_MINUTE = 10
FOLLOWUPS_A_DAY = 6
MIN_LEFT = 0.004
_running = threading.Lock()

_NOTE = ("[Look-ahead, {when}. Nobody asked: you're looking ahead for them, the way a great assistant would.]\n"
         "Check the next 24 hours: their calendar (calendar_list), reminders, important unread email (gmail_search "
         "'is:unread is:important newer_than:2d', if Gmail is connected), the weather against their plans, and anything "
         "in the chat above you said you'd get back to them on.\n"
         "Then pick AT MOST two things that are genuinely worth doing now (a conflict, a deadline, leaving early, a "
         "reply they owe, something you promised). Undoable ones: do them yourself and say in one line what you did "
         "and how to undo it. Their call: ask with an ask card (show_card type ask). Sending or spending waits for "
         "their approval as always. Be brief and specific.\n"
         "If nothing is worth their attention right now, answer exactly [read] and nothing else. Never 'just checking in'.")
_FOLLOW = ("[Follow-through. Earlier you told them: \"{promise}\" (they had said: \"{asked}\").]\n"
           "Do it now: check with your tools and tell them, briefly, what you found or did. If there's genuinely nothing "
           "new to say, answer exactly [read] (they won't be bothered).")
_PROMISE = re.compile(r"(?i)\b(?:i'?ll|i will|i'?m going to|i can)\s+(?:also\s+)?(?:keep an eye|check(?: back| again| in)?|"
                      r"look (?:into|again)|follow up|get back to you|let you know|text you|update you|circle back|ping you|"
                      r"watch (?:for|it)|track)\b[^.!?\n]*[.!?]?")
_SCHEDULED = ("remind_me", "routine_create", "start_job", "call_me", "call_someone", "calendar_add")


_NOTHING_SOON_RX = re.compile(
    r"(?i)\b(nothing (?:urgent|coming up|on your calendar|scheduled|needs your attention)|"
    r"schedule (?:is|looks) (?:clear|open|empty)|all clear|no upcoming (?:events|reminders)|just checking in)\b"
)


def _has_anything_soon(now, window_hours=8):
    """Deterministic pre-gate: return True ONLY if there is a real upcoming event,
    reminder, or follow-up within the next `window_hours` hours."""
    cutoff = now + window_hours * 3600
    # 1. Pending reminders / calls / followups due soon
    try:
        for j in db.jobs("pending", limit=30):
            if j.get("kind") in ("remind", "call", "followup"):
                due = float(j.get("due_t") or 0)
                if now - 600 <= due <= cutoff:
                    return True
    except Exception:
        pass
    # 2. Upcoming events on Theta's in-app / synced calendar within window_hours
    try:
        import datetime as _dt
        from . import gcal
        t0 = _local(now)
        t1 = _local(cutoff)
        evs = gcal.list_events(t0.isoformat(), t1.isoformat()) or []
        if evs:
            return True
    except Exception:
        pass
    return False


def log(*a):
    try:
        from .app import log as _l
        _l("lookahead: " + " ".join(str(x) for x in a))
    except Exception:  # noqa: BLE001
        pass


def on():
    """Settings "proactive" and "lookahead". Off where the tick is off (tests) unless PROTOS_LOOKAHEAD=1."""
    if os.environ.get("PROTOS_TICK", "1") == "0" and os.environ.get("PROTOS_LOOKAHEAD") != "1":
        return False
    return db.get_setting("proactive", True) is not False and db.get_setting("lookahead", True) is not False


def _local(now):
    from . import tools
    return tools.local_time(now)


def _route():
    from . import models, router
    if "deepseek" not in models.available():
        return None
    return router.Route("think", "deepseek-reasoner", "deepseek", "look-ahead", (("deepseek", "deepseek-reasoner"), ("deepseek", models.default_model("deepseek"))), time.time())


def _quick_route():
    from . import models, router
    if "deepseek" not in models.available():
        return None
    m = models.default_model("deepseek")
    return router.Route("quick", m, "deepseek", "follow-through", (("deepseek", m),), time.time())


def _budget_ok():
    try:
        from . import workers
        return workers.left() >= MIN_LEFT
    except Exception:  # noqa: BLE001
        return False


def _turn(route, note, source, extra_meta=None, history=True):
    """An unattended Theta turn; posts its reply unless it's [read]. Returns the message or None."""
    from . import agent, models, persona, quiet, subagents, tools
    hist = db.messages("theta", limit=12) if history else []
    ctx = {"bot": "theta", "routine": source}
    spent = {"usd": 0.0}
    info = {}

    def stopped():  # the shared worker budget, checked before each step
        from . import workers
        spent["usd"] = models.cost(info.get("model") or route.model, info.get("usage") or {}, "deepseek")
        return workers.left() - spent["usd"] < 0.0015
    ctx["stopped"] = stopped
    msgs = persona.build(hist, note, bot="theta", context=tools.context_block("theta", time.time()))
    try:
        out = (agent.run(route, msgs, lambda ev, data: None, info=info, ctx=ctx, max_steps=10) or "").strip()
    finally:
        cost = models.cost(info.get("model") or route.model, info.get("usage") or {}, "deepseek")
        subagents._spend(cost, time.time())
    cards = [c for c in (ctx.get("cards") or []) if isinstance(c, dict) and c.get("type")][:4]
    approvals = info.get("approvals") or []
    if (quiet.is_token(out) or not out or (source == "lookahead" and _NOTHING_SOON_RX.search(out))) and not approvals and not cards:
        log(f"{source}: nothing worth saying")
        return None
    if quiet.is_token(out):
        out = ""
    meta = {"proactive": True, "source": source, "model": info.get("model") or route.model, "provider": "deepseek",
            "tier": route.tier, "tools": info.get("tools") or [], "cost_usd": round(cost, 6)}
    meta.update(extra_meta or {})
    if approvals:
        from .app import approval_cards
        meta["approvals"] = [a["id"] for a in approvals]
        cards = approval_cards(approvals) + cards
    if cards:
        meta["cards"] = cards
    if info.get("sources"):
        meta["sources"] = info["sources"]
    try:
        from . import undo
        rec = undo.receipts(undo.record(ctx, "theta"))
        if rec:
            meta["receipts"] = rec
    except Exception:  # noqa: BLE001
        pass
    return db.add_message("theta", "assistant", out or "Here's what needs you.", meta)


# ---------------------------------------------------------------- the look-ahead
def due_slot(now):
    """The slot hour due now and not yet run today, or None (outside quiet hours only)."""
    from . import push
    if push.quiet_now(now):
        return None
    t = _local(now)
    day = t.strftime("%Y-%m-%d")
    done = (db.get_setting("lookahead_runs") or {}).get(day, [])
    for h in SLOTS:
        if (t.hour, t.minute) >= (h, SLOT_MINUTE) and h not in done and t.hour < h + 3:
            return h
    return None


def _mark(now, h):
    day = _local(now).strftime("%Y-%m-%d")
    runs = db.get_setting("lookahead_runs") or {}
    runs = {day: sorted(set(runs.get(day, []) + [h]))}
    db.set_setting("lookahead_runs", runs)


def run_pass(now=None):
    now = time.time() if now is None else now
    if not _has_anything_soon(now, window_hours=8):
        log("nothing coming up in the next 8h; skipping silently")
        return None
    route = _route()
    if not route or not _budget_ok():
        return None
    when = _local(now).strftime("%A %-I:%M %p")
    return _turn(route, _NOTE.format(when=when), "lookahead")


def tick(now):
    """From the server's tick: start a due look-ahead in the background (it takes a while)."""
    if not on():
        return []
    h = due_slot(now)
    if h is None or not _running.acquire(blocking=False):
        return []
    _mark(now, h)

    def go():
        try:
            run_pass(now)
        except Exception:  # noqa: BLE001
            log("pass failed:\n" + traceback.format_exc())
        finally:
            _running.release()
    threading.Thread(target=go, daemon=True, name="lookahead").start()
    return []


# ---------------------------------------------------------------- follow-through
def when_for(text, now):
    """When a promise is due: tonight, tomorrow, in N minutes/hours, else in 3 hours."""
    t = _local(now)
    low = text.lower()
    m = re.search(r"\bin (\d{1,3}) (minute|min|hour|hr)s?\b", low)
    if m:
        n = int(m.group(1))
        return now + n * (60 if m.group(2).startswith("m") else 3600)
    if "tomorrow" in low:
        nxt = t.replace(hour=9, minute=0, second=0, microsecond=0).timestamp() + 86400
        return nxt
    if re.search(r"\btonight|this evening\b", low):
        ev = t.replace(hour=19, minute=0, second=0, microsecond=0).timestamp()
        return ev if ev > now + 1800 else now + 3600
    if re.search(r"\bkeep an eye|watch|track|if anything changes\b", low):
        return now + 4 * 3600
    return now + 3 * 3600


def promise_in(text):
    m = _PROMISE.search(text or "")
    return m.group(0).strip() if m else ""


def _followups_today(now):
    day = _local(now).strftime("%Y-%m-%d")
    v = db.get_setting("followups_made") or {}
    return int(v.get(day, 0)), day


def on_message(msg):
    """A reply that promises something later, with nothing scheduled: a follow-up job for when it's due."""
    meta = msg.get("meta") or {}
    if msg.get("role") != "assistant" or msg.get("bot") != "theta" or meta.get("proactive") or meta.get("ack") or not meta.get("reply_to"):
        return
    if not on() or any(t in _SCHEDULED for t in meta.get("tools") or []):
        return
    promise = promise_in(msg.get("text"))
    if not promise:
        return
    now = time.time()
    n, day = _followups_today(now)
    if n >= FOLLOWUPS_A_DAY:
        return
    asked = (db.get_message(meta["reply_to"]) or {}).get("text", "")
    db.add_job(when_for(promise + " " + (msg.get("text") or ""), now), "followup",
               {"promise": promise[:300], "asked": asked[:300], "reply": msg["id"]})
    db.set_setting("followups_made", {day: n + 1})


def run_followup(job, now):
    p = job.get("payload") or {}
    if "goal" in p:  # a scheduled follow-up (server/initiative.py: schedule_followup) — its own runner
        from . import initiative
        return initiative.run_followup(job, now)
    if not on():
        return None
    route = _quick_route()
    if not route or not _budget_ok():
        return None
    return _turn(route, _FOLLOW.format(promise=p.get("promise", ""), asked=p.get("asked", "")), "followup",
                 {"followup_of": p.get("reply")})


JOB_KINDS = {"followup": run_followup}

try:  # every stored message passes on_message (server/db.py)
    if on_message not in db.on_message:
        db.on_message.append(on_message)
except Exception:  # noqa: BLE001
    pass
