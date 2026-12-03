"""Focus (owner, Dec 2; from theta-app's help for an ADD brain):

- /focus [minutes] <task>: Theta sits with you while you work (a body double), checks in every few minutes until the
  time's up, then asks how it went. /focus stop ends it. The week's sessions are kept 30 days ("focus_log").
- /break <task>: a stuck task as 3 tiny steps, the first under 2 minutes.
- /dump <everything on your mind>: sorted into reminders (set with remind_me, when you gave a time), to-dos (into
  Todoist when it's connected, otherwise listed in the chat), things to remember (Theta's memory) and ideas.
- Sleep: once a night, between SLEEP_HOUR and 3 hours later (your time zone) and only after 2 quiet hours, Theta
  tidies its memory (server/memtidy.py: new facts from the day, duplicates merged, plainly stale lines archived), then
  "dreams": it reads what it remembers about you, the last 3 days of chat and the coming week's calendar, comes up
  with ideas, scores them, and keeps the best one or two (setting "dreams"), saying so in the chat. Ideas it already
  had aren't repeated. This copies the shape of sleep research (consolidate, then generate and keep what helps),
  not the method: nothing retrains the model.

It posts one message about the night. POST /api/sleep/now runs a night on demand; GET /api/sleep/now shows the last.
Leave nudges (a heads-up before a timed calendar event) are in server/gcal.py already.
The quick-tier model writes (server/memory.py summarizer()); with none configured, /break, /dump and dreams say so.
"""
import json
import re
import threading
import time

from . import db

SLEEP_HOUR, SLEEP_IDLE_H, DREAM_KEEP, DREAM_MIN = 3, 2, 2, 6
FOCUS_DEFAULT, FOCUS_EVERY = 25, 10
_lock = threading.Lock()


def _say(text, bot="theta", push=True):
    msg = db.add_message(bot, "assistant", text, {"proactive": True, "source": "focus"})
    if push:
        try:
            from . import push as p
            p.notify("Theta", text[:240], f"/?m={msg['id']}")
        except Exception:  # noqa: BLE001
            pass
    return msg


def _model(prompt, max_tokens=700):
    from . import memory
    fn = memory.summarizer(max_tokens)
    if not fn:
        raise RuntimeError("No model is set up for this yet.")
    return fn(prompt)


def _json(text):
    m = re.search(r"(\[.*\]|\{.*\})", text or "", re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except ValueError:
        return None


def _local(now=None):
    from . import persona
    return persona.local_now(now)


# ---------------------------------------------------------------- /focus
def state():
    v = db.get_setting("focus")
    return v if isinstance(v, dict) else {}


def start(arg, now=None):
    now = now or time.time()
    arg = " ".join((arg or "").split())
    if arg.lower() in ("stop", "done", "end", "off", "cancel"):
        return stop(now)
    m = re.match(r"^(?:for\s+)?(\d{1,3})\s*(?:m|min|mins|minutes?)?\b\s*(?:on\s+|of\s+)?(.*)$", arg, re.I)
    minutes, task = (int(m.group(1)), m.group(2).strip()) if m else (FOCUS_DEFAULT, arg)
    minutes, task = max(5, min(minutes, 120)), task[:120] or "your task"
    every = FOCUS_EVERY if minutes > 15 else max(2, minutes // 2)
    with _lock:
        db.set_setting("focus", {"task": task, "start": now, "until": now + minutes * 60, "every": every, "next": now + every * 60, "minutes": minutes})
    return (f"Okay, {minutes} minutes on {task}. I'm right here with you, and I'll check in every {every} minutes. "
            "Start with the smallest piece.")


def stop(now=None, finished=False):
    now = now or time.time()
    with _lock:
        f = state()
        if not f:
            return "There's no focus session going. Start one with /focus 25 and what you're working on."
        db.set_setting("focus", {})
        done = round((min(now, f["until"]) - f["start"]) / 60)
        log = [x for x in (db.get_setting("focus_log") or []) if x.get("at", 0) > now - 30 * 86400]
        db.set_setting("focus_log", log + [{"task": f["task"], "minutes": done, "at": now}])
    if finished:
        return f"Time's up on {f['task']}: {done} minutes done. Nice. Take a 5 minute break. How did it go?"
    return f"Stopped: {done} minutes on {f['task']}. That still counts."


def _focus_tick(now):
    f = state()
    if not f:
        return None
    if now >= f["until"]:
        return _say(stop(now, finished=True))
    if now >= f["next"]:
        left = max(1, round((f["until"] - now) / 60))
        with _lock:
            cur = state()
            if cur.get("start") != f["start"]:
                return None
            cur["next"] = now + cur["every"] * 60
            db.set_setting("focus", cur)
        return _say(f"Still on {f['task']}? {left} minute{'s' if left != 1 else ''} to go. You've got this.")
    return None


def week(now=None):
    """The last 7 days of focus sessions, in a line (for the context and the weekly review)."""
    now = now or time.time()
    log = [x for x in (db.get_setting("focus_log") or []) if x.get("at", 0) >= now - 7 * 86400]
    if not log:
        return ""
    return (f"Focus sessions this week: {len(log)}, {sum(x['minutes'] for x in log)} minutes "
            f"({', '.join(sorted({x['task'] for x in log}))[:200]}).")


# ---------------------------------------------------------------- /break
def break_steps(task):
    task = " ".join((task or "").split())[:300]
    if not task:
        return "Break down what? Try /break do my taxes"
    try:
        got = _json(_model("The user has ADD and is stuck starting this: " + task + "\nBreak it into exactly 3 tiny steps. "
                           "Step 1 must take under 2 minutes and need no decisions (like: open the folder, put the form on "
                           'the table). Each step under 12 words. Reply with JSON only: ["step 1", "step 2", "step 3"]', 300))
    except Exception as e:  # noqa: BLE001
        return f"I couldn't break that down just now ({e})."
    steps = [" ".join(str(s).split())[:120] for s in got if str(s).strip()][:3] if isinstance(got, list) else []
    if not steps:
        return "I couldn't break that down just now. Try again in a minute?"
    return (f"Let's start on {task}:\n" + "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
            + f"\nJust do step 1 now. Want company? /focus 25 {task}")


# ---------------------------------------------------------------- /dump
def dump(text, now=None):
    text = " ".join((text or "").split())[:3000]
    if not text:
        return "Dump what? Type everything on your mind after /dump"
    loc = _local(now)
    try:
        got = _json(_model(
            f"It's {loc:%A %B %d %Y, %I:%M %p} (UTC offset {loc:%z}). Sort the user's brain dump into JSON only:\n"
            '{"reminders": [{"text": "call the dentist", "at": "ISO 8601 time with offset"}], "todo": ["things to do with no time given"], '
            '"remember": ["lasting facts about the user"], "ideas": ["ideas and anything else"]}\n'
            "Only what they said; a reminder needs a time they gave (otherwise it's a todo); never secrets.\n\nThe dump:\n" + text))
    except Exception as e:  # noqa: BLE001
        return f"I couldn't sort that just now ({e})."
    if not isinstance(got, dict):
        return "I couldn't sort that just now. Try again in a minute?"
    from . import memory, tools
    pick = lambda k: [x for x in (got.get(k) or [])][:10]
    out, todo = [], [" ".join(str(x).split())[:200] for x in pick("todo") if str(x).strip()]
    ctx = {"bot": "theta"}
    for r in pick("reminders"):
        if not isinstance(r, dict) or not r.get("text") or not r.get("at"):
            todo.append(str(r.get("text") if isinstance(r, dict) else r)[:200])
            continue
        ok, res = tools.execute("remind_me", {"text": str(r["text"])[:200], "at": str(r["at"])}, ctx)
        (out.append(f"Reminder: {r['text']} ({r['at'][:16].replace('T', ' ')})") if ok else todo.append(str(r["text"])[:200]))
    if todo:
        sent = []
        for t in todo:
            ok, _ = tools.execute("todoist_add", {"content": t}, ctx)
            if ok:
                sent.append(t)
        rest = [t for t in todo if t not in sent]
        if sent:
            out.append("To do, in Todoist:\n" + "\n".join(f"- {t}" for t in sent))
        if rest:
            out.append("To do:\n" + "\n".join(f"- {t}" for t in rest))
    for line in [" ".join(str(x).split())[:150] for x in pick("remember")][:3]:
        r = memory.edit("add", line)
        if r.get("ok"):
            out.append(f"Remembered: {line}")
    ideas = [" ".join(str(x).split())[:200] for x in pick("ideas") if str(x).strip()]
    if ideas:
        out.append("Ideas:\n" + "\n".join(f"- {t}" for t in ideas))
    return ("Got it all. Here's where it went:\n" + "\n".join(out)) if out else "I didn't find anything to sort in that."


# ---------------------------------------------------------------- sleep and dreams
def _last_user_at():
    for m in reversed(db.messages("theta", limit=40)):
        if m.get("role") == "user":
            return float(m.get("t") or m.get("ts") or m.get("created") or 0)
    return 0.0


def _dream_context(now):
    from . import memory
    parts = []
    mem = memory.block()
    if mem:
        parts.append("What you remember about the user:\n" + mem[:3000])
    talk = [m for m in db.messages("theta", limit=80) if float(m.get("t") or m.get("ts") or 0) >= now - 3 * 86400 and m.get("text")]
    if talk:
        parts.append("The last 3 days of chat:\n" + "\n".join(f"{m['role']}: {str(m['text'])[:300]}" for m in talk[-50:]))
    try:
        from . import gcal
        d0 = _local(now).date()
        import datetime
        ev = gcal.events_between(d0, d0 + datetime.timedelta(days=6))
        if ev:
            parts.append("The next 7 days:\n" + "\n".join(f"- {e.get('start', '')[:16]} {e.get('title') or e.get('summary') or ''}" for e in ev[:25]))
    except Exception:  # noqa: BLE001  no calendar: dream without it
        pass
    if not parts:
        return ""
    had = (db.get_setting("dreams") or [])[-12:]
    if had:
        parts.append("Ideas you already had (don't repeat them):\n" + "\n".join(f"- {d['idea']}" for d in had))
    return "\n\n".join(parts)


def dream(now=None, say=True):
    """Ideas from what Theta knows; keeps the best (score >= DREAM_MIN, at most DREAM_KEEP) and, with say, posts them.
    Returns the ideas kept (with say=False: [(idea, where it came from)])."""
    now = now or time.time()
    ctx = _dream_context(now)
    if not ctx:
        return []
    got = _json(_model(
        "It's night and the user is asleep. You're Theta, their assistant, and this is your dreaming time: mix what you "
        "know about them from different days into new ideas that would help them. Good ideas: a connection between two "
        "things they said on different days; one small step toward something they want; something to get ready for a "
        "coming event; a fix for something that keeps slipping. Each idea is 1 or 2 short, concrete sentences they could "
        "act on today. Use only the facts below; never invent events, people or numbers. Come up with 5, then score each "
        "1-10 for how useful and new it would be (be strict: most ideas are a 4 or 5).\n"
        'Reply with JSON only: [{"idea": "...", "from": "the facts it comes from, briefly", "score": 7}]\n\n' + ctx))
    ideas = []
    for d in got if isinstance(got, list) else []:
        try:
            idea, score = " ".join(str(d["idea"]).split())[:300], float(d.get("score", 0))
        except (KeyError, TypeError, ValueError, AttributeError):
            continue
        if idea and score >= DREAM_MIN:
            ideas.append((score, idea, " ".join(str(d.get("from") or "").split())[:200]))
    ideas.sort(key=lambda x: -x[0])
    kept = ideas[:DREAM_KEEP]
    if not kept:
        return []
    db.set_setting("dreams", ((db.get_setting("dreams") or []) + [{"idea": i, "from": f, "score": s, "at": now} for s, i, f in kept])[-60:])
    if not say:
        return [(i, f) for _s, i, f in kept]
    _say("Ideas from last night:\n" + "\n".join(f"- {i}" + (f" _(from: {f})_" if f else "") for _s, i, f in kept), push=False)
    return [i for _s, i, _f in kept]


def sleep_due(now):
    loc = _local(now)
    if not SLEEP_HOUR <= loc.hour < SLEEP_HOUR + 3 or db.get_setting("sleep_day") == loc.date().isoformat():
        return False
    return now - _last_user_at() >= SLEEP_IDLE_H * 3600


def night(now=None):
    """Theta's night: tidy its memory (server/memtidy.py), then dream, and post one message saying what it did.
    Returns {"memory": {...}, "ideas": [...], "said": bool}."""
    from . import memtidy
    now = now or time.time()
    t = memtidy.tidy(now)
    ideas = dream(now, say=False)
    lines = memtidy.report(t)
    if ideas:
        lines.append("Ideas from last night:\n" + "\n".join(f"- {i}" + (f" _(from: {f})_" if f else "") for i, f in ideas))
    if lines:
        _say("While you slept:\n" + "\n".join(lines), push=False)
    return {"memory": t, "ideas": [i for i, _f in ideas], "said": bool(lines)}


def sleep(now):
    if not sleep_due(now):
        return None
    db.set_setting("sleep_day", _local(now).date().isoformat())   # claimed first: a slow model can't run the night twice
    try:
        got = night(now)
    except Exception as e:  # noqa: BLE001  no model, or it failed: try again tomorrow night
        db.set_setting("sleep_last", {"day": _local(now).date().isoformat(), "error": str(e)[:160]})
        return None
    db.set_setting("sleep_last", {"day": _local(now).date().isoformat(), "dreams": got["ideas"], "memory": got["memory"], "at": now})
    return got["ideas"]


def _route(req, start):
    """POST /api/sleep/now: Theta's night now (the owner's "Dream now"), or {"restore": words} puts an archived memory back;
    GET: the last night and the archive."""
    from .app import HTTPError, respond_json
    if req.method == "POST":
        body = req.json() or {}
        if body.get("restore"):   # put an archived memory back
            from . import memtidy
            return respond_json(start, {"restored": memtidy.restore(str(body["restore"]))})
        try:
            got = night()
        except Exception as e:  # noqa: BLE001
            raise HTTPError(502, f"Theta couldn't sleep: {str(e)[:120]}")
        db.set_setting("sleep_last", {"day": _local().date().isoformat(), "dreams": got["ideas"], "memory": got["memory"], "at": time.time(), "manual": True})
        return respond_json(start, got)
    if req.method == "GET":
        return respond_json(start, {"last": db.get_setting("sleep_last"), "archive": (db.get_setting("memory_archive") or [])[-20:]})
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/sleep/now": _route}


# ---------------------------------------------------------------- ext hooks
_CMD = re.compile(r"^/(focus|break|dump)\b\s*(.*)$", re.I | re.S)


def intercept(bot, text, user_msg):
    """/focus, /break and /dump, typed in any chat: answered here, before the model."""
    m = _CMD.match((text or "").strip())
    if not m:
        return None
    cmd, arg = m.group(1).lower(), m.group(2)
    reply = start(arg) if cmd == "focus" else break_steps(arg) if cmd == "break" else dump(arg)
    return [db.add_message(bot, "assistant", reply, {"source": "focus"})]


def tick(now):
    import os
    if os.environ.get("PROTOS_TICK") == "0":
        return []
    out = []
    m = _focus_tick(now)
    if m:
        out.append(m)
    try:
        sleep(now)
    except Exception:  # noqa: BLE001
        pass
    return out


def context(bot, now):
    f = state()
    parts = []
    if f:
        parts.append(f"The user is in a focus session on {f['task']} until {_local(f['until']):%I:%M %p}; keep replies short and help them stay on it.")
    w = week(now)
    if w:
        parts.append(w)
    return " ".join(parts)


def _t_focus(args, ctx):
    return start(args.get("task_and_minutes") or args.get("task") or "")


TOOLS = [{"name": "focus", "risk": "write", "run": _t_focus,
          "description": ("Sit with the user while they work (a body double): check in every few minutes until the time's up. "
                          "Use it when they want company or accountability on a task. Example: {\"task\": \"25 taxes\"}; "
                          "{\"task\": \"stop\"} ends it. They can also type /focus 25 taxes, /break <task> or /dump <everything>."),
          "params": {"type": "object", "properties": {"task": {"type": "string"}}, "required": ["task"]}}]
RELEVANT = r"\b(focus|body double|procrastinat\w*|stuck|can't start|overwhelm\w*|brain dump|break (it|this) down)\b"
