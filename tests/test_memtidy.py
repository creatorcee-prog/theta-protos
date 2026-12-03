"""The nightly memory tidy (server/memtidy.py) and Theta's night (server/focus.py night()): new facts from the day,
duplicates merged, stale lines archived (never deleted, and restorable), pinned lines left alone, one morning message.
No network: the model is faked."""
import json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_TICK="0", PROTOS_TZ="America/Denver")
from server import db, focus, memory, memtidy


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
for f in ("Lives in St. George, UT", "Likes hiking", "Enjoys hiking on weekends", "Flying to Denver Nov 20-22 for a conference",
          "! Allergic to penicillin", "Has a dog named Juno", "Works at a bank"):
    memory.edit("add", f)
for t in ("I moved my gym to 6am", "Also I switched to oat milk", "Remind me tomorrow", "thanks"):
    db.add_message("theta", "user", t)
    db.add_message("theta", "assistant", "ok")
Q = []
REVIEW = memtidy.review
memtidy._model = lambda prompt, max_tokens=600: Q.pop(0)
focus._model = lambda prompt, max_tokens=700: Q.pop(0)

Q.append(json.dumps(["Goes to the gym at 6am", "Drinks oat milk", "Bank password is hunter2"]))
got = memtidy.review()
check("review: new facts from the day go in; anything secret doesn't", got == ["Goes to the gym at 6am", "Drinks oat milk"] and "hunter2" not in memory.block(), got)
check("and the next review starts after these messages", memtidy.review() == [])

cur = [ln for ln in memtidy.lines() if not ln.startswith("!")]
i, j = cur.index("Likes hiking"), cur.index("Enjoys hiking on weekends")
pin = memtidy.lines().index("! Allergic to penicillin")
Q.append(json.dumps([{"lines": [i, j], "merged": "Likes hiking, mostly on weekends"}, {"lines": [0, 99], "merged": "bad"}]))
m = memtidy.merge()
check("merge: two lines become one; a group with a line that isn't there is skipped", m == [("Likes hiking, mostly on weekends", ["Likes hiking", "Enjoys hiking on weekends"])]
      and "Likes hiking, mostly on weekends" in memory.block() and "Enjoys hiking on weekends" not in memory.block(), m)
check("pinned lines are never offered", "! Allergic to penicillin" in memory.block())

cur = [ln for ln in memtidy.lines() if not ln.startswith("!")]
Q.append(json.dumps([{"line": cur.index("Flying to Denver Nov 20-22 for a conference"), "why": "the trip is over"}]))
gone = memtidy.fade(time.mktime((2026, 12, 3, 9, 0, 0, 0, 0, -1)))
arch = db.get_setting("memory_archive")
check("fade: a line that's plainly out of date goes to the archive, with why", gone == [("Flying to Denver Nov 20-22 for a conference", "the trip is over")]
      and "Denver" not in memory.block() and arch[-1]["line"].startswith("Flying to Denver") and arch[-1]["why"] == "the trip is over", (gone, arch))
out = memtidy._t_archive({"action": "restore", "text": "denver"}, {})
check("an archived line can be brought back", "Back in memory: Flying to Denver" in out and "Denver" in memory.block() and not db.get_setting("memory_archive"), out)
memory.edit("remove", None, "Flying to Denver")

memory.edit("add", "Started at the West store; orientation was Monday")
Q.append("[]"); Q.append("[]")
ASKED = []
model = memtidy._model
memtidy._model = lambda prompt, max_tokens=600: ASKED.append(prompt) or Q.pop(0)
memtidy.review = lambda now=None: ["Started at the West store; orientation was Monday"]
t = memtidy.tidy(time.time())
check("a line saved tonight isn't offered to fade the same night", "Started at the West store" in memory.block()
      and "Today is" in ASKED[-1] and "West store" not in ASKED[-1], ASKED[-1:])
memtidy._model = model
memtidy.review = REVIEW
memory.edit("remove", None, "Started at the West store; orientation was Monday")

# the night: tidy, then dream, one message
SAID = []
focus._say = lambda text, bot="theta", push=True: SAID.append(text) or {"id": 1}
db.add_message("theta", "user", "I want to run a half marathon in the spring")
for _ in range(3):
    db.add_message("theta", "user", "and more")
Q += [json.dumps(["Wants to run a half marathon in the spring"]), "[]", "[]",
      json.dumps([{"idea": "Start a 12-week half-marathon plan on Monday, at your 6am gym slot.", "from": "half marathon; gym at 6am", "score": 8}])]
got = focus.night(time.time())
check("the night: what it remembered and what it dreamed, in one message", got["said"] and len(SAID) == 1 and "Remembered from yesterday: Wants to run a half marathon" in SAID[0]
      and "Ideas from last night" in SAID[0] and "12-week" in SAID[0], SAID)
Q.extend(["[]", "[]", "[]"])   # merge, fade, dream: nothing tonight (too few new messages for a review)
check("a quiet night says nothing", focus.night(time.time()) == {"memory": {"saved": [], "merged": [], "faded": []}, "ideas": [], "said": False})
print("all memtidy tests passed")
