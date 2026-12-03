"""The Health page's two sources (server/vitals.py, server/gym.py), with the network faked: the iPhone Shortcut posts
Apple Health with a health-only token and nothing else gets in; values outside sane ranges are dropped, never guessed;
Health Auto Export's JSON is read too; readiness is an estimate that needs last night's sleep; Garage Gym's prose
summary gives only the lines it can trust; commands and James go through the hub with the secret, and a wrong secret
says so plainly."""
import io, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test",
                  PROTOS_TZ="America/Denver")
os.environ.pop("GARAGE_GYM_SECRET", None)
from server import app, db, ext, gym, tools, vitals  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


def call(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else b""
    path, _, qs = path.partition("?")
    env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": qs, "CONTENT_LENGTH": str(len(data)),
           "CONTENT_TYPE": "application/json", "wsgi.input": io.BytesIO(data)}
    env.update(headers if headers is not None else {"HTTP_X_PROTOS_KEY": "k"})
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()

# ---------------------------------------------------------------- Apple Health from the Shortcut
s, j = call("POST", "/api/vitals/ingest", {"steps": 100}, headers={"HTTP_X_THETA_HEALTH": "nope"})
check("a post without the health token is refused", s == 401, j)
s, j = call("POST", "/api/vitals/token", {})
tok = j.get("token", "")
check("a health-only token is made (shown once)", s == 200 and tok.startswith("hlth_"), j)
s, j = call("POST", "/api/vitals/ingest", {"steps": 100}, headers={"HTTP_X_PROTOS_KEY": "k", "HTTP_X_THETA_HEALTH": "wrong"})
check("being signed in isn't enough: the ingest only takes the health token", s == 401, j)
H = {"HTTP_X_THETA_HEALTH": tok}
today = vitals._today().isoformat()
s, j = call("POST", "/api/vitals/ingest", {"sleep_h": "6.8", "bed": "11:40 PM", "wake": "6:28 AM", "steps": "4,210", "rhr": 58, "hrv": 47,
                                           "active_kcal": 310, "weight_kg": 82.7, "deep_min": 72, "workouts": [{"type": "Strength", "start": "06:35", "min": 52}]}, headers=H)
d = vitals.days()[today]
check("the Shortcut's numbers are read, with units and times normalised",
      s == 200 and d["sleep_min"] == 408 and d["steps"] == 4210 and d["bed"] == "23:40" and d["wake"] == "06:28" and d["weight_lb"] == 182.3
      and d["workouts"][0]["min"] == 52, d)
s, j = call("POST", "/api/vitals/ingest", {"steps": 6020, "rhr": 400}, headers=H)
d = vitals.days()[today]
check("a later post updates what it sends; an impossible value is dropped, not guessed", d["steps"] == 6020 and d["rhr"] == 58, d)
s, j = call("POST", "/api/vitals/ingest", {"mood": "great"}, headers=H)
check("a post with nothing Theta reads says so", s == 400, j)

# Health Auto Export's shape
hae = {"data": {"metrics": [
    {"name": "step_count", "units": "count", "data": [{"date": "2026-11-30 08:00:00 -0700", "qty": 3000}, {"date": "2026-11-30 15:00:00 -0700", "qty": 5000}]},
    {"name": "active_energy", "units": "kJ", "data": [{"date": "2026-11-30 00:00:00 -0700", "qty": 1255}]},
    {"name": "sleep_analysis", "units": "hr", "data": [{"date": "2026-11-30", "totalSleep": 7.5, "deep": 1.1, "sleepStart": "2026-11-29 22:50:00 -0700", "sleepEnd": "2026-11-30 06:20:00 -0700"}]}],
    "workouts": [{"name": "Outdoor Run", "start": "2026-11-30 17:00:00 -0700", "duration": 1800}]}}
s, j = call("POST", "/api/vitals/ingest", hae, headers=H)
d = vitals.days().get("2026-11-30", {})
check("Health Auto Export's JSON is read too (sums, kJ to kcal, sleep, workouts)",
      s == 200 and d.get("steps") == 8000 and d.get("active_kcal") == 300 and d.get("sleep_min") == 450 and d.get("bed") == "22:50"
      and d["workouts"][0] == {"type": "Outdoor Run", "start": "17:00", "min": 30, "kcal": None}, d)

# readiness and the page's data
check("readiness needs a baseline for HRV and resting HR; with only sleep it's sleep alone, and says it's an estimate",
      vitals.readiness()["parts"] == {"sleep": 0.85} and vitals.readiness()["estimate"] is True, vitals.readiness())
base = time.time()
for i, (hrv, rhr) in enumerate([(40, 60), (42, 60), (44, 60)], start=1):
    vitals.ingest({"date": vitals._today(base - i * 86400).isoformat(), "hrv": hrv, "rhr": rhr}, base)
r = vitals.readiness()
check("with three days before, HRV and resting HR count", set(r["parts"]) == {"sleep", "hrv", "rhr"} and 0 <= r["score"] <= 100
      and r["baseline"] == {"hrv": 42.0, "rhr": 60.0}, r)
s, j = call("GET", "/api/vitals?days=7")
check("the page gets 7 days, newest last, with goals and the line", s == 200 and len(j["days"]) == 7 and j["days"][-1]["day"] == today
      and j["goals"]["sleep_h"] == 8 and "sleep" in (j["line"] or "") and j["token_set"], j)
s, j = call("POST", "/api/vitals", {"goals": {"sleep_h": 7.5, "steps": -3}})
check("goals can change; a nonsense goal is ignored", j["goals"]["sleep_h"] == 7.5 and j["goals"]["steps"] == 10000, j["goals"])
check("Theta's tool reads it, readiness labelled as an estimate", "Readiness estimate" in vitals._t_health({}, {}) and "not a medical measure" in vitals._t_health({}, {}))
check("and the turn's context has today's numbers", vitals.context("theta", time.time()).startswith("Apple Health today: slept 6 h 48 m"),
      vitals.context("theta", time.time()))

# ---------------------------------------------------------------- Garage Gym
s, j = call("GET", "/api/gym")
check("without the secret, Garage Gym is plainly not linked (and nothing is called)", s == 200 and j["linked"] is False and j.get("error") is None, j)
try:
    gym._t_today({}, {})
    check("the tool explains how to link it", False)
except tools.ToolError as e:
    check("the tool explains how to link it", "GARAGE_GYM_SECRET" in str(e) and "HUB_SECRET" in str(e), str(e))

SUMMARY = ("Units: lb. Today: 2026-12-03 (Wed).\nToday's split day: Push A (rotation split \"PPL\"): Bench Press 4x6-8, Overhead Press 3x8.\n"
           "Sessions this week: 3/4 target. Weekly streak: 9 weeks. Total sessions logged: 120.")
p = gym.parse(SUMMARY)
check("the summary's trusted lines are read", p["today"] == "Push A" and p["plan"] == "Bench Press 4x6-8, Overhead Press 3x8" and p["week"] == 3
      and p["target"] == 4 and p["streak"] == 9 and p["units"] == "lb" and not p["rest"], p)
check("a line that isn't there stays None", gym.parse("Today: rest day on a weekly split.")["today"] is None and gym.parse("Today: rest day on a weekly split.")["rest"], None)

SENT = []
STATS = {"on": False}
ST = {"units": "lb", "date": "2026-12-03", "today": {"kind": "day", "name": "Push A", "plan": [{"exercise": "Bench Press", "sets": 4, "reps": "6-8"}]},
      "inProgress": None, "week": {"done": 3, "target": 4}, "streakWeeks": 9, "totalSessions": 120, "lastSession": {"date": "2026-12-01", "day": "Legs"},
      "lifts": [{"name": "Bench Press", "e1rm": 211.7, "best": {"weight": 185, "reps": 5, "date": "2026-12-01"}, "change8w": 18.3, "lastTrained": "2026-12-01"}],
      "goals": [{"text": "Bench Press est. 1RM 225 lb", "progress": "211.7 / 225 lb", "pct": 0.94, "achieved": False, "projected": "2027-03-10", "deadline": None}],
      "bodyweight": {"value": 182.4, "date": "2026-12-02", "change4w": -1.6},
      "food": {"calories": 1640, "protein": 112, "calorieTarget": 2600, "proteinTarget": 180, "entries": 3}}
class Resp(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): return False
def fake(req, timeout=None):
    SENT.append((req.get_method(), req.full_url, req.headers.get("Authorization"), json.loads(req.data) if req.data else None))
    if req.headers.get("Authorization") != "Bearer right":
        raise gym.urllib.error.HTTPError(req.full_url, 401, "no", {}, None)
    b = json.loads(req.data) if req.data else None
    if b is None:
        out = {"coach": "James", "summary": SUMMARY}
        if STATS["on"] and req.full_url.endswith("?format=json"):
            out["stats"] = ST
        return Resp(json.dumps(out).encode())
    if b.get("question"):
        return Resp(json.dumps({"outcome": "ok", "answer": "Eat more protein.", "proposedChanges": 1}).encode())
    return Resp(json.dumps({"content": "Logged bench 185 4x8 <t:1>", "buttons": [{"id": "lc:1", "label": "Confirm", "style": "success"}],
                            "select": {"id": "lp", "options": [{"value": "bench", "label": "Bench Press"}]}}).encode())
gym.urllib.request.urlopen = fake

os.environ["GARAGE_GYM_SECRET"] = "wrong"
s, j = call("GET", "/api/gym?fresh=1")
check("a secret that doesn't match HUB_SECRET is said plainly", s == 200 and j["linked"] and "doesn't match" in (j.get("error") or ""), j)
os.environ["GARAGE_GYM_SECRET"] = "right"
s, j = call("GET", "/api/gym?fresh=1")
check("linked to a Garage Gym without numbers: the summary and its trusted lines", s == 200 and j["today"] == "Push A" and j["streak"] == 9
      and j["coach"] == "James" and j["stats"] is False and j["lifts"] == [] and SENT[-1][:3] == ("GET", gym.DEFAULT_URL + "/api/hub?format=json", "Bearer right"), j)
STATS["on"] = True
s, j = call("GET", "/api/gym?fresh=1")
check("a Garage Gym that sends numbers: lifts, goals, bodyweight and food come through as numbers", s == 200 and j["stats"] is True
      and j["lifts"][0]["e1rm"] == 211.7 and j["goals"][0]["projected"] == "2027-03-10" and j["food"]["protein"] == 112 and j["bodyweight"]["change4w"] == -1.6
      and j["plan"] == "Bench Press 4x6-8" and j["week"] == 3 and j["target"] == 4 and j["streak"] == 9 and j["last_session"]["day"] == "Legs", j)
s, j = call("POST", "/api/gym", {"command": "log", "options": {"sets": "bench 185 4x8"}})
check("a command goes to the hub; its buttons (and a which-lift choice) come back as buttons; Discord times become words",
      s == 200 and SENT[-1][3] == {"command": "log", "options": {"sets": "bench 185 4x8"}} and j["buttons"][0]["id"] == "lc:1"
      and j["buttons"][1] == {"id": "lp", "value": "bench", "label": "Bench Press"} and "<t:" not in j["text"], j)
gym._t_gym({"command": "lift", "lift": "bench"}, {})
check("Theta's /lift sends the lift as Garage Gym's \"name\" option", SENT[-1][3] == {"command": "lift", "options": {"name": "bench"}}, SENT[-1])
gym._t_gym({"command": "rest", "time": "2m"}, {})
check("and /rest sends its time", SENT[-1][3] == {"command": "rest", "options": {"time": "2m"}}, SENT[-1])
s, j = call("POST", "/api/gym", {"component": "lc:1"})
check("pressing a button sends it back as a component", SENT[-1][3] == {"component": "lc:1", "values": []}, SENT[-1])
s, j = call("POST", "/api/gym", {"command": "ban"})
check("a command Garage Gym doesn't take from the hub is refused here", s == 502, j)
s, j = call("POST", "/api/gym", {"question": "how much protein?", "history": [{"question": "hi", "answer": "hey"}]})
check("James answers; a change he proposes points to the app", "Eat more protein." in j["answer"] and "Open Garage Gym" in j["answer"]
      and SENT[-1][3]["history"] == [{"question": "hi", "answer": "hey"}], j)
check("Theta's context knows today's workout, from the cache (no network in a turn)",
      gym.context("theta", time.time()) == "Garage Gym: today is Push A: Bench Press 4x6-8; 3/4 sessions this week, 9-week streak.",
      gym.context("theta", time.time()))
check("the page's line mentions it too", "Push A is on today" in (vitals.line() or ""), vitals.line())
from server import proactive  # noqa: E402
hb = proactive.health_brief(time.time())
check("the morning brief gets last night's sleep, readiness (as an estimate) and the week's sessions",
      "6 h 48 m of sleep" in hb and "(an estimate)" in hb and "3/4 sessions this week" in hb, hb)
proactive._mods()
class NoVantage:
    @staticmethod
    def events(now, loc): raise RuntimeError("no picture")
proactive.vantage = NoVantage
from datetime import datetime  # noqa: E402
from zoneinfo import ZoneInfo  # noqa: E402
seven = datetime.now(ZoneInfo("America/Denver")).replace(hour=7, minute=5).timestamp()
c = [x for x in proactive.candidates(seven) if x["source"] == "brief"]
check("with no Vantage picture, the morning brief still goes out on health alone", len(c) == 1 and c[0]["brief"][1] is None, c)
check("both show in Apps", {"garagegym", "applehealth"} <= {c["id"] for m in ext.modules() for c in (m.connections() if hasattr(m, "connections") else [])})

os.environ["GARAGE_GYM_SECRET"] = '  "abc123"\n'
check("a pasted secret's stray spaces, newline and quotes are dropped before it's sent", gym._secret() == "abc123", gym._secret())
os.environ.pop("GARAGE_GYM_SECRET", None)

print("FAILS: " + (", ".join(FAILED) if FAILED else "none"))
sys.exit(1 if FAILED else 0)
