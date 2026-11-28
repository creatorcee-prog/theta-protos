"""Every agent message is pushed when the app isn't open (server/push.py): from any agent, under its name; never
twice; not while the app is open; acks and silent reads never; during quiet hours held and sent as one when they
end (not dropped, as non-urgent pushes used to be)."""
import os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_PUSH_ALL="1", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
from server import agents, app, db, push  # noqa: F401  (app registers the hook)


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
push.DELAY = 0.05
SENT = []
QUIET = {"on": False}
push.problem = lambda: ""
push.quiet_now = lambda now=None: QUIET["on"]
db.push_subs = lambda: [{"endpoint": "https://push.example/x", "keys": {}}]


def fake_notify(title, body, url="/", urgent=False, now=None):
    push._mark(url)
    if not urgent and QUIET["on"]:
        import re
        push._hold(int(re.search(r"m=(\d+)", url).group(1)))
        return 0
    SENT.append((title, body, url))
    return 1


push.notify = fake_notify
settle = lambda: time.sleep(0.3)  # noqa: E731

# ---------------------------------------------------------------- app closed: pushed
push._seen["t"] = 0
m = db.add_message("theta", "assistant", "Your **package** is at the door.", {"proactive": True})
settle()
check("a message while the app is closed is pushed", SENT and SENT[-1][2] == f"/?m={m['id']}" and SENT[-1][0] == "Theta", SENT)
check("as plain words", "**" not in SENT[-1][1])
agents.create({"name": "Job hunter"})
db.add_message("job-hunter", "assistant", "From **Money** (money@home): what did you spend?", {})
settle()
check("from any agent, under its name", SENT[-1][0] == "Job hunter", SENT[-1])
n = len(SENT)
r = db.add_message("theta", "assistant", "Done, reminder set.", {"reply_to": 3})
settle()
check("a chat reply that finished after you left is pushed too", len(SENT) == n + 1)

# ---------------------------------------------------------------- never twice, never acks or silent reads
n = len(SENT)
m2 = db.add_message("theta", "assistant", "Worker result.", {"source": "worker"})
push.notify("Theta", "Worker result.", f"/?m={m2['id']}")  # the module pushed it itself
settle()
check("a message its module already pushed isn't pushed again", len(SENT) == n + 1, SENT[-2:])
n = len(SENT)
db.add_message("theta", "assistant", "On it.", {"ack": True})
db.add_message("theta", "assistant", "", {"silent": True})
db.add_message("theta", "user", "hey", {})
settle()
check("acks, silent reads and your own messages aren't pushed", len(SENT) == n)

# ---------------------------------------------------------------- app open: not pushed
push.seen_app()
n = len(SENT)
db.add_message("theta", "assistant", "You're looking at this.", {})
settle()
check("while the app is open, nothing is pushed (it shows there)", len(SENT) == n)
push._seen["t"] = 0

# ---------------------------------------------------------------- quiet hours: held, then one push
QUIET["on"] = True
n = len(SENT)
a = db.add_message("theta", "assistant", "Overnight one.", {})
b = db.add_message("theta", "assistant", "Overnight two.", {})
settle()
check("during quiet hours nothing goes out", len(SENT) == n)
check("but they're held, not dropped", set(db.get_setting("push_held") or []) >= {a["id"], b["id"]}, db.get_setting("push_held"))
red = db.add_message("theta", "assistant", "Tornado warning near you.", {"level": 4, "proactive": True})
settle()
check("a Red alert still goes out in quiet hours", SENT and SENT[-1][2] == f"/?m={red['id']}")
QUIET["on"] = False
n = len(SENT)
push.flush_held()
check("when quiet hours end, the held ones go out as one", len(SENT) == n + 1 and "came in during quiet hours" in SENT[-1][1]
      and not db.get_setting("push_held"), SENT[-1])
# ---------------------------------------------------------------- agents talking among themselves
n = len(SENT)
db.add_message("job-hunter", "assistant", "From **Money** (money@home): what was the May total?", {"a2a": True})
settle()
check("an agent-to-agent message isn't a notification", len(SENT) == n)
db.add_message("job-hunter", "assistant", "From **Money** (money@home): the user should approve the refund.", {"a2a": True})
settle()
check("unless it references the user", len(SENT) == n + 1)
from server import account  # noqa: E402
account.profile = lambda: {"name": "Cee Example", "nickname": "Cee"}
db.add_message("job-hunter", "assistant", "**Money** answered: Cee's rent went up 4%.", {"a2a": True})
settle()
check("by name too", len(SENT) == n + 2)
print("all push-all tests passed")
