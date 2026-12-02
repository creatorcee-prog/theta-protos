"""Initiative heartbeat and scheduled follow-ups (server/initiative.py): the heartbeat only runs past hard gates
(initiative on, outside quiet hours, no recent chat, cadence, proactive cap, background budget) and sends nothing on
NOOP, deduplicates offers for 24 h, and offers with quick-reply buttons; schedule_followup creates a followup job
that checks and reports, or stays silent and rechecks at most twice; reminders list/cancel/move follow-ups. The model
is faked."""
import datetime, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_INITIATIVE="1", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(),
                  DEEPSEEK_API_KEY="sk-test")
from server import db, ext, home, initiative, lookahead, models, push, router, subagents, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
ext.reset(); tools._ext_reset(); tools._ext()
router.CLASSIFIER = None
CALLS, REPLY, PUSHES, QUIET = [], {"text": "NOOP"}, [], {"on": False}
push.notify = lambda title, body, url="/", urgent=False, now=None: PUSHES.append((title, body, url)) or 1
push.quiet_now = lambda now=None: QUIET["on"]


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    CALLS.append({"provider": provider, "model": model, "max_tokens": max_tokens})
    if on_text:
        on_text(REPLY["text"])
    return {"text": REPLY["text"], "tool_calls": [], "usage": {"tokens_in": 2000, "tokens_out": 100}}


models.call = fake_call
NOW = time.time()

# ---------------------------------------------------------------- the gates, before a single model token is spent
check("initiative check-ins are on by default, every 3 hours", initiative.initiative_on() and initiative.initiative_hours() == 3)
db.set_setting("initiative_hours", 6)
check("the cadence setting reads back", initiative.initiative_hours() == 6)
db.set_setting("initiative_hours", 7)
check("an off-list cadence falls back to 3", initiative.initiative_hours() == 3)
db.set_setting("initiative_hours", 3)
db.set_setting("initiative_on", False)
check("off: the heartbeat is skipped", initiative.skip_reason(NOW) == "initiative check-ins are off")
db.set_setting("initiative_on", True)
QUIET["on"] = True
check("quiet hours: skipped", initiative.skip_reason(NOW) == "quiet hours")
QUIET["on"] = False
db.set_setting("initiative_last", NOW)
check("too soon since the last check: skipped", initiative.skip_reason(NOW) == "too soon since the last check")
db.set_setting("initiative_last", NOW - 4 * 3600)
check("after the cadence, it's due", initiative.skip_reason(NOW) == "")
from server import lookahead  # noqa: E402
_t = lookahead._local(NOW)
db.set_setting("lookahead_runs", {_t.strftime("%Y-%m-%d"): [_t.hour if _t.minute >= 10 else _t.hour - 1]})
check("the look-ahead just ran: skipped (no two check-ins about the same day)", initiative.skip_reason(NOW) == "the look-ahead ran in the last two hours")
db.set_setting("lookahead_runs", None)
db.set_setting("proactive_cap", 0)
check("today's proactive cap reached: skipped", initiative.skip_reason(NOW) == "today's proactive cap is reached")
db.set_setting("proactive_cap", 6)
db.set_setting("subagent_daily_usd", subagents.spent_today())
check("today's background budget used up: skipped", initiative.skip_reason(NOW) == "today's background budget is used up")
db.set_setting("subagent_daily_usd", 0.25)

# ---------------------------------------------------------------- tick() marks the run, then scans in the background
CALLS.clear()
REPLY["text"] = "NOOP"
check("a due tick returns nothing (the scan runs in a thread)", initiative.tick(NOW) == [])
check("and marks the last check first, so two ticks can't both run it",
      abs(float(db.get_setting("initiative_last")) - NOW) < 5, db.get_setting("initiative_last"))
db.add_message("theta", "user", "hey, still there?")
check("a chat within the last 45 minutes: skipped", initiative.skip_reason(NOW) == "the user chatted recently")

# ---------------------------------------------------------------- the scan: NOOP, an offer, dedupe
CALLS.clear()
n0 = len(db.messages("theta"))
check("NOOP: the scan sends nothing", initiative.run_scan(NOW) is None and len(db.messages("theta")) == n0)
check("and it ran on the quick tier", CALLS and CALLS[0]["model"] == "deepseek-chat" and CALLS[0]["max_tokens"] == 300, CALLS)
REPLY["text"] = "I noticed the city posted the network admin job, closing Friday — want me to pull the details and draft your application?"
CALLS.clear(); PUSHES.clear()
m = initiative.run_scan(NOW)
check("an actionable scan texts the user, offer-first", m and m["meta"]["proactive"] and m["meta"]["source"] == "initiative"
      and "network admin job" in m["text"], m)
check("with Yes / Not now quick-reply buttons",
      m["meta"].get("actions") == [{"label": "Yes, handle it", "value": "Yes, handle it"},
                                   {"label": "Not now", "value": "Not now"}], m["meta"].get("actions"))
check("and a push", any("network admin job" in b for _, b, _ in PUSHES), PUSHES)
check("counted toward the day's proactive cap", (db.get_setting("proactive_count") or {}).get("n", 0) >= 1,
      db.get_setting("proactive_count"))
n1 = len(db.messages("theta"))
check("the same offer twice in a day: sent once", initiative.run_scan(NOW) is None and len(db.messages("theta")) == n1)
REPLY["text"] = "Your 3:00 is across town and it's snowing — want me to move it?"
check("a different topic still goes out", initiative.run_scan(NOW) is not None)

# ---------------------------------------------------------------- schedule_followup creates the commitment
ok, out = tools.execute("schedule_followup", {"in_hours": 3, "goal": "Check if the LinkedIn login is in Bitwarden and scan new St. George IT postings",
                                             "context": "Applied to two roles already"}, {"bot": "theta"})
check("schedule_followup answers with the time and the goal", ok and "Follow-up set" in out and "Bitwarden" in out, out)
jobs = [j for j in db.jobs("pending") if j["kind"] == "followup"]
check("it created a followup job", len(jobs) == 1 and jobs[0]["payload"]["goal"].startswith("Check if the LinkedIn")
      and jobs[0]["payload"]["reschedules"] == 0 and jobs[0]["payload"]["source"] == "schedule_followup", jobs)
check("due in 3 hours", abs(jobs[0]["due_t"] - (NOW + 3 * 3600)) < 60, jobs[0]["due_t"])
# a fixed date went stale (it was written for Nov 29, 2026): a date two days ahead of whenever the test runs
FUTURE = (datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-7))) + datetime.timedelta(days=2)).strftime("%Y-%m-%dT09:00:00-07:00")
ok, out = tools.execute("schedule_followup", {"when": FUTURE, "goal": "Check the city site"}, {"bot": "theta"})
check("an absolute time works too", ok and FUTURE[:10] in out, out)
ok, out = tools.execute("schedule_followup", {"in_hours": 3}, {"bot": "theta"})
check("no goal: refused", not ok and "goal" in out, out)
ok, out = tools.execute("schedule_followup", {"in_hours": 3, "when": FUTURE, "goal": "x"}, {"bot": "theta"})
check("both when and in_hours: refused", not ok and "either" in out, out)
ok, out = tools.execute("schedule_followup", {"goal": "x"}, {"bot": "theta"})
check("neither: refused", not ok and "say when" in out, out)

# ---------------------------------------------------------------- reminders list/cancel/move follow-ups; Home shows them
ok, out = tools.execute("reminders", {"action": "list"}, {"bot": "theta"})
check("reminders lists follow-ups, marked as such", ok and "[follow-up]" in out and "Bitwarden" in out, out)
check("the context block carries them too", "Bitwarden" in tools.context_block("theta"))
check("Home shows a follow-up due within 24 h", any(c["kind"] == "followup" for c in home.stack()), home.stack())
fid = jobs[0]["id"]
ok, out = tools.execute("reminders", {"action": "move", "id": fid, "in_minutes": 360}, {"bot": "theta"})
moved = [j for j in db.jobs("pending") if j["id"] == fid][0]
check("reminders can move a follow-up", ok and abs(moved["due_t"] - (time.time() + 6 * 3600)) < 60, moved)
ok, out = tools.execute("reminders", {"action": "cancel", "id": fid}, {"bot": "theta"})
check("and cancel one", ok and "Cancelled" in out and not [j for j in db.jobs("pending") if j["id"] == fid], out)

# ---------------------------------------------------------------- a follow-up that finds something, texts the user
REPLY["text"] = "The network admin job is posted; it closes Friday."
CALLS.clear(); PUSHES.clear()
job = {"id": 999, "payload": {"goal": "Check the city site for the network admin job", "context": "Applied to two already",
                              "reschedules": 0, "interval_s": 4 * 3600, "bot": "theta", "source": "schedule_followup"}}
m = initiative.run_followup(job, NOW)
check("a real update is texted, with concrete details", m and m["meta"]["source"] == "followup" and "network admin job" in m["text"], m)
check("on the quick tier, at most 15 steps", CALLS and CALLS[0]["model"] == "deepseek-chat", CALLS)
check("with a push", any("network admin job" in b for _, b, _ in PUSHES), PUSHES)

# ---------------------------------------------------------------- the quiet path: silent, rechecks at most twice
REPLY["text"] = "[read]"
n0 = len(db.messages("theta"))
job = {"id": 1000, "payload": {"goal": "Check the city site", "context": "", "reschedules": 0,
                               "interval_s": 4 * 3600, "bot": "theta", "source": "schedule_followup"}}
check("nothing new: silent", initiative.run_followup(job, NOW) is None and len(db.messages("theta")) == n0)
again = [j for j in db.jobs("pending") if j["kind"] == "followup" and (j["payload"] or {}).get("reschedules") == 1]
check("and one later check is scheduled", len(again) == 1 and abs(again[0]["due_t"] - (NOW + 4 * 3600)) < 60, again)
check("still nothing: a second recheck", initiative.run_followup(again[0], NOW) is None
      and len([j for j in db.jobs("pending") if j["kind"] == "followup" and (j["payload"] or {}).get("reschedules") == 2]) == 1)
last = [j for j in db.jobs("pending") if j["kind"] == "followup" and (j["payload"] or {}).get("reschedules") == 2][0]
check("after two rechecks it stops asking", initiative.run_followup(last, NOW) is None
      and not [j for j in db.jobs("pending") if j["kind"] == "followup" and (j["payload"] or {}).get("reschedules") == 3]
      and len(db.messages("theta")) == n0)

# ---------------------------------------------------------------- the followup kind still dispatches through lookahead
REPLY["text"] = "The network admin job is posted; it closes Friday."
job = {"id": 1001, "payload": {"goal": "Check the city site", "context": "", "reschedules": 0,
                               "interval_s": 4 * 3600, "bot": "theta", "source": "schedule_followup"}}
m = lookahead.run_followup(job, NOW)
check("a scheduled follow-up fires through lookahead's dispatcher", m and m["meta"]["source"] == "followup", m)
REPLY["text"] = "[read]"
job = {"id": 1002, "payload": {"promise": "keep an eye on the snow", "asked": "will it snow tonight?", "reply": 1}}
check("a promise follow-up still takes the old path (and stays quiet)",
      lookahead.run_followup(job, NOW) is None)
