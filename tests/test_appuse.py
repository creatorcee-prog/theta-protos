"""How you use the app (server/appuse.py): counts of pages opened and suggestions shown and taken, kept on the
server only as ids and numbers; anything that isn't a plain id is dropped; the week sums the last 7 days with the
replies you disliked; off stops counting and forgets what was counted."""
import os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
from server import appuse, db


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
now = time.time()
n = appuse.record([{"k": "open", "w": "workers"}, {"k": "open", "w": "workers"}, {"k": "open", "w": "settings:memory"},
                   {"k": "shown", "w": "suggestion"}, {"k": "shown", "w": "suggestion"}, {"k": "tap", "w": "suggestion"}], now)
check("page opens and suggestions are counted", n == 6)
bad = appuse.record([{"k": "open", "w": "Sam's email to Bob"}, {"k": "open", "w": "https://x.test/a"},
                     {"k": "typed", "w": "workers"}, {"k": "open", "w": "x" * 60}, {}], now)
check("anything but a plain id is dropped (no typed text, URLs or unknown kinds)", bad == 0)
check("only ids and numbers are stored", all(set(k.split(":", 1)[0] for k in v) <= {"open", "shown", "tap"}
                                              for v in db.get_setting("app_use").values()), db.get_setting("app_use"))
appuse.record([{"k": "open", "w": "calendar"}], now - 3 * 86400)
appuse.record([{"k": "open", "w": "habits"}], now - 10 * 86400)
db.set_feedback(1, -1, reason="too long")
db.set_feedback(2, -1, reason="too long")
db.set_feedback(3, 1)
w = appuse.week(now)
check("the week sums the last 7 days, most opened first", w["opens"][0] == ("workers", 2) and ("calendar", 1) in w["opens"]
      and not any(p == "habits" for p, _ in w["opens"]), w["opens"])
check("suggestions shown and taken", w["suggestions"]["shown"] == 2 and w["suggestions"]["tapped"] == 1, w["suggestions"])
check("replies disliked, with their reasons counted", w["dislikes"]["n"] == 2 and w["dislikes"]["reasons"][0] == ("too long", 2), w["dislikes"])
appuse.record([{"k": "open", "w": "home"}], now - 70 * 86400)
check("older than 60 days is dropped", not any(d < time.strftime("%Y-%m-%d", time.localtime(now - 61 * 86400)) for d in db.get_setting("app_use")))
db.set_setting("track_use", False)
check("off: nothing is counted", appuse.record([{"k": "open", "w": "workers"}], now) == 0)
print("all appuse tests passed")
