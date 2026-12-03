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
    SEEN_CTX["msgs"] = msgs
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
check("one tool: the done summary still shows the count",
      "· 1 tool used" in done["summary"], done["summary"])
check("the steer queue drains into the turn",
      SEEN_CTX["steered"] == ["focus on the salary part"] and "focus on the salary part" in stored["content"], SEEN_CTX)
check("the workspace tools are forced into the active set",
      SEEN_CTX["recent_tools"] == ["workspace_read_file", "workspace_search", "workspace_save_artifact",
                                   "create_artifact", "update_artifact", "suggest_space_switch",
                                   "start_background_task"], SEEN_CTX)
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


def fake_start(bot, title, goal, max_steps=None, now=None, **kw):
    CAPTURED.update(bot=bot, title=title, goal=goal, **kw)
    return {"id": "b1", "title": title, "goal": goal, "state": "queued"}


bg_tasks.start = fake_start
rec = workspaces.run_artifact_background(ws["id"], a2["id"])
check("run-background hands off via bg_tasks.start",
      rec["id"] == "b1" and CAPTURED["bot"] == "theta" and CAPTURED["title"] == "Workspace: Cover Letter", CAPTURED)
check("the background goal carries the workspace id, artifact and manifest, and the save instruction",
      ws["id"] in CAPTURED["goal"] and "Cover Letter" in CAPTURED["goal"] and "Dear hiring manager, v2." in CAPTURED["goal"]
      and "Resume.pdf" in CAPTURED["goal"] and f"update_artifact with artifact_id={a2['id']}" in CAPTURED["goal"], CAPTURED["goal"])

# ---------------------------------------------------------------- scoped isolation: a workspace turn sees no global memory or main-chat summary
db.set_memory("GLOBALFACT-7X9 allergic to peanuts")
db.set_summary("theta", "MAINSUMMARY-7X9 about the old main-chat holiday plans", 0)
db.set_setting("profile", {"nickname": "CalebScope"})
tsc = workspaces.create_thread(ws["id"], title="scoped check")
EVENTS.clear()
workspaces.run_workspace_turn(ws, tsc, "revise the letter", lambda e, d: EVENTS.append((e, d)),
                              effort="Fast", runner=fake_runner)
scoped_text = "\n".join((m.get("content") or "") for m in SEEN_CTX.get("msgs") or [])
check("scoped turn keeps the workspace instructions and manifest",
      "Be concise." in scoped_text and "Resume.pdf" in scoped_text, scoped_text)
check("scoped turn keeps the thin account profile", "Call them CalebScope." in scoped_text, scoped_text)
check("scoped turn sees no global memory fact", "GLOBALFACT-7X9" not in scoped_text, scoped_text)
check("scoped turn sees no main-chat summary", "MAINSUMMARY-7X9" not in scoped_text, scoped_text)

# ---------------------------------------------------------------- create_artifact / update_artifact versioning
ok, out = tools.execute("create_artifact",
                        {"workspace": ws["id"], "thread": t["id"], "title": "Spec",
                         "kind": "markdown", "content": "spec v1", "summary": "First draft."},
                        {"bot": "theta"})
check("create_artifact makes v1", ok and "Created Spec v1" in out and "First draft." in out, out)
specs = [a for a in workspaces.artifacts(ws["id"], t["id"]) if a["title"] == "Spec"]
check("create_artifact stored v1", len(specs) == 1 and specs[0]["version"] == 1, specs)
ok, out = tools.execute("update_artifact",
                        {"workspace": ws["id"], "artifact_id": specs[0]["id"],
                         "content": "spec v2", "change_note": "Tightened the intro."},
                        {"bot": "theta"})
check("update_artifact makes v2 with the change note",
      ok and "Updated Spec to v2" in out and "Tightened the intro." in out, out)
specs = [a for a in workspaces.artifacts(ws["id"], t["id"]) if a["title"] == "Spec"]
check("update_artifact stored v2 with the same title and the note",
      [a["version"] for a in specs] == [1, 2] and specs[1]["change_note"] == "Tightened the intro."
      and specs[1]["content"] == "spec v2", specs)
ok, out = tools.execute("create_artifact",
                        {"workspace": ws["id"], "thread": t["id"], "title": "Bad",
                         "kind": "pdf", "content": "x"}, {"bot": "theta"})
check("create_artifact rejects a kind outside markdown|code|html|table", not ok and "kind must be" in out, out)
ok, out = tools.execute("update_artifact",
                        {"workspace": ws["id"], "artifact_id": 999999, "content": "x"}, {"bot": "theta"})
check("update_artifact rejects an unknown artifact", not ok and "no such artifact" in out, out)

# ---------------------------------------------------------------- suggest_space_switch + handoff packets
hctx = {"bot": "theta", "workspace_id": ws["id"], "thread_id": t["id"], "cards": []}
ok, out = tools.execute("suggest_space_switch",
                        {"target": "workspace", "workspace_name": "Trip Plan",
                         "reason": "a multi-version itinerary",
                         "handoff_goal": "Draft a 3-day Denver itinerary",
                         "context_notes": "Prefers remote roles."},
                        hctx)
hcard = next((c for c in hctx["cards"] if c.get("type") == "handoff"), None)
check("suggest_space_switch shows a handoff card, not the work itself",
      ok and "don't create the workspace yourself" in out and hcard is not None, out)
packet = workspaces.get_handoff_packet((hcard or {}).get("packet_id")) if hcard else None
check("suggest_space_switch leaves a pending packet",
      packet is not None and packet["status"] == "pending" and packet["target"] == "workspace"
      and packet["source"] == "workspace" and packet["source_workspace_id"] == ws["id"], packet)
res = workspaces.accept_handoff_packet(packet["id"])
check("accepting the packet creates the workspace and a seeded thread",
      res["target"] == "workspace" and workspaces._get_ws(res["workspace_id"])["name"] == "Trip Plan"
      and workspaces.thread_messages(res["thread_id"])[0]["content"].startswith("Draft a 3-day Denver itinerary"),
      res)
res2 = workspaces.accept_handoff_packet(packet["id"])
check("accepting twice returns the stored result with already=True",
      res2.get("already") is True and res2["workspace_id"] == res["workspace_id"], res2)
try:
    workspaces.accept_handoff_packet("nope1234")
    check("accepting a missing packet raises ToolError", False)
except Exception as e:
    check("accepting a missing packet raises ToolError", "no such handoff packet" in str(e), str(e))
chat_ctx = {"bot": "theta", "cards": []}
ok, out = tools.execute("suggest_space_switch",
                        {"target": "chat", "handoff_goal": "Sort out my calendar"}, chat_ctx)
chat_card = next((c for c in chat_ctx["cards"] if c.get("type") == "handoff"), None)
chat_packet = workspaces.get_handoff_packet((chat_card or {}).get("packet_id")) if chat_card else None
check("suggest_space_switch from Main Chat sources the packet as chat",
      ok and chat_packet is not None and chat_packet["source"] == "chat", chat_packet)
chat_res = workspaces.accept_handoff_packet(chat_packet["id"])
check("accepting a chat packet returns the seed text, no workspace",
      chat_res["target"] == "chat" and chat_res["seed_text"] == "Sort out my calendar", chat_res)

# ---------------------------------------------------------------- done summary hides zero tools
def quiet_runner(route, msgs, emit, info, ctx, on_note=None, on_update=None, max_steps=16, max_tokens=2400):
    emit("delta", {"text": "Plain answer."})
    return "Plain answer."


tq = workspaces.create_thread(ws["id"], title="quiet")
EVENTS.clear()
workspaces.run_workspace_turn(ws, tq, "just answer", lambda e, d: EVENTS.append((e, d)), runner=quiet_runner)
qdone = EVENTS[-1][1]
check("no tools: the done summary hides the count",
      qdone["summary"].startswith("Thought for ") and "0 tools used" not in qdone["summary"]
      and "tools used" not in qdone["summary"] and qdone.get("cards") == [], qdone)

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
w0 = next(w for w in body["workspaces"] if w["id"] == ws["id"])
check("GET /api/workspaces carries per-workspace counts",
      w0["files"] == 2 and isinstance(w0["artifacts"], int) and w0["artifacts"] >= 2
      and isinstance(w0["threads"], int) and w0["threads"] >= 1, w0)
pkt = workspaces.create_handoff_packet("chat", handoff_goal="Route check goal")
s, body = call("/api/workspaces/handoff/accept", "POST", {"packet_id": pkt["id"]})
check("POST handoff/accept carries the packet out",
      s.startswith("200") and body["target"] == "chat" and body["seed_text"] == "Route check goal", body)
s, body = call("/api/workspaces/handoff/accept", "POST", {"packet_id": "nope1234"})
check("POST handoff/accept is 404 for a missing packet", s.startswith("404"), s)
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

# ---------------------------------------------------------------- thread continuity and "+"
# The app opens a workspace with no thread, so its first send has no thread_id and the server makes one. The "user"
# echo must carry that id back, or the app's next message starts yet another thread with no history (owner, Dec 3).
wn = workspaces.create_workspace(workspaces.NEW_NAME)
tn = workspaces.create_thread(wn["id"], title="what if I save 80 a month")
EVENTS.clear()
workspaces.run_workspace_turn(wn, tn, "What if I save $80 a month at 4% for 20 years?", lambda e, d: EVENTS.append((e, d)),
                              runner=fake_runner)
echo = [d for e, d in EVENTS if e == "user"][0]
check("the user echo carries the thread id", echo.get("thread_id") == tn["id"], echo)
check("a new workspace is named by its first message",
      workspaces._get_ws(wn["id"])["name"] == "What if I save $80 a month at 4% for 20" and echo.get("workspace_name") ==
      workspaces._get_ws(wn["id"])["name"], (workspaces._get_ws(wn["id"]), echo))
EVENTS.clear()
workspaces.run_workspace_turn(workspaces._get_ws(wn["id"]), tn, "and at 7%?", lambda e, d: EVENTS.append((e, d)), runner=fake_runner)
check("the second message in the thread sees the first as history",
      any("$80 a month" in str(m.get("content")) for m in SEEN_CTX["msgs"]), SEEN_CTX["msgs"][-3:])
check("a named workspace keeps its name", workspaces._get_ws(wn["id"])["name"].startswith("What if I save"))

workspaces.delete_workspace(ws2["id"])
check("delete removes the workspace", workspaces._get_ws(ws2["id"]) is None)
check("its files are gone from the manifest too", "Trip" not in [w["name"] for w in workspaces.list_workspaces()])

if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all workspace tests passed")
