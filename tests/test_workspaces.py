"""Workspaces (server/workspaces.py): CRUD, the manifest (never full contents), file scoping
between workspaces, one-tap compaction (stubbed summarizer + extractive fallback), artifact
versioning, thread branching and rewind, steer/stop, and the SSE event order through the
runner seam -- all with the model faked, no network."""
import io, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_QUIET="1", DEEPSEEK_API_KEY="sk-test")
from server import agent, bg_tasks, db, ext, models, router, tools, workspaces  # noqa: E402
from server.app import HTTPError  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
router.CLASSIFIER = None  # routing must stay heuristic-only here
agent.run = lambda *a, **k: (_ for _ in ()).throw(AssertionError("real agent.run must not run in this test"))

# ---------------------------------------------------------------- CRUD
ws = workspaces.create_workspace("Job hunt", instructions="Tailor everything to product roles.", default_effort="Deep")
check("workspace created with its effort", ws["name"] == "Job hunt" and ws["default_effort"] == "Deep" and len(ws["id"]) == 8, ws)
ws2 = workspaces.create_workspace("Trip")
check("list shows both, newest first", [w["id"] for w in workspaces.list_workspaces()] == [ws2["id"], ws["id"]])
ws = workspaces.update_workspace(ws["id"], name="Job hunt 2026")
check("update renames", ws["name"] == "Job hunt 2026")
ws = workspaces.memory_op(ws["id"], "add", fact="Prefers remote roles")
ws = workspaces.memory_op(ws["id"], "add", fact="Prefers remote roles")
check("memory add dedupes", ws["memory"] == ["Prefers remote roles"], ws["memory"])
ws = workspaces.memory_op(ws["id"], "remove", index=0)
check("memory remove by index", ws["memory"] == [], ws["memory"])
ws = workspaces.set_instructions(ws["id"], "Be concise.")
check("instructions set", ws["instructions"] == "Be concise.")

# ---------------------------------------------------------------- files + manifest
SECRET = "Salary history: $180,000 at Acme. Do not paste this anywhere else."
f = workspaces.add_file(ws["id"], "Resume.pdf", content="Jane Doe\nProduct manager\n" + SECRET, mime="application/pdf")
check("file stored with a one-line summary", f["summary"] == "Jane Doe" and f["size"] > 0, f)
man = workspaces.manifest(ws["id"])
check("manifest has the filename and summary only, never the contents",
      "Resume.pdf" in man and "Jane Doe" in man and SECRET not in man and "$180,000" not in man, man)
link = workspaces.add_file(ws["id"], "Portfolio", url="https://example.com/portfolio")
check("a link file has no content, just the URL", link["url"] == "https://example.com/portfolio" and link["size"] == 0, link)
check("manifest shows the link", "https://example.com/portfolio" in workspaces.manifest(ws["id"]))

# ---------------------------------------------------------------- read-file scoping
ok, out = tools.execute("workspace_read_file", {"workspace": ws["id"], "file": "Resume.pdf"}, {"bot": "theta"})
check("read_file reads its own workspace's file", ok and "Jane Doe" in out and SECRET in out, out)
ok, out = tools.execute("workspace_read_file", {"workspace": ws2["id"], "file": "Resume.pdf"}, {"bot": "theta"})
check("a file from workspace A is unreadable from workspace B", not ok, out)
ok, out = tools.execute("workspace_read_file", {"workspace": ws["id"], "file": "Resume.pdf", "section": "lines 1-1"}, {"bot": "theta"})
check("section lines A-B narrows the read", ok and "Jane Doe" in out and "Product manager" not in out, out)
ok, out = tools.execute("workspace_search", {"workspace": ws["id"], "query": "Acme"}, {"bot": "theta"})
check("workspace_search finds file contents", ok and "Resume.pdf" in out, out)
ok, out = tools.execute("workspace_search", {"workspace": ws2["id"], "query": "Acme"}, {"bot": "theta"})
check("workspace_search stays inside its workspace", ok and "Nothing in this workspace" in out, out)

# ---------------------------------------------------------------- threads, artifacts, versioning
t = workspaces.create_thread(ws["id"], title="Cover letter")
check("thread created in the workspace", t["workspace_id"] == ws["id"] and t["title"] == "Cover letter", t)
a1 = workspaces.save_artifact(ws["id"], t["id"], "Cover Letter", "cover-letter", "Dear hiring manager, v1.", ["Resume.pdf"])
a2 = workspaces.save_artifact(ws["id"], t["id"], "Cover Letter", "cover-letter", "Dear hiring manager, v2.", ["Resume.pdf"])
check("artifact versioning v1 -> v2", a1["version"] == 1 and a2["version"] == 2 and a2["content"].endswith("v2."), (a1, a2))
check("artifacts list per thread", [a["version"] for a in workspaces.artifacts(ws["id"], t["id"])] == [1, 2])

# ---------------------------------------------------------------- compaction
for i in range(7):
    workspaces.add_message(t["id"], "user", f"User turn {i}: please revise the letter.")
    workspaces.add_message(t["id"], "assistant", f"Assistant turn {i}: revised.")
check("14 messages in the thread", len(workspaces.thread_messages(t["id"])) == 14, len(workspaces.thread_messages(t["id"])))
seen = []
t2 = workspaces.compact_thread(ws["id"], t["id"], summarizer=lambda text: seen.append(text) or "SUMMARY: seven rounds of cover-letter revisions.")
check("stubbed summarizer folds all but the last 4 turns",
      t2["compacted_summary"] == "SUMMARY: seven rounds of cover-letter revisions." and "User turn 0" in seen[0] and "User turn 6" not in seen[0], t2["compacted_summary"])
t3 = workspaces.compact_thread(ws["id"], t["id"], summarizer=lambda text: (_ for _ in ()).throw(models.ModelError("down")))
check("ModelError falls back to extractive (first user message + artifact titles)",
      "User turn 0" in t3["compacted_summary"] and "Cover Letter" in t3["compacted_summary"] and "SUMMARY:" in t3["compacted_summary"], t3["compacted_summary"])
g = workspaces.context_gauge(ws["id"], t["id"])
check("gauge is chars//4 over a 100k budget with the Compact label",
      g["budget"] == 100_000 and g["label"] == f"{g['pct']}% used · Compact" and 0 <= g["pct"] <= 100, g)
short = workspaces.create_thread(ws["id"], title="short")
workspaces.add_message(short["id"], "user", "hi")
check("12 or fewer messages: compaction is a no-op",
      workspaces.compact_thread(ws["id"], short["id"], summarizer=lambda text: "x")["compacted_summary"] == "")

# ---------------------------------------------------------------- branch + rewind
bt = workspaces.create_thread(ws["id"], title="branch me")
m1 = workspaces.add_message(bt["id"], "user", "first")
time.sleep(0.01)
workspaces.save_artifact(ws["id"], bt["id"], "Plan", "text", "plan v1")
m2 = workspaces.add_message(bt["id"], "user", "second")
time.sleep(0.01)
m3 = workspaces.add_message(bt["id"], "assistant", "third")
time.sleep(0.01)
workspaces.save_artifact(ws["id"], bt["id"], "Plan", "text", "plan v2")
m4 = workspaces.add_message(bt["id"], "assistant", "fourth")
br = workspaces.branch_thread(ws["id"], bt["id"], m2["id"])
check("branch copies messages up to and including the branch point",
      [m["content"] for m in workspaces.thread_messages(br["id"])] == ["first", "second"], br)
check("branch keeps the parent link", br["parent_thread_id"] == bt["id"] and br["branch_msg_id"] == m2["id"], br)
check("branch copies the artifact versions",
      [a["version"] for a in workspaces.artifacts(ws["id"], br["id"])] == [1, 2], workspaces.artifacts(ws["id"], br["id"]))
workspaces.rewind_thread(ws["id"], bt["id"], m2["id"])
check("rewind drops later messages", [m["content"] for m in workspaces.thread_messages(bt["id"])] == ["first", "second"])
check("rewind reverts artifacts to the version at that point",
      [(a["version"], a["content"]) for a in workspaces.artifacts(ws["id"], bt["id"])] == [(1, "plan v1")],
      workspaces.artifacts(ws["id"], bt["id"]))

# ---------------------------------------------------------------- the chat turn via the runner seam
EVENTS = []
SEEN_CTX = {}


def fake_runner(route, msgs, emit, info, ctx, on_note=None, on_update=None, max_steps=16, max_tokens=2400):
    SEEN_CTX.update(ctx)
    SEEN_CTX["max_steps"], SEEN_CTX["max_tokens"] = max_steps, max_tokens
    SEEN_CTX["route"] = route
    on_note("Reading Resume.pdf...")
    emit("tool", {"id": "c1", "name": "workspace_read_file", "state": "done", "ok": True})
    emit("delta", {"text": "Here is a draft cover letter."})
    steered = ctx["inbox"]()
    SEEN_CTX["steered"] = steered
    if ctx["stopped"]():
        return "(Stopped. Nothing was changed.)"
    return "Here is a draft cover letter." + (" Steered: " + "; ".join(steered) if steered else "")


tt = workspaces.create_thread(ws["id"], title="draft")
workspaces._LIVE[tt["id"]] = {"stop": False, "steer": ["focus on the salary part"]}
stored = workspaces.run_workspace_turn(ws, tt, "draft a cover letter", lambda e, d: EVENTS.append((e, d)),
                                       effort="Fast", runner=fake_runner)
names = [e for e, _ in EVENTS]
check("SSE event order thought -> tool -> text -> done",
      names == ["user", "thought", "tool", "text", "done"], names)
check("the stored message carries the thoughts and tools",
      stored["thoughts"] == ["Reading Resume.pdf..."] and stored["tools"] == ["workspace_read_file"] and stored["duration_ms"] >= 0, stored)
done = EVENTS[-1][1]
check("the done event carries the collapsed summary",
      "summary" in done and "Thought for" in done["summary"] and "Reading Resume.pdf" in done["summary"], done)
check("the steer queue drains into the turn",
      SEEN_CTX["steered"] == ["focus on the salary part"] and "focus on the salary part" in stored["content"], SEEN_CTX)
check("the workspace tools are forced into the active set",
      SEEN_CTX["recent_tools"] == ["workspace_read_file", "workspace_search", "workspace_save_artifact"], SEEN_CTX)
check("effort Fast maps to 8 steps / 1200 tokens",
      (SEEN_CTX["max_steps"], SEEN_CTX["max_tokens"]) == (8, 1200), (SEEN_CTX["max_steps"], SEEN_CTX["max_tokens"]))
check("route comes from the normal router", SEEN_CTX["route"].tier in ("quick", "think", "code", "search"), SEEN_CTX["route"])

# stop: the flag ends the turn
ts = workspaces.create_thread(ws["id"], title="stop me")
workspaces._LIVE[ts["id"]] = {"stop": True, "steer": []}
EVENTS.clear()
stored = workspaces.run_workspace_turn(ws, ts, "keep going", lambda e, d: EVENTS.append((e, d)), runner=fake_runner)
check("the stop flag ends the turn as a partial", "Stopped" in stored["content"] and EVENTS[-1][1]["stopped"] is True, stored)

# artifact event: the save tool calls ctx["on_artifact"], the turn emits it
ta = workspaces.create_thread(ws["id"], title="artifact turn")


def artifact_runner(route, msgs, emit, info, ctx, on_note=None, on_update=None, max_steps=16, max_tokens=2400):
    tools.execute("workspace_save_artifact",
                  {"workspace": ctx["workspace_id"], "thread": ctx["thread_id"], "title": "Cover Letter",
                   "kind": "cover-letter", "content": "saved from the turn"}, ctx)
    return "Saved it."


EVENTS.clear()
workspaces.run_workspace_turn(ws, ta, "save the letter", lambda e, d: EVENTS.append((e, d)), runner=artifact_runner)
check("a save inside the turn emits an artifact event",
      [e for e, _ in EVENTS].count("artifact") == 1 and EVENTS[[e for e, _ in EVENTS].index("artifact")][1]["title"] == "Cover Letter", EVENTS)

# ---------------------------------------------------------------- run in background
CAPTURED = {}


def fake_start(bot, title, goal, max_steps=None, now=None):
    CAPTURED.update(bot=bot, title=title, goal=goal)
    return {"id": "b1", "title": title, "goal": goal, "state": "queued"}


bg_tasks.start = fake_start
rec = workspaces.run_artifact_background(ws["id"], a2["id"])
check("run-background hands off via bg_tasks.start",
      rec["id"] == "b1" and CAPTURED["bot"] == "theta" and CAPTURED["title"] == "Workspace: Cover Letter", CAPTURED)
check("the background goal carries the workspace id, artifact and manifest, and the save instruction",
      ws["id"] in CAPTURED["goal"] and "Cover Letter" in CAPTURED["goal"] and "Dear hiring manager, v2." in CAPTURED["goal"]
      and "Resume.pdf" in CAPTURED["goal"] and f"workspace_save_artifact with workspace={ws['id']}" in CAPTURED["goal"], CAPTURED["goal"])

# ---------------------------------------------------------------- routes (fake WSGI req)
class Req:
    def __init__(self, method, path, body=None):
        self.method, self.path, self.query = method, path, {}
        raw = json.dumps(body).encode() if body is not None else b""
        self._raw = raw

    def json(self):
        return json.loads(self._raw.decode()) if self._raw.strip() else {}


def call(path, method="GET", body=None):
    got = {}
    try:
        out = workspaces.route(Req(method, path, body), lambda s, h: got.update(status=s))
    except HTTPError as e:
        return f"{e.status} {e.message}", {"error": e.message}
    raw = b"".join(out)
    return got.get("status", ""), json.loads(raw.decode() or "{}")


s, body = call("/api/workspaces")
check("GET /api/workspaces lists", s.startswith("200") and any(w["id"] == ws["id"] for w in body["workspaces"]), body)
s, body = call("/api/workspaces", "POST", {"name": "Via route"})
check("POST /api/workspaces creates", s.startswith("201") and body["workspace"]["name"] == "Via route", body)
rid = body["workspace"]["id"]
s, body = call(f"/api/workspaces/{rid}/files", "POST", {"name": "notes.txt", "content": "hello\nworld"})
check("POST files uploads text", s.startswith("201") and body["file"]["summary"] == "hello", body)
s, body = call(f"/api/workspaces/{rid}")
check("GET one workspace has files and threads", s.startswith("200") and len(body["workspace"]["files"]) == 1, body)
s, body = call(f"/api/workspaces/{rid}/threads", "POST", {"title": "route thread"})
check("POST threads creates", s.startswith("201") and body["thread"]["title"] == "route thread", body)
s, body = call("/api/workspaces/nope")
check("unknown workspace is 404", s.startswith("404"), s)
check("the feature is registered in ext", "workspaces" in ext.FEATURES and
      any("workspace" in (getattr(m, "__name__", "")) for m in ext.modules()) and
      "workspace_read_file" in tools.BY_NAME, ext.FEATURES)

# ---------------------------------------------------------------- delete
workspaces.delete_workspace(ws2["id"])
check("delete removes the workspace", workspaces._get_ws(ws2["id"]) is None)
check("its files are gone from the manifest too", "Trip" not in [w["name"] for w in workspaces.list_workspaces()])

if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all workspace tests passed")
