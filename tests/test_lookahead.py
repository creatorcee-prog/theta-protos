"""Look-ahead and follow-through (server/lookahead.py): four slots a day outside quiet hours, each once; DeepSeek's
reasoner looks ahead and posts only when something's worth it ([read] posts nothing); cards it makes go with it;
a reply that promises something later with nothing scheduled becomes a follow-up job at the time its words imply,
which checks and reports (or stays quiet); the budget, the switches and the daily cap hold. The model is faked."""
import os, sys, tempfile, time
from datetime import datetime
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_LOOKAHEAD="1", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
from server import db, ext, lookahead, models, push, router, subagents, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init(); ext.reset(); tools._ext_reset(); tools._ext(); router.CLASSIFIER = None
CALLS, REPLY = [], {"text": "[read]", "card": False}
QUIET = {"on": False}
push.quiet_now = lambda now=None: QUIET["on"]


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    CALLS.append({"model": model, "messages": messages})
    if REPLY["card"] and not any(m.get("role") == "tool" for m in messages):
        return {"text": "", "tool_calls": [{"id": "c1", "name": "show_card", "args": {"type": "ask", "card": {"questions": [
            {"question": "Leave at 2:20 for the 3:00?", "options": ["Yes, remind me", "I'll work from home"]}]}}}],
                "usage": {"tokens_in": 2000, "tokens_out": 100}}
    if on_text:
        on_text(REPLY["text"])
    return {"text": REPLY["text"], "tool_calls": [], "usage": {"tokens_in": 2000, "tokens_out": 100}}


models.call = fake_call
tz_now = lambda h, m=0: datetime.now(tools.local_time(time.time()).tzinfo).replace(hour=h, minute=m, second=0, microsecond=0).timestamp()  # noqa: E731

# ---------------------------------------------------------------- the slots
check("before 8:10 nothing is due", lookahead.due_slot(tz_now(7, 50)) is None)
check("at 8:15 the morning slot is due", lookahead.due_slot(tz_now(8, 15)) == 8)
lookahead._mark(tz_now(8, 15), 8)
check("and once it ran, it isn't again", lookahead.due_slot(tz_now(9, 0)) is None)
check("a slot long past isn't caught up late (8:10 at 5 PM)", lookahead.due_slot(tz_now(17, 0)) == 16)
QUIET["on"] = True
check("never in quiet hours", lookahead.due_slot(tz_now(20, 30)) is None)
QUIET["on"] = False

# ---------------------------------------------------------------- a pass
CALLS.clear()
REPLY.update(text="[read]", card=False)
n0 = len(db.messages("theta"))
r_empty = lookahead.run_pass(tz_now(12, 15))
check("empty schedule skips look-ahead silently without burning tokens", r_empty is None and not CALLS, CALLS)
# Seed an upcoming reminder within the 8h lookahead window so the reasoner pass runs
db.add_job(tz_now(15, 0), "remind", {"text": "3:00 meeting across town", "bot": "theta"})
r = lookahead.run_pass(tz_now(12, 15))
check("the look-ahead runs on DeepSeek's reasoner", CALLS and CALLS[0]["model"] == "deepseek-reasoner", [c["model"] for c in CALLS])
check("it reads the next 24 hours with its tools", "calendar_list" in CALLS[0]["messages"][-1]["content"] and "Look-ahead" in CALLS[0]["messages"][-1]["content"])
check("nothing worth it: no message at all", r is None and len(db.messages("theta")) == n0)
REPLY.update(text="Your 3:00 is across town and it's snowing.", card=True)
r = lookahead.run_pass(tz_now(12, 15))
check("something worth it: a message that Theta texted first", r and r["meta"]["proactive"] and r["meta"]["source"] == "lookahead", r)
check("with the question card it made", any(c.get("type") == "ask" for c in r["meta"].get("cards") or []), r["meta"].get("cards"))
check("paid from the workers' budget", subagents.spent_today() > 0)

# ---------------------------------------------------------------- follow-through
user = db.add_message("theta", "user", "is the snow going to mess up my commute?")
reply = db.add_message("theta", "assistant", "Probably light. I'll keep an eye on it and let you know tonight if it gets worse.",
                       {"reply_to": user["id"], "tools": ["weather"]})
jobs = [j for j in db.jobs("pending") if j["kind"] == "followup"]
check("a promise with nothing scheduled becomes a follow-up job", len(jobs) == 1 and "keep an eye" in jobs[0]["payload"]["promise"], jobs)
due = jobs[0]["due_t"]
check("at the time its words imply (tonight: 7 PM, or within the hour if that's past)",
      abs(due - tz_now(19)) < 5 or due - time.time() <= 3700, (due, tz_now(19)))
db.add_message("theta", "assistant", "I'll remind you at 7.", {"reply_to": user["id"], "tools": ["remind_me"]})
check("not when the turn already scheduled something", len([j for j in db.jobs("pending") if j["kind"] == "followup"]) == 1)
db.add_message("theta", "assistant", "It's 34 degrees.", {"reply_to": user["id"]})
check("not when nothing was promised", len([j for j in db.jobs("pending") if j["kind"] == "followup"]) == 1)
check("in N hours", abs(lookahead.when_for("I'll check back in 2 hours", 1000.0) - (1000.0 + 7200)) < 1)
CALLS.clear()
REPLY.update(text="Still light: under an inch by 8. Your commute's fine.", card=False)
m = lookahead.run_followup(jobs[0], time.time())
check("when due, it checks and reports", m and m["meta"]["source"] == "followup" and "under an inch" in m["text"], m)
check("told what it promised and what was asked", "keep an eye" in CALLS[0]["messages"][-1]["content"] and "snow" in CALLS[0]["messages"][-1]["content"])
REPLY.update(text="[read]")
check("nothing new: it stays quiet", lookahead.run_followup(jobs[0], time.time()) is None)

# ---------------------------------------------------------------- switches and limits
db.set_setting("lookahead", False)
check("the switch turns the look-ahead off", lookahead.tick(tz_now(16, 15)) == [] and not lookahead.on())
db.set_setting("lookahead", True)
db.set_setting("subagent_daily_usd", subagents.spent_today())
CALLS.clear()
check("without budget, no pass runs", lookahead.run_pass(tz_now(16, 15)) is None and not CALLS)
db.set_setting("subagent_daily_usd", 0.05)
for i in range(10):
    db.add_message("theta", "assistant", "I'll let you know if it changes.", {"reply_to": user["id"]})
check("at most six follow-ups a day", len([j for j in db.jobs("pending") if j["kind"] == "followup"]) <= lookahead.FOLLOWUPS_A_DAY)
print("all lookahead tests passed")
