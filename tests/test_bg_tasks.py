"""Detached background tasks (server/bg_tasks.py): start_background_task creates the job and answers at once; the
runner runs a full agent turn (45 steps, 10 minutes, every tool) and posts the result with a push; it is always
tainted, so a send call becomes a pending approval card, never an auto-send; the step cap, the shared daily budget
and the 3-at-a-time limit hold; GET /api/tasks/active lists running tasks and pending follow-ups. The model is faked."""
import io, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_INITIATIVE="1", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(),
                  DEEPSEEK_API_KEY="sk-test")
from server import app, bg_tasks, db, ext, home, models, push, router, subagents, tools, workers


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else b""
    path, _, qs = path.partition("?")
    env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": qs, "CONTENT_LENGTH": str(len(data)),
           "CONTENT_TYPE": "application/json", "wsgi.input": io.BytesIO(data), "HTTP_X_PROTOS_KEY": "k"}
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


def wait(pred, s=10):
    end = time.time() + s
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


db.init()
ext.reset(); tools._ext_reset(); tools._ext()
router.CLASSIFIER = None
CALLS, MODE, PUSHES = [], {"mode": "done"}, []
push.notify = lambda title, body, url="/", urgent=False, now=None: PUSHES.append((title, body, url)) or 1


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    CALLS.append({"provider": provider, "model": model, "tools": [t["name"] for t in (tools_ or [])]})
    usage = {"tokens_in": 2000, "tokens_out": 100, "cache_read": 0, "cache_write": 0}
    if MODE["mode"] == "loop":  # keeps working: one more search every step
        return {"text": "", "tool_calls": [{"id": f"s{len(CALLS)}", "name": "history_search", "args": {"query": "x"}}],
                "reasoning": "", "usage": usage}
    if MODE["mode"] == "send":
        if len(CALLS) == 1:
            return {"text": "", "tool_calls": [{"id": "c1", "name": "send_email_draft",
                                                "args": {"to": "sam@example.com", "subject": "Roles",
                                                         "body": "Here are the roles."}}], "usage": usage}
        return {"text": "Done — the email is waiting for your OK.", "tool_calls": [], "usage": usage}
    if on_text:
        on_text("Found three roles: A, B and C.")
    return {"text": "Found three roles: A, B and C.", "tool_calls": [], "reasoning": "", "usage": usage}


models.call = fake_call

# ---------------------------------------------------------------- the budget is shared, and bigger
check("the daily background budget is twenty-five cents by default", abs(workers.cap() - 0.25) < 1e-9)
check("the research helpers draw on the same pool", abs(subagents.daily_cap() - 0.25) < 1e-9)
os.environ["PROTOS_BG_MAX_STEPS"] = "10"
check("PROTOS_BG_MAX_STEPS sets the default step cap", bg_tasks.bg_max_steps() == 10)
del os.environ["PROTOS_BG_MAX_STEPS"]
check("without it the default is 45", bg_tasks.bg_max_steps() == 45)

# ---------------------------------------------------------------- spawning answers at once
ok, out = tools.execute("start_background_task", {"title": "Scan roles", "goal": "Find 3 remote roles"}, {"bot": "theta"})
check("the tool answers at once with a short confirmation", ok and "background" in out and "text you when it's done" in out, out)
jobs = [j for j in db.jobs("pending") if j["kind"] == "bg_task"]
check("it created a bg_task job, due now", len(jobs) == 1 and jobs[0]["due_t"] <= time.time() + 1, jobs)
rec = bg_tasks.all_tasks()[0]
check("and a record, queued", rec["state"] == "queued" and rec["title"] == "Scan roles" and rec["max_steps"] == 45, rec)
ok, out = tools.execute("start_background_task", {"title": "Too many steps", "goal": "x", "max_steps": 99}, {"bot": "theta"})
check("max_steps is capped at 60", ok and bg_tasks.all_tasks()[0]["max_steps"] == 60, bg_tasks.all_tasks()[0])
ok, out = tools.execute("start_background_task", {"title": "Nested", "goal": "x"}, {"bot": "theta", "background": True})
check("a background task can't start more background tasks", not ok and "can't start more" in out, out)

# ---------------------------------------------------------------- the detached thread runs it and posts the result
CALLS.clear(); PUSHES.clear()
MODE["mode"] = "done"
handler = ext.job_handler("bg_task")
check("bg_task is registered through ext", callable(handler), handler)
handler(jobs[0], time.time())
check("the job handler returns at once (the thread does the work)",
      wait(lambda: any(m["meta"].get("source") == "bg_task" for m in db.messages("theta"))))
m = [m for m in db.messages("theta") if m["meta"].get("source") == "bg_task"][-1]
check("the result is a proactive message in Theta's chat", m["meta"]["proactive"] and m["meta"]["task_title"] == "Scan roles"
      and "Found three roles" in m["text"], m)
check("with a push", any("Scan roles" in b for _, b, _ in PUSHES), PUSHES)
check("and the record is done, with its cost", bg_tasks._find(rec["id"])["state"] == "done"
      and bg_tasks._find(rec["id"])["cost"] > 0, bg_tasks._find(rec["id"]))
check("paid from the shared budget", subagents.spent_today() > 0)

# ---------------------------------------------------------------- the step cap holds
CALLS.clear()
jid = db.add_job(time.time(), "bg_task", {"task_id": "bcap1", "title": "Loops", "goal": "keep going", "max_steps": 3, "bot": "theta"})
MODE["mode"] = "loop"
bg_tasks.run_task({"id": jid, "payload": {"task_id": "bcap1", "title": "Loops", "goal": "keep going", "max_steps": 3, "bot": "theta"}})
check("a looping task stops at its step cap", len(CALLS) == 3, len(CALLS))
check("and still posts something, instead of vanishing", any(m["meta"].get("task_title") == "Loops" for m in db.messages("theta")))
MODE["mode"] = "done"

# ---------------------------------------------------------------- always tainted: a send becomes an approval card
CALLS.clear()
jid = db.add_job(time.time(), "bg_task", {"task_id": "bsend1", "title": "Email Sam", "goal": "email Sam the roles", "max_steps": 10, "bot": "theta"})
MODE["mode"] = "send"
bg_tasks.run_task({"id": jid, "payload": {"task_id": "bsend1", "title": "Email Sam", "goal": "email Sam the roles", "max_steps": 10, "bot": "theta"}})
pend = db.approvals("pending")
check("the send did not auto-run: it waits as a pending approval card",
      len(pend) == 1 and pend[0]["action"]["tool"] == "send_email_draft", pend)
m = [m for m in db.messages("theta") if m["meta"].get("task_title") == "Email Sam"][-1]
check("the approval is attached to the result message", m["meta"].get("approvals") == [pend[0]["id"]]
      and any(c.get("type") == "approval" for c in m["meta"].get("cards") or []), m["meta"])
MODE["mode"] = "done"

# ---------------------------------------------------------------- the budget and the 3-at-a-time limit
db.set_setting("subagent_daily_usd", subagents.spent_today())
ok, out = tools.execute("start_background_task", {"title": "No budget", "goal": "x"}, {"bot": "theta"})
check("once the day's budget is used up, it refuses instead of starting", not ok and "budget" in out, out)
db.set_setting("subagent_daily_usd", 0.25)
db.set_setting("bg_tasks", [{"id": f"br{i}", "bot": "theta", "title": f"Running {i}", "goal": "x", "max_steps": 45,
                            "state": "running", "started": int(time.time()), "ended": None, "cost": 0.0, "steps": 0,
                            "message": None} for i in range(3)])
ok, out = tools.execute("start_background_task", {"title": "A fourth", "goal": "x"}, {"bot": "theta"})
check("at most 3 background tasks run at once", not ok and "already running" in out, out)
check("Home shows what's running", any(c["kind"] == "task" for c in home.stack()), home.stack())
db.set_setting("bg_tasks", [])

# ---------------------------------------------------------------- GET /api/tasks/active
ok, out = tools.execute("start_background_task", {"title": "Scan roles", "goal": "Find 3 remote roles"}, {"bot": "theta"})
check("a fresh task is queued for the route check", ok, out)
db.add_job(time.time() + 3600, "followup", {"goal": "Check the city site", "reschedules": 0, "source": "schedule_followup"})
s, j = call("GET", "/api/tasks/active")
check("GET /api/tasks/active lists running tasks, pending follow-ups and the budget",
      s == 200 and any(t["title"] == "Scan roles" for t in j["tasks"])
      and any(f["goal"] == "Check the city site" for f in j["followups"])
      and abs(j["cap_usd"] - 0.25) < 1e-9 and j["left_usd"] <= j["cap_usd"], j)

# ---------------------------------------------------------------- Workspace -> Primary Chat ping
from server import workspaces
_ping_ws = workspaces.create_workspace("Job hunt")
_ping_t = workspaces.create_thread(_ping_ws["id"], title="Cover letter")
_ping_a1 = workspaces.save_artifact(_ping_ws["id"], _ping_t["id"], "Cover Letter", "markdown", "v1")
_ping_payload = {"task_id": "bping1", "ping_chat": True, "workspace_id": _ping_ws["id"],
                 "artifact_id": _ping_a1["id"]}
_n_ping_before = len([m for m in db.messages("theta") if (m.get("meta") or {}).get("source") == "workspace_ping"])
check("no ping when the run saved no new version",
      bg_tasks._maybe_ping_chat(_ping_payload, "Workspace: Cover Letter") is None
      and len([m for m in db.messages("theta") if (m.get("meta") or {}).get("source") == "workspace_ping"]) == _n_ping_before)
_ping_a2 = workspaces.save_artifact(_ping_ws["id"], _ping_t["id"], "Cover Letter", "markdown", "v2")
_ping = bg_tasks._maybe_ping_chat(_ping_payload, "Workspace: Cover Letter")
check("a new version pings Primary Chat, concisely, with the artifact card attached",
      _ping is not None and "Cover Letter" in _ping["text"] and "v2" in _ping["text"]
      and _ping["meta"].get("source") == "workspace_ping"
      and _ping["meta"].get("artifact_id") == _ping_a2["id"]
      and _ping["meta"].get("workspace_id") == _ping_ws["id"]
      and any(c.get("type") == "artifact" and c.get("version") == 2 for c in _ping["meta"].get("cards") or []),
      _ping)
check("the ping is off by default for a global artifact (no workspace)",
      bg_tasks._maybe_ping_chat({"task_id": "bping2", "workspace_id": "", "artifact_id": _ping_a1["id"]},
                                "Cover Letter") is None)
check("ping_chat: false opts out even for a workspace artifact",
      bg_tasks._maybe_ping_chat(dict(_ping_payload, ping_chat=False), "Workspace: Cover Letter") is None)
check("no ping for an artifact the run never touched",
      bg_tasks._maybe_ping_chat(dict(_ping_payload, artifact_id=999999), "Workspace: Cover Letter") is None)
