"""Garage Gym (owner, Dec 3; ported from theta-app's James link): the owner's fitness app, creatorcee-prog/fitness-tracker,
reached through its hub API. James is its coach; he lives there and answers from there, nothing about him is copied here.

    GET  {url}/api/hub                          {coach, summary}: the training summary James reads before answering
    POST {url}/api/hub {question, history}      ask James ({outcome, answer, proposedChanges})
    POST {url}/api/hub {command, options}       the Discord bot's training commands for the linked account (log, undo,
    POST {url}/api/hub {component, values}      done, skip, today, lift, streak, goal, bodyweight...); buttons come back
                                                as ids, and pressing one sends {component}

Auth is `Authorization: Bearer <GARAGE_GYM_SECRET>`, which must equal HUB_SECRET in Garage Gym. GARAGE_GYM_URL defaults to
the deployed app. With no secret the page says "not linked" and the tools explain how to link it.

The page asks for GET /api/hub?format=json: a Garage Gym with hubStats answers with the facts as numbers (lifts, goals,
bodyweight, today's food) beside the prose. An older one ignores the query, and then the page reads only the few lines
of the prose it can trust (today's split day, sessions this week, the weekly streak). Anything else stays None.

    GET  /api/gym                    {linked, coach, summary, today, rest, in_progress, week, target, streak, lifts, goals,
                                      bodyweight, food, stats (true when Garage Gym sent numbers), at, error}
    POST /api/gym {command, options} | {component, values} | {question, history}    -> {text, buttons} or {answer}
"""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime

from . import db
from .tools import ToolError

DEFAULT_URL = "https://fitness-tracker-snowy-seven-83.vercel.app"
TTL, TTL_FAIL = 300, 60
COMMANDS = ("today", "log", "undo", "done", "skip", "lift", "streak", "goal", "bodyweight", "plates", "rest", "help")
_cache = {"at": 0, "ttl": 0, "value": None, "error": None}
_lock = threading.Lock()


class GymError(Exception):
    pass


def url():
    return (os.environ.get("GARAGE_GYM_URL") or DEFAULT_URL).rstrip("/")


def _secret():
    """The env value, minus stray spaces, newlines or quotes a paste can carry (they'd make an exact match fail)."""
    return (os.environ.get("GARAGE_GYM_SECRET") or "").strip().strip("\"'").strip()


def linked():
    return bool(_secret())


def call(method, body=None, timeout=25, query=""):
    """One call to Garage Gym's /api/hub. Raises GymError with a plain reason."""
    secret = _secret()
    if not secret:
        raise GymError("Garage Gym isn't linked yet: the server needs GARAGE_GYM_SECRET (the same value as Garage Gym's HUB_SECRET)")
    req = urllib.request.Request(url() + "/api/hub" + query, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json", "User-Agent": "theta-protos/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            out = json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise GymError("Garage Gym said the secret doesn't match its HUB_SECRET") from None
        if e.code == 503:
            raise GymError("Garage Gym's hub is off: it needs HUB_SECRET and HUB_USER_ID set") from None
        raise GymError(f"Garage Gym answered {e.code}") from None
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as e:
        raise GymError(f"Garage Gym didn't answer ({type(e).__name__})") from None
    db.set_setting("gym_seen", int(time.time()))
    return out if isinstance(out, dict) else {}


# ---------------------------------------------------------------- the summary

def parse(text):
    """The lines of James's summary the page can trust. Anything not found is None."""
    t = text or ""
    out = {"today": None, "plan": None, "rest": False, "in_progress": None, "week": None, "target": None, "streak": None, "units": None,
           "lifts": [], "goals": [], "bodyweight": None, "food": None, "last_session": None, "stats": False}
    m = re.search(r"Today's split day: (.+?) \([^)]*\): (.+?)\.(?:\n|$)", t)
    if m:
        out["today"], out["plan"] = m.group(1).strip(), m.group(2).strip()
        if out["plan"] == "no exercises planned":
            out["plan"] = None
    out["rest"] = bool(re.search(r"Today: rest day", t))
    m = re.search(r"Workout in progress: (.+?), (\d+) working sets", t)
    if m:
        out["in_progress"] = {"day": m.group(1), "sets": int(m.group(2))}
    m = re.search(r"Sessions this week: (\d+)/(\d+) target\. Weekly streak: (\d+) weeks", t)
    if m:
        out["week"], out["target"], out["streak"] = int(m.group(1)), int(m.group(2)), int(m.group(3))
    m = re.search(r"Units: (\w+)\.", t)
    if m:
        out["units"] = m.group(1)
    return out


def from_stats(st):
    """Garage Gym's hubStats (GET /api/hub?format=json) in the page's shape, plus lifts, goals, bodyweight and food."""
    t = st.get("today") or {}
    plan = ", ".join(f"{p.get('exercise')} {p.get('sets')}x{p.get('reps')}" for p in t.get("plan") or [])
    wk = st.get("week") or {}
    return {"today": t.get("name"), "plan": plan or None, "rest": t.get("kind") == "rest", "in_progress": st.get("inProgress"),
            "week": wk.get("done"), "target": wk.get("target"), "streak": st.get("streakWeeks"), "units": st.get("units"),
            "lifts": st.get("lifts") or [], "goals": st.get("goals") or [], "bodyweight": st.get("bodyweight"), "food": st.get("food"),
            "last_session": st.get("lastSession"), "stats": True}


def summary(force=False):
    """{coach, summary, ...parse(), at} or None; cached TTL seconds (a failure, TTL_FAIL)."""
    now = time.time()
    with _lock:
        if not force and now - _cache["at"] < _cache["ttl"]:
            return _cache["value"]
    try:
        got = call("GET", timeout=10, query="?format=json")
        value = {"coach": got.get("coach") or "James", "summary": str(got.get("summary") or ""), "at": int(now)}
        value.update(parse(value["summary"]))
        if isinstance(got.get("stats"), dict):   # a Garage Gym that sends numbers: trust them over the prose
            value.update(from_stats(got["stats"]))
        err, ttl = None, TTL
    except GymError as e:
        value, err, ttl = None, str(e), TTL_FAIL
    with _lock:
        _cache.update(at=now, ttl=ttl, value=value, error=err)
    return value


def last_error():
    return _cache["error"]


# ---------------------------------------------------------------- commands and James

def plain(text):
    """Garage Gym writes for Discord: <t:123:R> timestamps and -# small text become plain words."""
    def rel(m):
        mins = max(0, round((int(m.group(1)) - time.time()) / 60))
        return f"in {mins} min" if mins else "now"
    text = re.sub(r"<t:(\d+):R>", rel, text or "")
    text = re.sub(r"<t:(\d+)(?::\w)?>", lambda m: datetime.fromtimestamp(int(m.group(1))).strftime("%b %d %H:%M"), text)
    return re.sub(r"^-# ", "", text, flags=re.M)


def command(name=None, options=None, component=None, values=None):
    """{text, buttons} for a training command or a button press."""
    if component:
        body = {"component": str(component)[:100], "values": [str(v)[:100] for v in (values or [])][:5]}
    else:
        if name not in COMMANDS:
            raise GymError(f"Garage Gym doesn't take /{name} from here")
        body = {"command": name, "options": {k: v for k, v in (options or {}).items() if isinstance(v, (str, int, float, bool))}}
    out = call("POST", body)
    buttons = [{"id": b["id"], "label": b["label"], "style": b.get("style", "secondary")} for b in out.get("buttons") or [] if b.get("id")]
    sel = out.get("select")
    if sel:  # "which lift did you mean?": one button per choice
        buttons += [{"id": sel["id"], "value": o["value"], "label": o["label"]} for o in sel.get("options", [])[:6]]
    with _lock:
        _cache["at"] = 0  # the summary changed
    return {"text": plain(out.get("content") or "Done."), "buttons": buttons}


def ask(question, history=None):
    """James's answer. Changes he proposes need Garage Gym's own Apply button."""
    turns = [{"question": str(h["question"])[:2000], "answer": str(h["answer"])[:4000]} for h in (history or [])
             if isinstance(h, dict) and h.get("question") and h.get("answer")][-10:]
    out = call("POST", {"question": str(question)[:2000], "history": turns}, timeout=60)
    answer = out.get("answer") or "James didn't answer. Try again in a bit."
    n = out.get("proposedChanges") or 0
    if n:
        answer += f"\n\n(James suggested {n} change{'s' if n != 1 else ''}. Open Garage Gym to review and apply them.)"
    return answer


# ---------------------------------------------------------------- Theta's tools, the route, context

def _t_gym(args, ctx):
    try:
        if args.get("question"):
            return "James (Garage Gym): " + ask(args["question"])
        name = str(args.get("command") or "today")
        opts = {}
        if args.get("sets"):
            opts["sets"] = str(args["sets"])
        if args.get("lift"):
            opts["name"] = str(args["lift"])          # Garage Gym's /lift takes "name"
        if args.get("weight") is not None:
            opts["weight"] = args["weight"]
        if args.get("time"):
            opts["time"] = str(args["time"])          # /rest 2m
        got = command(name, opts)
    except GymError as e:
        raise ToolError(str(e)) from None
    btns = ", ".join(b["label"] for b in got["buttons"])
    return got["text"] + (f"\n(Buttons in Garage Gym's reply: {btns}. Confirm a log by asking again with command log and the same sets only "
                          "if the user said so.)" if btns else "")


def _t_today(args, ctx):
    s = summary()
    if not s:
        raise ToolError(last_error() or "Garage Gym didn't answer")
    return f"{s['coach']}'s training summary from Garage Gym:\n{s['summary']}"


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method == "GET":
        s = summary(force=req.query.get("fresh") == "1") if linked() else None
        return respond_json(start, dict(s or {}, linked=linked(), url=url(), error=None if s else (last_error() if linked() else None),
                                        seen=db.get_setting("gym_seen")))
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    b = req.json() or {}
    try:
        if b.get("question"):
            return respond_json(start, {"answer": ask(b["question"], b.get("history"))})
        if b.get("component"):
            return respond_json(start, command(component=b["component"], values=b.get("values")))
        return respond_json(start, command(str(b.get("command") or ""), b.get("options")))
    except GymError as e:
        raise HTTPError(502, str(e)) from None


def connections():
    return [{"id": "garagegym", "name": "Garage Gym", "connected": linked(), "cat": "Health",
             "what": "Your training with James: today's workout, logging sets, streaks"}]


def context(bot, now):
    if bot != "theta" or not linked():
        return ""
    s = _cache["value"]  # never waits on the network for a turn
    if not s:
        return ""
    bits = []
    if s.get("in_progress"):
        bits.append(f"a workout is in progress ({s['in_progress']['day']}, {s['in_progress']['sets']} sets)")
    elif s.get("today"):
        bits.append(f"today is {s['today']}" + (f": {s['plan']}" if s.get("plan") else ""))
    elif s.get("rest"):
        bits.append("today is a rest day")
    if s.get("week") is not None:
        bits.append(f"{s['week']}/{s['target']} sessions this week, {s['streak']}-week streak")
    return ("Garage Gym: " + "; ".join(bits) + ".") if bits else ""


def tick(now):
    if linked() and now - _cache["at"] > TTL:
        summary()
    return []


_S = {"type": "string"}
TOOLS = [
    {"name": "gym_today", "risk": "read", "run": _t_today, "untrusted": True,
     "description": "The user's training summary from Garage Gym (their fitness app, where James is the coach): today's split day, "
                    "sessions this week, streak, recent top sets, PRs, goals, bodyweight.",
     "params": {"type": "object", "properties": {}}},
    {"name": "gym", "risk": "write", "run": _t_gym, "untrusted": True,
     "description": "Garage Gym, the user's fitness app. Either ask James (its coach) a training question with question, or run a "
                    "training command: today, log (sets like \"bench 185 4x8\"), undo, done (finish the workout), skip, lift, streak, "
                    "goal, bodyweight (weight), plates (weight), rest (time like 2m). Logging is undoable with undo.",
     "params": {"type": "object", "properties": {"command": {"type": "string", "enum": list(COMMANDS)}, "sets": _S, "lift": _S,
                                                 "weight": {"type": "number"}, "time": _S, "question": _S}}},
]
RELEVANT = r"\b(gym|workout|lift(ing|ed)?|bench|squat|deadlift|sets?|reps?|james|garage gym|training|streak|split|pr)\b"
ROUTES = {"/api/gym": route}
