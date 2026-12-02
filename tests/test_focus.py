"""Focus (server/focus.py): /focus as a body double with check-ins, /break into 3 tiny steps, /dump sorted into
reminders, to-dos, memory and ideas, and the nightly dreams. No network: the model is faked."""
import json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_TZ="America/Denver")
os.environ.pop("PROTOS_TICK", None)
from server import db, focus, memory, persona, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
SAID = []
focus._say = lambda text, bot="theta", push=True: SAID.append(text) or {"id": len(SAID), "text": text}
t0 = 1_800_000_000.0
out = focus.start("25 taxes", t0)
check("/focus 25 taxes: 25 minutes, check-ins every 10", "25 minutes on taxes" in out and focus.state()["every"] == 10 and focus.state()["until"] == t0 + 1500)
check("nothing to say before the first check-in", focus._focus_tick(t0 + 300) is None and not SAID)
focus._focus_tick(t0 + 601)
check("a check-in at 10 minutes, with the time left", SAID and "Still on taxes? 15 minutes to go" in SAID[-1], SAID)
check("and not twice", focus._focus_tick(t0 + 620) is None and len(SAID) == 1)
focus._focus_tick(t0 + 1501)
check("time's up: how did it go, and it's logged", "Time's up on taxes: 25 minutes" in SAID[-1] and focus.state() == {} and db.get_setting("focus_log")[0]["minutes"] == 25)
check("the week's sessions, for the context", "Focus sessions this week: 1, 25 minutes (taxes)" in focus.week(t0 + 2000))
focus.start("for 8 min on dishes", t0)
check("a short session checks in more often", focus.state()["every"] == 4 and focus.state()["task"] == "dishes")
check("/focus stop counts what was done", "Stopped: 3 minutes on dishes" in focus.start("stop", t0 + 180))
check("stop with nothing going says how to start", "no focus session" in focus.stop(t0))

MODEL = []
focus._model = lambda prompt, max_tokens=700: MODEL.pop(0)
MODEL.append('["Open the tax folder", "Find last year\'s return", "Fill in page one"]')
out = focus.break_steps("do my taxes")
check("/break: 3 tiny steps and an offer of company", "1. Open the tax folder" in out and "3. Fill in page one" in out and "/focus 25 do my taxes" in out, out)
check("/break with nothing says what to type", "Break down what?" in focus.break_steps(""))

RUN = []
real_exec = tools.execute
tools.execute = lambda name, args, ctx=None: (RUN.append((name, args)), (name == "remind_me", "ok"))[1]
MODEL.append(json.dumps({"reminders": [{"text": "call the dentist", "at": "2027-01-15T09:00:00-07:00"}, {"text": "no time"}],
                         "todo": ["buy stamps"], "remember": ["Prefers mornings for errands"], "ideas": ["a standing desk"]}))
out = focus.dump("call the dentist friday 9am, buy stamps, I like mornings, standing desk?")
check("/dump: a reminder with a time is set", ("remind_me", {"text": "call the dentist", "at": "2027-01-15T09:00:00-07:00"}) in RUN and "Reminder: call the dentist" in out, out)
check("one without a time becomes a to-do; Todoist is tried, and they're listed when it isn't there", ("todoist_add", {"content": "buy stamps"}) in RUN
      and "To do:\n- buy stamps\n- no time" in out, out)
check("a fact is remembered, an idea listed", "Prefers mornings for errands" in memory.block() and "Remembered: Prefers mornings" in out and "- a standing desk" in out, out)
tools.execute = real_exec

# intercept: the commands are answered before the model
m = focus.intercept("theta", "/focus 30 inbox", None)
check("/focus typed in the chat is answered by Theta", m and "30 minutes on inbox" in m[0]["text"])
check("anything else goes to the model", focus.intercept("theta", "hello", None) is None)
focus.stop()

# sleep: 3 to 6 am the user's time, after 2 quiet hours, once a night
db.add_message("theta", "user", "I keep forgetting to water the plants")
check("not while the user was just talking", not focus.sleep_due(time.time()))
MODEL.append(json.dumps([{"idea": "Put a plant-watering reminder on Sundays.", "from": "forgets to water plants", "score": 8},
                         {"idea": "Buy plants.", "score": 3}, {"idea": "Group errands on Saturday mornings.", "from": "prefers mornings", "score": 7}]))
got = focus.dream(time.time())
check("dreams: the best ideas over the bar are kept, in score order", got == ["Put a plant-watering reminder on Sundays.", "Group errands on Saturday mornings."], got)
check("and said in the chat", "Ideas from last night" in SAID[-1] and "Buy plants" not in SAID[-1])
check("kept so they aren't repeated", [d["idea"] for d in db.get_setting("dreams")] == got and "Put a plant-watering" in focus._dream_context(time.time()))
loc = persona.local_now(time.time() + 30 * 86400).replace(hour=4, minute=0, second=0)
check("sleep is due at 4 am after a quiet night", focus.sleep_due(loc.timestamp()))
check("not at noon", not focus.sleep_due(loc.replace(hour=12).timestamp()))
MODEL.append("[]")
focus.sleep(loc.timestamp())
check("once a night", not focus.sleep_due(loc.timestamp() + 600))
print("all focus tests passed")
