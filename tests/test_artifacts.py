"""Artifacts first-class across ALL agents (server/workspaces.py, section 4): create_artifact /
update_artifact from Main Chat (global, no workspace), Workspace (hook) and Background Worker
contexts; the global list for the Projects > Artifacts tab (GET /api/artifacts); and workspace
rename (PATCH/POST) + delete routes. Stdlib-only, model faked, no network."""
import io, json, os, sys, tempfile
sys.dont_write_bytecode = True
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_QUIET="1", DEEPSEEK_API_KEY="sk-test")
from server import bg_tasks, db, ext, tools, workspaces  # noqa: E402
from server.app import HTTPError  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()

ws = workspaces.create_workspace("Job hunt")
t = workspaces.create_thread(ws["id"], title="Cover letter")
scoped = workspaces.save_artifact(ws["id"], t["id"], "Scoped Spec", "markdown", "scoped v1")

# ---------------------------------------------------------------- Main Chat: global artifacts, no workspace
main_ctx = {"bot": "theta"}  # a Primary Chat turn: no workspace_id, no thread_id, no on_artifact hook
ok, out = tools.execute("create_artifact",
                        {"title": "Cover Letter", "kind": "markdown",
                         "content": "Dear hiring manager, v1.", "summary": "First draft for Acme."},
                        main_ctx)
check("Main Chat create_artifact makes a global v1 without a workspace",
      ok and "Created Cover Letter v1" in out and "global artifact" in out, out)
card = next((c for c in main_ctx.get("cards") or [] if c.get("type") == "artifact"), None)
check("Main Chat create_artifact attaches an artifact card to the reply",
      card is not None and card["title"] == "Cover Letter" and card["version"] == 1
      and card["content"] == "Dear hiring manager, v1." and card["workspace_id"] == ""
      and card.get("summary") == "First draft for Acme.", card)
glob = [a for a in workspaces.list_artifacts() if a["title"] == "Cover Letter"]
check("the global artifact is versioned in workspace_artifacts with an empty workspace_id",
      len(glob) == 1 and glob[0]["version"] == 1 and glob[0]["workspace_id"] == ""
      and glob[0]["thread_id"] == "" and glob[0]["workspace_name"] is None, glob)
gid = glob[0]["id"]

ok, out = tools.execute("update_artifact",
                        {"artifact_id": gid, "content": "Dear hiring manager, v2.",
                         "change_note": "Tightened the opening."},
                        main_ctx)
check("Main Chat update_artifact makes a global v2 with the change note",
      ok and "Updated Cover Letter to v2" in out and "Tightened the opening." in out, out)
glob = [a for a in workspaces.list_artifacts(title="Cover Letter")]
check("global versions stay per title",
      [a["version"] for a in glob] == [2, 1] and glob[0]["change_note"] == "Tightened the opening.", glob)
card2 = [c for c in main_ctx.get("cards") or [] if c.get("type") == "artifact"]
check("the update attaches a second artifact card (v2)",
      len(card2) == 2 and card2[1]["version"] == 2, card2)

ok, out = tools.execute("update_artifact",
                        {"artifact_id": scoped["id"], "content": "hijack"}, {"bot": "theta"})
check("a global update cannot touch a workspace artifact (scoping holds)",
      not ok and "no such global artifact" in out, out)
ok, out = tools.execute("update_artifact",
                        {"workspace": ws["id"], "artifact_id": gid, "content": "hijack"},
                        {"bot": "theta"})
check("a workspace-scoped update cannot touch a global artifact either",
      not ok and "no such artifact in this workspace" in out, out)
ok, out = tools.execute("create_artifact",
                        {"title": "Bad", "kind": "pdf", "content": "x"}, {"bot": "theta"})
check("global create_artifact still rejects a bad kind", not ok and "kind must be" in out, out)
ok, out = tools.execute("update_artifact", {"artifact_id": 999999, "content": "x"}, {"bot": "theta"})
check("global update_artifact rejects an unknown artifact", not ok and "no such global artifact" in out, out)

# ---------------------------------------------------------------- Workspace: the hook path is unchanged
hook_seen = []
ws_ctx = {"bot": "theta", "workspace_id": ws["id"], "thread_id": t["id"],
          "on_artifact": lambda a: hook_seen.append(a), "cards": []}
ok, out = tools.execute("create_artifact",
                        {"title": "Plan", "kind": "markdown", "content": "plan v1",
                         "summary": "The plan."},
                        ws_ctx)
check("workspace create_artifact still fires the on_artifact hook",
      ok and len(hook_seen) == 1 and hook_seen[0]["title"] == "Plan" and hook_seen[0]["version"] == 1
      and hook_seen[0].get("summary") == "The plan.", hook_seen)
check("workspace create_artifact does NOT also attach a card (no duplicate)",
      ws_ctx["cards"] == [], ws_ctx["cards"])
ok, out = tools.execute("update_artifact",
                        {"artifact_id": scoped["id"], "content": "scoped v2",
                         "change_note": "Revised."},
                        ws_ctx)
check("workspace update_artifact still works through the hook",
      ok and "Updated Scoped Spec to v2" in out and len(hook_seen) == 2
      and hook_seen[1]["version"] == 2, hook_seen)

# ---------------------------------------------------------------- Background worker: workspace in args, no hook
CAPTURED = {}


def fake_start(bot, title, goal, max_steps=None, now=None, **kw):
    CAPTURED.update(bot=bot, title=title, goal=goal, **kw)
    return {"id": "b1", "title": title, "goal": goal, "state": "queued"}


bg_tasks.start = fake_start
bg_ctx = {"bot": "theta", "routine": "bg_task", "background": True, "all_tools": True}  # like bg_tasks.run_task
ok, out = tools.execute("update_artifact",
                        {"workspace": ws["id"], "artifact_id": scoped["id"],
                         "content": "scoped v3", "change_note": "Worker pass."},
                        bg_ctx)
check("a background worker updates a workspace artifact when it passes workspace=",
      ok and "Updated Scoped Spec to v3" in out, out)
bcard = next((c for c in bg_ctx.get("cards") or [] if c.get("type") == "artifact"), None)
check("the worker's update also attaches an artifact card (its result message carries it)",
      bcard is not None and bcard["version"] == 3, bcard)
latest_scoped = workspaces.list_artifacts(workspace_id=ws["id"], title="Scoped Spec")[0]
rec = workspaces.run_artifact_background(ws["id"], latest_scoped["id"])
check("run-background for a workspace artifact still hands off via bg_tasks.start",
      rec["id"] == "b1" and CAPTURED["bot"] == "theta"
      and CAPTURED["title"] == "Workspace: Scoped Spec", CAPTURED)
check("the background goal tells the worker to pass workspace= on update_artifact",
      ws["id"] in CAPTURED["goal"] and f"update_artifact with artifact_id={latest_scoped['id']} and workspace={ws['id']}" in CAPTURED["goal"]
      and "scoped v3" in CAPTURED["goal"], CAPTURED["goal"])
rec = workspaces.run_artifact_background("", gid)
check("run-background works for a global artifact too",
      rec["id"] == "b1" and CAPTURED["title"] == "Cover Letter", CAPTURED)
check("the global background goal says to leave workspace out",
      "Global artifact (no workspace)" in CAPTURED["goal"]
      and f"update_artifact with artifact_id={gid} (leave workspace out" in CAPTURED["goal"], CAPTURED["goal"])
rec = workspaces.run_artifact_background(ws["id"], latest_scoped["id"], ping_chat=True)
check("run-background passes the chat ping through (workspace, artifact, opt-in)",
      rec["id"] == "b1" and CAPTURED.get("ping_chat") is True
      and CAPTURED.get("workspace_id") == ws["id"]
      and CAPTURED.get("artifact_id") == latest_scoped["id"], CAPTURED)

# ---------------------------------------------------------------- the tool loads in Main Chat on deliverable words
names = tools.pick_tools("draft a cover letter for the Acme role", ())
check("pick_tools loads create/update_artifact on 'cover letter'",
      "create_artifact" in names and "update_artifact" in names, names)
names = tools.pick_tools("save this comparison table as an artifact", ())
check("pick_tools loads create/update_artifact on 'artifact' / 'comparison table'",
      "create_artifact" in names and "update_artifact" in names, names)
names = tools.pick_tools("what time is it", ())
check("pick_tools does not load artifact tools for small talk",
      "create_artifact" not in names and "update_artifact" not in names, names)

# ---------------------------------------------------------------- global list
all_arts = workspaces.list_artifacts()
check("global list is newest first and carries workspace_name",
      [a["id"] for a in all_arts] == sorted((a["id"] for a in all_arts), reverse=True)
      and any(a["title"] == "Cover Letter" and a["workspace_name"] is None for a in all_arts)
      and any(a["title"] == "Scoped Spec" and a["workspace_name"] == "Job hunt" for a in all_arts), all_arts)
check("global list filters by workspace_id",
      {a["title"] for a in workspaces.list_artifacts(workspace_id=ws["id"])} == {"Scoped Spec", "Plan"}
      and all(a["workspace_id"] == ws["id"] for a in workspaces.list_artifacts(workspace_id=ws["id"])),
      workspaces.list_artifacts(workspace_id=ws["id"]))
check("global list filters by title (one artifact's versions)",
      [a["version"] for a in workspaces.list_artifacts(title="Cover Letter")] == [2, 1])

# ---------------------------------------------------------------- routes (fake WSGI req)
class Req:
    def __init__(self, method, path, body=None, query=None):
        self.method, self.path, self.query = method, path, query or {}
        raw = json.dumps(body).encode() if body is not None else b""
        self._raw = raw

    def json(self):
        return json.loads(self._raw.decode()) if self._raw.strip() else {}


def call(path, method="GET", body=None, query=None):
    got = {}
    try:
        out = workspaces.artifacts_route(Req(method, path, body, query), lambda s, h: got.update(status=s))
    except HTTPError as e:
        return f"{e.status} {e.message}", {"error": e.message}
    raw = b"".join(out)
    return got.get("status", ""), json.loads(raw.decode() or "{}")


s, body = call("/api/artifacts")
check("GET /api/artifacts lists every artifact, newest first",
      s.startswith("200") and [a["id"] for a in body["artifacts"]] ==
      sorted((a["id"] for a in body["artifacts"]), reverse=True)
      and any(a["title"] == "Cover Letter" for a in body["artifacts"]), body)
s, body = call("/api/artifacts", query={"workspace_id": ws["id"]})
check("GET /api/artifacts?workspace_id= scopes the list",
      s.startswith("200") and body["artifacts"] and
      all(a["workspace_id"] == ws["id"] for a in body["artifacts"]), body)
s, body = call("/api/artifacts", query={"title": "Cover Letter"})
check("GET /api/artifacts?title= lists one artifact's versions",
      s.startswith("200") and [a["version"] for a in body["artifacts"]] == [2, 1], body)
s, body = call(f"/api/artifacts/{gid}")
check("GET /api/artifacts/<id> returns one global artifact",
      s.startswith("200") and body["artifact"]["id"] == gid and body["artifact"]["workspace_name"] is None, body)
s, body = call("/api/artifacts/999999")
check("GET /api/artifacts/<id> is 404 for a missing artifact", s.startswith("404"), s)
s, body = call(f"/api/artifacts/{gid}/run-background", "POST", {"goal": "Polish it."})
check("POST /api/artifacts/<id>/run-background hands a global artifact off",
      s.startswith("200") and body["task"]["id"] == "b1" and "Polish it." in CAPTURED["goal"], body)
s, body = call("/api/artifacts", "POST", {})
check("POST /api/artifacts is 405", s.startswith("405"), s)

def wcall(path, method="GET", body=None):
    got = {}
    try:
        out = workspaces.route(Req(method, path, body), lambda s, h: got.update(status=s))
    except HTTPError as e:
        return f"{e.status} {e.message}", {"error": e.message}
    raw = b"".join(out)
    return got.get("status", ""), json.loads(raw.decode() or "{}")


s, body = wcall(f"/api/workspaces/{ws['id']}", "PATCH", {"name": "Job hunt 2026"})
check("PATCH /api/workspaces/<id> renames",
      s.startswith("200") and body["workspace"]["name"] == "Job hunt 2026", body)
s, body = wcall(f"/api/workspaces/{ws['id']}", "POST", {"name": "Job hunt"})
check("POST /api/workspaces/<id> rename still works",
      s.startswith("200") and body["workspace"]["name"] == "Job hunt", body)
s, body = wcall(f"/api/workspaces/{ws['id']}")
check("GET one workspace still lists its artifacts",
      s.startswith("200") and any(a["title"] == "Scoped Spec" for a in body["workspace"]["artifacts"]), body)
s, body = wcall(f"/api/workspaces/{ws['id']}/artifacts")
check("GET per-workspace artifacts is unchanged",
      s.startswith("200") and all(a["workspace_id"] == ws["id"] for a in body["artifacts"]), body)
gone = workspaces.create_workspace("Delete me")
s, body = wcall(f"/api/workspaces/{gone['id']}", "DELETE")
check("DELETE /api/workspaces/<id> removes it",
      s.startswith("200") and body.get("ok") is True and workspaces._get_ws(gone["id"]) is None, body)
s, body = wcall("/api/workspaces/nope", "DELETE")
check("DELETE an unknown workspace is 404", s.startswith("404"), s)
check("the global artifacts route is registered in ext",
      ext.route("/api/artifacts") is not None and ext.route(f"/api/artifacts/{gid}") is not None, ext.route("/api/artifacts"))

if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all artifact tests passed")
