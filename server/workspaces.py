"""Workspaces: a long-lived place to work on something with Theta (a job hunt, a trip, a document),
with its own files, threads, memory and artifacts.

    workspaces / workspace_files / workspace_threads / workspace_messages / workspace_artifacts
    (SQLite tables, created lazily by ensure_tables(); file bytes under
    <data>/workspaces/<ws_id>/files/<file_id>_<safe name>)

Chat turns run through the same agent loop as the main chat (server/agent.py), with the workspace
tools forced into the active set; the context block carries instructions, memory facts, a compacted
summary and a compact manifest (filename + one-line summary per file -- never full file contents).
Artifact saves are write-risk scoped to the workspace; file reads are read-risk; nothing here sends
anything or bypasses approvals. "Run in Background" hands off through bg_tasks.start.
"""
import json
import os
import re
import secrets
import threading
import time

from . import db
from .tools import ToolError

_SCHEMA = """
CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '',
    memory_json TEXT NOT NULL DEFAULT '[]', default_effort TEXT NOT NULL DEFAULT 'Balanced',
    created_at REAL NOT NULL, updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '',
    content_path TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_threads (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
    parent_thread_id TEXT, branch_msg_id INTEGER, compacted_summary TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL, updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '', thoughts_json TEXT NOT NULL DEFAULT '[]',
    tools_json TEXT NOT NULL DEFAULT '[]', duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_artifacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, thread_id TEXT NOT NULL,
    title TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL DEFAULT 'text',
    content TEXT NOT NULL DEFAULT '', source_files_json TEXT NOT NULL DEFAULT '[]',
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS handoff_packets (
    id TEXT PRIMARY KEY, target TEXT NOT NULL, workspace_name TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '', handoff_goal TEXT NOT NULL DEFAULT '',
    context_notes TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
    source_workspace_id TEXT NOT NULL DEFAULT '', source_thread_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', result_json TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL, decided_at REAL
);
"""

EFFORTS = {"Fast": (8, 1200), "Balanced": (16, 2400), "Deep": (28, 4000)}
CONTEXT_BUDGET = 100_000  # tokens; the gauge's budget (used ~= chars // 4)
MAX_FILE_BYTES = 200 * 1024  # text upload cap
READ_CAP = 6000  # chars a file read returns at most
SEARCH_SNIPPET = 300

_lock = threading.Lock()
_LIVE = {}  # thread_id -> {"stop": bool, "steer": [texts]} for the turn now running (stop / steer)


def ensure_tables():
    db._conn().executescript(_SCHEMA)
    cols = {r[1] for r in db._conn().execute("PRAGMA table_info(workspace_artifacts)").fetchall()}
    if "change_note" not in cols:  # databases made before update_artifact existed
        db._conn().execute("ALTER TABLE workspace_artifacts ADD COLUMN change_note TEXT NOT NULL DEFAULT ''")
    wcols = {r[1] for r in db._conn().execute("PRAGMA table_info(workspaces)").fetchall()}
    if "agent_id" not in wcols:  # which agent runs the workspace (owner, Dec 3); older rows are Theta's
        db._conn().execute("ALTER TABLE workspaces ADD COLUMN agent_id TEXT NOT NULL DEFAULT 'theta'")
    if "archived" not in wcols:
        db._conn().execute("ALTER TABLE workspaces ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")


ARCHIVE_AFTER_SECONDS = 7 * 86400  # auto-archive workspaces after 1 week of inactivity


def archive_stale(now=None):
    """Archive workspaces untouched for >= 7 days. Returns count archived."""
    ensure_tables()
    cutoff = (time.time() if now is None else float(now)) - ARCHIVE_AFTER_SECONDS
    cur = db._conn().execute(
        "UPDATE workspaces SET archived = 1 WHERE archived = 0 AND updated_at < ?",
        (cutoff,),
    )
    return cur.rowcount or 0


# ---------------------------------------------------------------- row shapes

def _ws(row):
    keys = row.keys()
    return {"id": row["id"], "name": row["name"], "instructions": row["instructions"],
            "memory": json.loads(row["memory_json"] or "[]"), "default_effort": row["default_effort"],
            "created_at": row["created_at"], "updated_at": row["updated_at"],
            "archived": bool(row["archived"]) if "archived" in keys else False,
            **_agent_of(row["agent_id"] if "agent_id" in keys else "theta")}


def _agent_of(agent_id):
    """The agent that runs a workspace. One that was deleted falls back to Theta, which is always there."""
    from . import agents
    a = agents.get(agent_id) or agents.get("theta")
    return {"agent_id": a["id"], "agent_name": a["name"], "agent_address": a.get("address") or a["id"] + "@home"}


def _check_agent(agent_id):
    from . import agents
    if agent_id not in agents.ids():
        raise ToolError("no such agent")
    return agent_id


def _file(row):
    return {"id": row["id"], "workspace_id": row["workspace_id"], "name": row["name"],
            "mime": row["mime"], "size": row["size"], "summary": row["summary"],
            "content_path": row["content_path"], "created_at": row["created_at"],
            "url": row["content_path"][4:] if (row["content_path"] or "").startswith("url:") else None}


def _thread(row):
    return {"id": row["id"], "workspace_id": row["workspace_id"], "title": row["title"],
            "parent_thread_id": row["parent_thread_id"], "branch_msg_id": row["branch_msg_id"],
            "compacted_summary": row["compacted_summary"],
            "created_at": row["created_at"], "updated_at": row["updated_at"]}


def _msg(row):
    return {"id": row["id"], "thread_id": row["thread_id"], "role": row["role"],
            "content": row["content"], "thoughts": json.loads(row["thoughts_json"] or "[]"),
            "tools": json.loads(row["tools_json"] or "[]"), "duration_ms": row["duration_ms"],
            "created_at": row["created_at"]}


def _artifact(row):
    return {"id": row["id"], "workspace_id": row["workspace_id"], "thread_id": row["thread_id"],
            "title": row["title"], "version": row["version"], "kind": row["kind"],
            "content": row["content"], "source_files": json.loads(row["source_files_json"] or "[]"),
            "change_note": row["change_note"] if "change_note" in row.keys() else "",
            "created_at": row["created_at"]}


def _get_ws(ws_id):
    ensure_tables()
    row = db._conn().execute("SELECT * FROM workspaces WHERE id = ?", (str(ws_id or ""),)).fetchone()
    return _ws(row) if row else None


def _require_ws(ws_id):
    ws = _get_ws(ws_id)
    if not ws:
        raise ToolError("no such workspace")
    return ws


def _get_thread(ws_id, thread_id):
    ensure_tables()
    row = db._conn().execute("SELECT * FROM workspace_threads WHERE id = ? AND workspace_id = ?",
                             (str(thread_id or ""), str(ws_id or ""))).fetchone()
    return _thread(row) if row else None


def _require_thread(ws_id, thread_id):
    t = _get_thread(ws_id, thread_id)
    if not t:
        raise ToolError("no such thread in this workspace")
    return t


# ---------------------------------------------------------------- workspaces

NEW_NAME = "New workspace"


def _title_from(text):
    t = re.sub(r"\s+", " ", str(text or "")).strip()
    return (t[:40].rsplit(" ", 1)[0] if len(t) > 40 else t) or NEW_NAME


def create_workspace(name, instructions="", default_effort="Balanced", agent_id="theta"):
    ensure_tables()
    name = re.sub(r"\s+", " ", str(name or "")).strip()[:80]
    if not name:
        raise ToolError("name is empty")
    effort = default_effort if default_effort in EFFORTS else "Balanced"
    agent_id = _check_agent(agent_id or "theta")
    now = time.time()
    ws_id = secrets.token_hex(4)
    db._conn().execute("INSERT INTO workspaces (id, name, instructions, memory_json, default_effort, created_at, updated_at, agent_id) "
                       "VALUES (?, ?, ?, '[]', ?, ?, ?, ?)",
                       (ws_id, name, str(instructions or "")[:4000], effort, now, now, agent_id))
    return _get_ws(ws_id)


def list_workspaces(include_archived=False):
    archive_stale()
    if include_archived:
        rows = db._conn().execute("SELECT * FROM workspaces ORDER BY updated_at DESC").fetchall()
    else:
        rows = db._conn().execute("SELECT * FROM workspaces WHERE archived = 0 ORDER BY updated_at DESC").fetchall()
    return [_ws(r) for r in rows]


def archived_workspaces():
    archive_stale()
    rows = db._conn().execute("SELECT * FROM workspaces WHERE archived = 1 ORDER BY updated_at DESC").fetchall()
    return [_ws(r) for r in rows]


def update_workspace(ws_id, name=None, instructions=None, default_effort=None, agent_id=None):
    ws = _require_ws(ws_id)
    if agent_id is not None:
        ws["agent_id"] = _check_agent(agent_id)
    if name is not None:
        ws["name"] = re.sub(r"\s+", " ", str(name or "")).strip()[:80] or ws["name"]
    if instructions is not None:
        ws["instructions"] = str(instructions or "")[:4000]
    if default_effort in EFFORTS:
        ws["default_effort"] = default_effort
    db._conn().execute("UPDATE workspaces SET name = ?, instructions = ?, default_effort = ?, agent_id = ?, archived = 0, updated_at = ? WHERE id = ?",
                       (ws["name"], ws["instructions"], ws["default_effort"], ws["agent_id"], time.time(), ws["id"]))
    return _get_ws(ws["id"])


def delete_workspace(ws_id):
    ws = _require_ws(ws_id)
    c = db._conn()
    c.execute("DELETE FROM handoff_packets WHERE source_workspace_id = ?", (ws["id"],))
    c.execute("DELETE FROM workspace_artifacts WHERE workspace_id = ?", (ws["id"],))
    c.execute("DELETE FROM workspace_messages WHERE thread_id IN "
              "(SELECT id FROM workspace_threads WHERE workspace_id = ?)", (ws["id"],))
    c.execute("DELETE FROM workspace_threads WHERE workspace_id = ?", (ws["id"],))
    c.execute("DELETE FROM workspace_files WHERE workspace_id = ?", (ws["id"],))
    c.execute("DELETE FROM workspaces WHERE id = ?", (ws["id"],))
    try:  # the file bytes go too (best effort; the rows are already gone)
        import shutil
        shutil.rmtree(os.path.join(db.data_dir(), "workspaces", ws["id"]), ignore_errors=True)
    except Exception:  # noqa: BLE001
        pass
    return True


def set_instructions(ws_id, text):
    return update_workspace(ws_id, instructions=text)


def memory_op(ws_id, op, fact=None, index=None):
    """op add (fact) | remove (index into the facts list, or the fact text)."""
    ws = _require_ws(ws_id)
    facts = list(ws["memory"])
    if op == "add":
        fact = str(fact or "").strip()[:500]
        if not fact:
            raise ToolError("fact is empty")
        if fact not in facts:
            facts.append(fact)
    elif op == "remove":
        if index is not None:
            try:
                del facts[int(index)]
            except (TypeError, ValueError, IndexError):
                raise ToolError("no fact at that index") from None
        elif fact is not None:
            if str(fact) not in facts:
                raise ToolError("no such fact")
            facts.remove(str(fact))
        else:
            raise ToolError("remove needs index or fact")
    else:
        raise ToolError("op must be add or remove")
    db._conn().execute("UPDATE workspaces SET memory_json = ?, updated_at = ? WHERE id = ?",
                       (json.dumps(facts, ensure_ascii=False), time.time(), ws["id"]))
    return _get_ws(ws["id"])


# ---------------------------------------------------------------- files

def _safe_name(name):
    base = os.path.basename(str(name or "file").strip()) or "file"
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", base)[:120].strip("._") or "file"
    return base


def _summary_of(text):
    for line in (text or "").splitlines():
        line = line.strip()
        if line:
            return line[:120]
    return ""


def add_file(ws_id, name, content=None, mime="", url=None):
    """A text file (content, capped 200 KB) or a link file (url, no content)."""
    ws = _require_ws(ws_id)
    name = _safe_name(name)
    now = time.time()
    c = db._conn()
    if url:
        url = str(url).strip()
        if not url:
            raise ToolError("url is empty")
        cur = c.execute("INSERT INTO workspace_files (workspace_id, name, mime, size, summary, content_path, created_at) "
                        "VALUES (?, ?, ?, 0, ?, ?, ?)",
                        (ws["id"], name, str(mime or "text/uri-list"), _summary_of(url), "url:" + url, now))
        return _file(c.execute("SELECT * FROM workspace_files WHERE id = ?", (cur.lastrowid,)).fetchone())
    data = b"" if content is None else str(content).encode("utf-8")
    if len(data) > MAX_FILE_BYTES:
        raise ToolError("file is over the 200 KB text cap")
    cur = c.execute("INSERT INTO workspace_files (workspace_id, name, mime, size, summary, content_path, created_at) "
                    "VALUES (?, ?, ?, ?, ?, '', ?)",
                    (ws["id"], name, str(mime or "text/plain"), len(data), _summary_of(str(content or "")), now))
    fid = cur.lastrowid
    folder = os.path.join(db.data_dir(), "workspaces", ws["id"], "files")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{fid}_{name}")
    with open(path, "wb") as f:
        f.write(data)
    c.execute("UPDATE workspace_files SET content_path = ? WHERE id = ?", (path, fid))
    return _file(c.execute("SELECT * FROM workspace_files WHERE id = ?", (fid,)).fetchone())


def list_files(ws_id):
    _require_ws(ws_id)
    rows = db._conn().execute("SELECT * FROM workspace_files WHERE workspace_id = ? ORDER BY id",
                              (str(ws_id),)).fetchall()
    return [_file(r) for r in rows]


def get_file(ws_id, file_id):
    """One file row, scoped to the workspace (a file from another workspace is unreachable)."""
    ensure_tables()
    row = db._conn().execute("SELECT * FROM workspace_files WHERE id = ? AND workspace_id = ?",
                             (int(file_id), str(ws_id))).fetchone()
    return _file(row) if row else None


def _find_file(ws_id, file):
    """A file by id or name, scoped to the workspace; None when it isn't there (or isn't this workspace's)."""
    ensure_tables()
    c = db._conn()
    row = None
    try:
        row = c.execute("SELECT * FROM workspace_files WHERE id = ? AND workspace_id = ?",
                        (int(file), str(ws_id))).fetchone()
    except (TypeError, ValueError):
        row = None
    if row is None:
        row = c.execute("SELECT * FROM workspace_files WHERE name = ? AND workspace_id = ? ORDER BY id DESC LIMIT 1",
                        (str(file), str(ws_id))).fetchone()
    return _file(row) if row else None


def _file_text(f):
    if f.get("url"):
        return ""
    try:
        with open(f["content_path"], "rb") as fh:
            return fh.read().decode("utf-8", "replace")
    except OSError:
        return ""


def delete_file(ws_id, file_id):
    f = get_file(ws_id, file_id)
    if not f:
        raise ToolError("no such file in this workspace")
    db._conn().execute("DELETE FROM workspace_files WHERE id = ?", (f["id"],))
    if not f.get("url"):
        try:
            os.remove(f["content_path"])
        except OSError:
            pass
    return True


def manifest(ws_id):
    """Compact: filename + one-line summary only, never file contents (P4 progressive disclosure)."""
    ensure_tables()
    lines = [f"- {f['name']}: {f['summary'] or '(no summary)'}" + (f" (link: {f['url']})" if f.get("url") else "")
             for f in list_files(ws_id)]
    return "\n".join(lines)


# ---------------------------------------------------------------- threads + messages

def create_thread(ws_id, title=""):
    ws = _require_ws(ws_id)
    now = time.time()
    tid = secrets.token_hex(4)
    db._conn().execute("INSERT INTO workspace_threads (id, workspace_id, title, created_at, updated_at) "
                       "VALUES (?, ?, ?, ?, ?)",
                       (tid, ws["id"], re.sub(r"\s+", " ", str(title or "")).strip()[:80], now, now))
    return _get_thread(ws["id"], tid)


def list_threads(ws_id):
    _require_ws(ws_id)
    rows = db._conn().execute("SELECT * FROM workspace_threads WHERE workspace_id = ? ORDER BY updated_at DESC",
                              (str(ws_id),)).fetchall()
    return [_thread(r) for r in rows]


def thread_messages(thread_id):
    ensure_tables()
    rows = db._conn().execute("SELECT * FROM workspace_messages WHERE thread_id = ? ORDER BY id",
                              (str(thread_id),)).fetchall()
    return [_msg(r) for r in rows]


def get_thread_with_messages(ws_id, thread_id):
    t = _require_thread(ws_id, thread_id)
    t["messages"] = thread_messages(thread_id)
    t["artifacts"] = artifacts(ws_id, thread_id)
    t["gauge"] = context_gauge(ws_id, thread_id)
    return t


def add_message(thread_id, role, content, thoughts=None, tools_used=None, duration_ms=0):
    ensure_tables()
    now = time.time()
    c = db._conn()
    cur = c.execute("INSERT INTO workspace_messages (thread_id, role, content, thoughts_json, tools_json, duration_ms, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (str(thread_id), role, content or "",
                     json.dumps(list(thoughts or []), ensure_ascii=False),
                     json.dumps(list(tools_used or []), ensure_ascii=False), int(duration_ms or 0), now))
    c.execute("UPDATE workspace_threads SET updated_at = ? WHERE id = ?", (now, str(thread_id)))
    row = c.execute("SELECT * FROM workspace_messages WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _msg(row)


def branch_thread(ws_id, thread_id, message_id):
    """A new thread from `thread_id` at `message_id`: messages up to and including it are copied,
    and the artifact versions in the thread are copied into the new thread."""
    t = _require_thread(ws_id, thread_id)
    msgs = thread_messages(thread_id)
    if not any(m["id"] == int(message_id) for m in msgs):
        raise ToolError("no such message in this thread")
    branch = create_thread(ws_id, title=(t["title"] or "Branch"))
    for m in msgs:
        if m["id"] <= int(message_id):
            add_message(branch["id"], m["role"], m["content"], m["thoughts"], m["tools"], m["duration_ms"])
        else:
            break
    for a in artifacts(ws_id, thread_id):
        save_artifact(ws_id, branch["id"], a["title"], a["kind"], a["content"], a["source_files"],
                      version=a["version"])
    db._conn().execute("UPDATE workspace_threads SET parent_thread_id = ?, branch_msg_id = ? WHERE id = ?",
                       (thread_id, int(message_id), branch["id"]))
    return _get_thread(ws_id, branch["id"])


def rewind_thread(ws_id, thread_id, message_id):
    """Delete messages after `message_id` in this thread, and artifact rows in this thread created
    after that message's created_at (artifacts revert to the version at that point)."""
    t = _require_thread(ws_id, thread_id)
    msgs = thread_messages(thread_id)
    target = next((m for m in msgs if m["id"] == int(message_id)), None)
    if not target:
        raise ToolError("no such message in this thread")
    c = db._conn()
    c.execute("DELETE FROM workspace_messages WHERE thread_id = ? AND id > ?", (t["id"], target["id"]))
    c.execute("DELETE FROM workspace_artifacts WHERE thread_id = ? AND created_at > ?",
              (t["id"], target["created_at"]))
    c.execute("UPDATE workspace_threads SET updated_at = ? WHERE id = ?", (time.time(), t["id"]))
    return _get_thread(ws_id, thread_id)


# ---------------------------------------------------------------- artifacts

def artifacts(ws_id, thread_id=None):
    ensure_tables()
    c = db._conn()
    if thread_id:
        rows = c.execute("SELECT * FROM workspace_artifacts WHERE workspace_id = ? AND thread_id = ? ORDER BY id",
                         (str(ws_id), str(thread_id))).fetchall()
    else:
        rows = c.execute("SELECT * FROM workspace_artifacts WHERE workspace_id = ? ORDER BY id",
                         (str(ws_id),)).fetchall()
    return [_artifact(r) for r in rows]


def get_artifact(ws_id, artifact_id):
    ensure_tables()
    row = db._conn().execute("SELECT * FROM workspace_artifacts WHERE id = ? AND workspace_id = ?",
                             (int(artifact_id), str(ws_id))).fetchone()
    return _artifact(row) if row else None


def get_artifact_by_id(artifact_id):
    """One artifact by id alone, whatever its scope (global or a workspace)."""
    ensure_tables()
    try:
        row = db._conn().execute("SELECT * FROM workspace_artifacts WHERE id = ?", (int(artifact_id),)).fetchone()
    except (TypeError, ValueError):
        return None
    return _artifact(row) if row else None


def list_artifacts(workspace_id=None, thread_id=None, title=None, limit=100):
    """Every artifact, newest first (the Projects > Artifacts tab list). Filters are optional:
    workspace_id scopes to one workspace (omit it for the global list, which includes global
    artifacts and every workspace's), thread_id to one thread, title to one artifact's versions.
    Each row carries workspace_name (None for a global artifact)."""
    ensure_tables()
    q = ("SELECT a.*, w.name AS workspace_name FROM workspace_artifacts a "
         "LEFT JOIN workspaces w ON w.id = a.workspace_id WHERE 1 = 1")
    params = []
    if workspace_id:
        q += " AND a.workspace_id = ?"
        params.append(str(workspace_id))
    if thread_id:
        q += " AND a.thread_id = ?"
        params.append(str(thread_id))
    if title:
        q += " AND a.title = ?"
        params.append(str(title))
    try:
        limit = max(1, min(int(limit or 100), 200))
    except (TypeError, ValueError):
        limit = 100
    q += " ORDER BY a.id DESC LIMIT ?"
    params.append(limit)
    out = []
    for r in db._conn().execute(q, params).fetchall():
        d = _artifact(r)
        d["workspace_name"] = r["workspace_name"]
        out.append(d)
    return out


def save_artifact(ws_id, thread_id, title, kind, content, source_files=None, version=None):
    """A new version of the artifact (max+1 for that title in the workspace), or an exact copy
    at `version` (branching). With no workspace/thread (Main Chat, background workers) the
    artifact is global: workspace_id/thread_id are '' and it versions per title globally."""
    ws_id = str(ws_id or "")
    thread_id = str(thread_id or "")
    if ws_id:
        _require_ws(ws_id)
        _require_thread(ws_id, thread_id)
    title = re.sub(r"\s+", " ", str(title or "")).strip()[:120]
    if not title:
        raise ToolError("title is empty")
    c = db._conn()
    if version is None:
        row = c.execute("SELECT MAX(version) AS v FROM workspace_artifacts WHERE workspace_id = ? AND title = ?",
                        (ws_id, title)).fetchone()
        version = int(row["v"] or 0) + 1
    now = time.time()
    cur = c.execute("INSERT INTO workspace_artifacts (workspace_id, thread_id, title, version, kind, content, source_files_json, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (ws_id, thread_id, title, int(version), str(kind or "text")[:40],
                     str(content or ""), json.dumps(list(source_files or []), ensure_ascii=False), now))
    row = c.execute("SELECT * FROM workspace_artifacts WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _artifact(row)


# ---------------------------------------------------------------- handoff packets (chat <-> workspace)

def _packet(row):
    result = None
    try:
        result = json.loads(row["result_json"] or "") if row["result_json"] else None
    except ValueError:
        result = None
    return {"id": row["id"], "target": row["target"], "workspace_name": row["workspace_name"],
            "reason": row["reason"], "handoff_goal": row["handoff_goal"],
            "context_notes": row["context_notes"], "source": row["source"],
            "source_workspace_id": row["source_workspace_id"], "source_thread_id": row["source_thread_id"],
            "status": row["status"], "result": result, "created_at": row["created_at"],
            "decided_at": row["decided_at"]}


def create_handoff_packet(target, workspace_name="", reason="", handoff_goal="", context_notes="",
                          source="", source_workspace_id="", source_thread_id=""):
    """A pending move between Main Chat and a workspace: the user taps Move or Stay on the Handoff Card;
    accept_handoff_packet() carries it out. Returns the packet dict."""
    ensure_tables()
    now = time.time()
    pid = secrets.token_hex(4)
    db._conn().execute(
        "INSERT INTO handoff_packets (id, target, workspace_name, reason, handoff_goal, context_notes, source, "
        "source_workspace_id, source_thread_id, status, result_json, created_at, decided_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, NULL)",
        (pid, str(target or ""), str(workspace_name or "")[:80], str(reason or "")[:500],
         str(handoff_goal or "")[:500], str(context_notes or "")[:4000], str(source or ""),
         str(source_workspace_id or ""), str(source_thread_id or ""), now))
    return get_handoff_packet(pid)


def get_handoff_packet(packet_id):
    ensure_tables()
    row = db._conn().execute("SELECT * FROM handoff_packets WHERE id = ?", (str(packet_id or ""),)).fetchone()
    return _packet(row) if row else None


def accept_handoff_packet(packet_id):
    """Carry out a pending handoff packet (the user's Move tap). A packet already decided returns its
    stored result with "already": True; a missing one raises ToolError. Returns the result dict."""
    packet = get_handoff_packet(packet_id)
    if not packet:
        raise ToolError("no such handoff packet")
    if packet["status"] != "pending":
        result = dict(packet["result"] or {})
        result["already"] = True
        return result
    now = time.time()
    goal = packet["handoff_goal"]
    notes = packet["context_notes"]
    seed = goal + ("\n\nContext: " + notes if notes else "")
    if packet["target"] == "workspace":
        name = packet["workspace_name"] or goal[:60] or "Untitled"
        match = next((w for w in list_workspaces() if w["name"].lower() == name.lower()), None)
        ws = match or create_workspace(name, instructions=notes[:4000])
        t = create_thread(ws["id"], title=goal[:80])
        add_message(t["id"], "user", seed)
        result = {"target": "workspace", "packet_id": packet["id"], "workspace_id": ws["id"], "thread_id": t["id"]}
    elif packet["target"] == "chat":
        result = {"target": "chat", "packet_id": packet["id"], "seed_text": seed}
    else:
        raise ToolError("unknown handoff target")
    db._conn().execute("UPDATE handoff_packets SET status = 'accepted', result_json = ?, decided_at = ? WHERE id = ?",
                       (json.dumps(result, ensure_ascii=False), now, packet["id"]))
    return result


# ---------------------------------------------------------------- context + gauge

def context_block(ws_id, thread_id=None):
    """Instructions + memory facts + compacted summary + compact manifest only. Never file contents."""
    ws = _require_ws(ws_id)
    parts = [f"Workspace: {ws['name']}"]
    if ws["instructions"].strip():
        parts.append("Workspace instructions:\n" + ws["instructions"].strip())
    if ws["memory"]:
        parts.append("Workspace memory:\n" + "\n".join(f"- {f}" for f in ws["memory"]))
    man = manifest(ws_id)
    parts.append("Workspace files (read one with workspace_read_file when you need its contents):\n" +
                 (man or "(no files)"))
    if thread_id:
        t = _get_thread(ws_id, thread_id)
        if t and t["compacted_summary"].strip():
            parts.append("Summary of earlier turns in this thread:\n" + t["compacted_summary"].strip())
    return "\n\n".join(parts)


def context_gauge(ws_id, thread_id=None):
    """used_tokens ~= chars // 4 over a 100,000-token budget."""
    ws = _require_ws(ws_id)
    chars = len(context_block(ws_id, thread_id))
    if thread_id:
        chars += sum(len(m["content"]) for m in thread_messages(thread_id)[-8:])
    used = chars // 4
    pct = min(100, used * 100 // CONTEXT_BUDGET) if CONTEXT_BUDGET else 0
    return {"used_tokens": used, "budget": CONTEXT_BUDGET, "pct": pct,
            "label": f"{pct}% used · Compact"}


# ---------------------------------------------------------------- compaction

def _extractive_summary(ws_id, thread_id, msgs, existing):
    """No model: the first user message + artifact titles + the last summary line."""
    lines = []
    first = next((m for m in msgs if m["role"] == "user"), None)
    if first:
        lines.append("First: " + first["content"][:300])
    titles = sorted({a["title"] for a in artifacts(ws_id, thread_id)})
    if titles:
        lines.append("Artifacts: " + ", ".join(titles))
    if existing and existing.strip():
        lines.append(existing.strip().splitlines()[-1])
    return "\n".join(lines) or "(nothing to compact)"


def compact_thread(ws_id, thread_id, summarizer=None):
    """Fold all but the last 4 turns into compacted_summary. `summarizer` is a callable
    (text) -> summary for tests; the default is a quick model call (max_tokens 400).
    On ModelError, fall back to the extractive summary."""
    t = _require_thread(ws_id, thread_id)
    msgs = thread_messages(thread_id)
    if len(msgs) <= 12:
        return t
    keep = msgs[-8:]  # the last 4 turns stay raw
    fold = msgs[:-8]
    text = "\n\n".join(f"{m['role']}: {m['content']}"[:1500] for m in fold)
    summary = None
    if summarizer is not None:
        try:
            summary = summarizer(text)
        except Exception as e:  # noqa: BLE001  a stubbed summarizer that fails like a model does
            from . import models
            if isinstance(e, models.ModelError):
                summary = None
            else:
                raise
    else:
        from . import models, router
        try:
            cands = router.candidates("quick")
            if not cands:
                raise models.ModelError("no model provider is configured", retryable=False)
            provider, model = cands[0]
            r = models.call(provider, model,
                            [{"role": "user", "content": ("Summarize this conversation so far in a few short lines, "
                                                          "keeping decisions, facts and open questions:\n\n" + text[:6000])}],
                            max_tokens=400)
            summary = (r.get("text") or "").strip()
        except models.ModelError:
            summary = None
    if not summary:
        summary = _extractive_summary(ws_id, thread_id, fold, t["compacted_summary"])
    if t["compacted_summary"].strip():
        summary = t["compacted_summary"].strip() + "\n" + summary
    db._conn().execute("UPDATE workspace_threads SET compacted_summary = ?, updated_at = ? WHERE id = ?",
                       (summary, time.time(), t["id"]))
    return _get_thread(ws_id, thread_id)


# ---------------------------------------------------------------- tools (in workspaces.TOOLS)

def _t_read_file(args, ctx):
    ws_id = str(args.get("workspace") or (ctx or {}).get("workspace_id") or "")
    f = _find_file(ws_id, args.get("file"))
    if not f:
        raise ToolError("no such file in this workspace")
    if f.get("url"):
        return f"Link file {f['name']}: {f['url']}\nSummary: {f['summary']}"
    text = _file_text(f)
    section = str(args.get("section") or "").strip()
    if section:
        m = re.match(r"(?i)lines?\s+(\d+)\s*-\s*(\d+)", section)
        lines = text.splitlines()
        if m:
            a, b = max(1, int(m.group(1))), int(m.group(2))
            text = "\n".join(lines[a - 1:b])
        else:  # a heading substring: from that heading to the next heading
            idx = next((i for i, ln in enumerate(lines) if section.lower() in ln.lower()), None)
            if idx is None:
                raise ToolError(f"no section matching {section!r} in {f['name']}")
            end = next((i for i in range(idx + 1, len(lines))
                        if re.match(r"^#{1,6}\s", lines[i])), len(lines))
            text = "\n".join(lines[idx:end])
    if len(text) > READ_CAP:
        text = text[:READ_CAP] + f"\n…({len(text) - READ_CAP} more chars; narrow with section=)"
    return f"{f['name']}:\n{text}"


def _t_search(args, ctx):
    ws_id = str(args.get("workspace") or (ctx or {}).get("workspace_id") or "")
    _require_ws(ws_id)
    q = str(args.get("query") or "").strip()
    if not q:
        raise ToolError("query is empty")
    ql = q.lower()
    hits = []
    for f in list_files(ws_id):
        hay = (f["summary"] + "\n" + _file_text(f)) if not f.get("url") else (f["summary"] + "\n" + (f["url"] or ""))
        i = hay.lower().find(ql)
        if i >= 0:
            start = max(0, i - 80)
            hits.append(f"file {f['name']}: …{hay[start:i + len(q) + SEARCH_SNIPPET].strip()}…")
    for t in list_threads(ws_id):
        for m in thread_messages(t["id"]):
            i = m["content"].lower().find(ql)
            if i >= 0:
                start = max(0, i - 80)
                hits.append(f"thread {t['id']} ({m['role']}): …{m['content'][start:i + len(q) + SEARCH_SNIPPET].strip()}…")
    if not hits:
        return f"Nothing in this workspace mentions {q!r}."
    return "\n".join(hits[:10])


def _t_save_artifact(args, ctx):
    ws_id = str(args.get("workspace") or (ctx or {}).get("workspace_id") or "")
    thread_id = str(args.get("thread") or (ctx or {}).get("thread_id") or "")
    a = save_artifact(ws_id, thread_id, args.get("title"), args.get("kind") or "text",
                      args.get("content") or "",
                      [str(x) for x in (args.get("source_files") or [])])
    hook = (ctx or {}).get("on_artifact")
    if callable(hook):
        try:
            hook(a)
        except Exception:  # noqa: BLE001  the save stands; the stream just misses the event
            pass
    return f"Saved {a['title']} v{a['version']} in this workspace."


def _emit_artifact(ctx, a, summary=None):
    """Surface a saved artifact to the turn. A workspace turn has ctx["on_artifact"]: the hook
    fires and the turn emits the "artifact" SSE event. Anywhere else (Main Chat, a background
    worker) there is no hook, so the artifact goes on as a card instead: {"type": "artifact",
    <the artifact row>} -- the same shape the workspace thread renders, and the one Main Chat
    renders from the reply's meta.cards (web/features/workspace.js registers T.card("artifact"))."""
    hook = (ctx or {}).get("on_artifact")
    if callable(hook):
        try:
            payload = dict(a)
            if summary:
                payload["summary"] = summary
            hook(payload)
        except Exception:  # noqa: BLE001  the save stands; the stream just misses the event
            pass
        return
    try:
        from . import cards  # lazy: cards imports tools, so a top-level import would cycle
        card = {"type": "artifact", **a}
        if summary:
            card["summary"] = summary
        cards.attach(ctx, card)
    except Exception:  # noqa: BLE001  the save stands; the reply just misses the card
        pass


def _t_create_artifact(args, ctx):
    ws_id = str(args.get("workspace") or (ctx or {}).get("workspace_id") or "")
    thread_id = str(args.get("thread") or (ctx or {}).get("thread_id") or "")
    kind = str(args.get("kind") or "")
    if kind not in ("markdown", "code", "html", "table"):
        raise ToolError("kind must be one of markdown, code, html, table")
    a = save_artifact(ws_id, thread_id, args.get("title"), kind, args.get("content") or "",
                      [str(x) for x in (args.get("source_files") or [])])
    _emit_artifact(ctx, a, args.get("summary"))
    out = f"Created {a['title']} v{a['version']}" + (" in this workspace." if ws_id else " (global artifact).")
    if args.get("summary"):
        out += f"\n{args['summary']}"
    return out


def _t_update_artifact(args, ctx):
    ws_id = str(args.get("workspace") or (ctx or {}).get("workspace_id") or "")
    try:
        a = get_artifact(ws_id, args.get("artifact_id"))
    except (TypeError, ValueError):
        a = None
    if not a:
        raise ToolError("no such artifact in this workspace" if ws_id else "no such global artifact")
    change_note = str(args.get("change_note") or "")
    new = save_artifact(ws_id, a["thread_id"], a["title"], a["kind"], args.get("content") or "",
                        a["source_files"])
    if change_note:
        db._conn().execute("UPDATE workspace_artifacts SET change_note = ? WHERE id = ?",
                           (change_note[:500], new["id"]))
        new = get_artifact(ws_id, new["id"])
    _emit_artifact(ctx, new)
    return f"Updated {new['title']} to v{new['version']}" + (f" ({change_note})" if change_note else "")


def _t_suggest_space_switch(args, ctx):
    from . import cards  # lazy: cards imports tools, so a top-level import would cycle
    target = str(args.get("target") or "")
    if target not in ("workspace", "chat"):
        raise ToolError("target must be 'workspace' or 'chat'")
    goal = str(args.get("handoff_goal") or "").strip()
    if not goal:
        raise ToolError("handoff_goal is required: one line saying what the work is")
    ctx = ctx or {}
    packet = create_handoff_packet(
        target, workspace_name=args.get("workspace_name") or "", reason=args.get("reason") or "",
        handoff_goal=goal, context_notes=args.get("context_notes") or "",
        source="workspace" if ctx.get("workspace_id") else "chat",
        source_workspace_id=ctx.get("workspace_id") or "", source_thread_id=ctx.get("thread_id") or "")
    cards.attach(ctx, {"type": "handoff", "packet_id": packet["id"], "target": target,
                       "workspace_name": packet["workspace_name"], "reason": packet["reason"],
                       "handoff_goal": packet["handoff_goal"], "context_notes": packet["context_notes"]})
    return (f"Shown as a card: {packet['reason'] or goal} "
            "The user will tap Move or Stay; don't create the workspace yourself.")


_S = {"type": "string"}
TOOLS = [
    {"name": "workspace_read_file", "risk": "read", "run": _t_read_file,
     "description": ("Read a file in this workspace (workspace_read_file, workspace_search and "
                     "workspace_save_artifact are the workspace tools). Pass workspace= the workspace id and "
                     "file= its name or id; section= is optional, \"lines A-B\" or a heading. "
                     "Example: {\"workspace\": \"ab12\", \"file\": \"Resume.pdf\", \"section\": \"lines 1-40\"}."),
     "params": {"type": "object", "properties": {"workspace": _S, "file": _S, "section": _S},
                "required": ["workspace", "file"]}},
    {"name": "workspace_search", "risk": "read", "run": _t_search,
     "description": ("Search this workspace's files (contents and summaries) and thread messages for a phrase. "
                     "Example: {\"workspace\": \"ab12\", \"query\": \"salary\"}."),
     "params": {"type": "object", "properties": {"workspace": _S, "query": _S},
                "required": ["workspace", "query"]}},
    {"name": "workspace_save_artifact", "risk": "write", "run": _t_save_artifact,
     "description": ("Save a draft or document as a versioned artifact in this workspace (a new version of the "
                     "same title each time). Pass workspace=, thread=, title=, kind= (e.g. \"cover-letter\"), "
                     "content= the full text, and source_files= the workspace file names it used. "
                     "Example: {\"workspace\": \"ab12\", \"thread\": \"cd34\", \"title\": \"Cover Letter\", "
                     "\"kind\": \"cover-letter\", \"content\": \"...\"}."),
     "params": {"type": "object", "properties": {"workspace": _S, "thread": _S, "title": _S, "kind": _S,
                                                 "content": _S, "source_files": {"type": "array", "items": _S}},
                "required": ["workspace", "thread", "title", "content"]}},
    {"name": "create_artifact", "risk": "write", "run": _t_create_artifact,
     "description": ("Create a versioned artifact: a document, code, HTML page or table the user can open and "
                     "revise. In a workspace pass workspace= and thread=; in Main Chat leave them out and the "
                     "artifact is saved globally instead (still versioned, and listed in the Artifacts tab) -- "
                     "do NOT force a workspace to exist for a standalone deliverable like a cover letter, "
                     "comparison table, spec or code file. Pass title=, kind= (one of markdown, code, html, "
                     "table), content= the full text, and summary= one line on what it is. A new title starts "
                     "at v1; saving the same title again makes the next version -- to revise an existing "
                     "artifact, use update_artifact instead. "
                     "Example: {\"workspace\": \"ab12\", \"thread\": \"cd34\", \"title\": \"Cover Letter\", "
                     "\"kind\": \"markdown\", \"content\": \"...\", \"summary\": \"First draft for Acme.\"}."),
     "params": {"type": "object", "properties": {"workspace": _S, "thread": _S, "title": _S,
                                                 "kind": {"type": "string",
                                                          "enum": ["markdown", "code", "html", "table"]},
                                                 "content": _S, "summary": _S,
                                                 "source_files": {"type": "array", "items": _S}},
                "required": ["title", "kind", "content"]}},
    {"name": "update_artifact", "risk": "write", "run": _t_update_artifact,
     "description": ("Save a new version of an artifact already saved. Pass artifact_id= (the artifact's id), "
                     "content= the full new text, and change_note= one short line on what changed. Pass "
                     "workspace= when the artifact lives in a workspace; leave it out for a global artifact "
                     "saved from Main Chat. The title, kind and source files carry over from the old "
                     "version. Example: {\"workspace\": \"ab12\", \"artifact_id\": 3, \"content\": \"...\", "
                     "\"change_note\": \"Tightened the opening.\"}."),
     "params": {"type": "object", "properties": {"workspace": _S,
                                                 "artifact_id": {"description": "The artifact's integer id."},
                                                 "content": _S, "change_note": _S},
                "required": ["artifact_id", "content"]}},
    {"name": "suggest_space_switch", "risk": "write", "run": _t_suggest_space_switch,
     "description": ("Offer to move this conversation between Main Chat and a workspace, INSTEAD of starting "
                     "the work yourself. In Main Chat, call it when the user asks for a multi-file project or "
                     "ongoing multi-version work that belongs in a workspace with files and versions. For a "
                     "single standalone deliverable (one cover letter, one table, one spec, one code file), "
                     "save it right here with create_artifact instead -- no workspace needed. Do NOT call it "
                     "for quick Q&A, life ops, scheduling, or delegation. In a Workspace, call it with target "
                     "\"chat\" when the user asks for general life management, calendar/email delegation, or "
                     "unrelated everyday tasks that belong in Main Chat. It only shows the user a card with "
                     "Move / Stay: they decide, so don't create the workspace yourself and don't start the "
                     "work. Pass target (\"workspace\" from Main Chat, \"chat\" from a Workspace), handoff_goal "
                     "(required: what the work is, in one line), workspace_name (the workspace to move to, or "
                     "to create), reason (why it belongs there), and context_notes (the facts the other side "
                     "needs). Example: {\"target\": \"workspace\", \"workspace_name\": \"Job hunt\", "
                     "\"reason\": \"a cover letter with several versions\", "
                     "\"handoff_goal\": \"Draft a cover letter for the Acme product role\", "
                     "\"context_notes\": \"Resume.pdf is in the workspace.\"}."),
     "params": {"type": "object", "properties": {"target": {"type": "string", "enum": ["workspace", "chat"]},
                                                 "workspace_name": _S, "reason": _S, "handoff_goal": _S,
                                                 "context_notes": _S},
                "required": ["target", "handoff_goal"]}},
]
RELEVANT = r"\bworkspace\b|\bartifact(s)?\b|\bcover letter\b|\bcomparison table\b"


# ---------------------------------------------------------------- live turns: stop / steer

def _live(thread_id, create=False):
    with _lock:
        entry = _LIVE.get(str(thread_id))
        if entry is None and create:
            entry = _LIVE[str(thread_id)] = {"stop": False, "steer": []}
        return entry


def stop_turn(thread_id):
    """Set the stop flag for the turn now running in this thread (False when none is)."""
    entry = _live(thread_id)
    if entry is None:
        return False
    with _lock:
        entry["stop"] = True
    return True


def steer_turn(thread_id, text):
    """Queue a steer for the running turn (drained between steps); kept for the next turn if none is running."""
    entry = _live(thread_id, create=True)
    with _lock:
        entry["steer"].append(str(text or "").strip()[:2000])
    return True


# ---------------------------------------------------------------- the chat turn

def _default_runner(route, msgs, emit, info, ctx, on_note=None, on_update=None, max_steps=16, max_tokens=2400):
    from . import agent
    return agent.run(route, msgs, emit, info=info, ctx=ctx, on_note=on_note, on_update=on_update,
                     max_steps=max_steps, max_tokens=max_tokens)


def run_workspace_turn(ws, thread, text, emit, effort=None, runner=None, client_id=None):
    """One chat turn in a workspace thread. `emit(event, data)` gets, in order: thought (live status
    lines), tool, text (streamed reply), artifact (when one is saved), then done (the stored message
    + artifacts + a collapsed summary). `runner` is the agent-run seam (tests pass a fake); it
    defaults to the real agent.run wrapper. Returns the stored assistant message."""
    ensure_tables()
    ws_id, thread_id = ws["id"], thread["id"]
    effort = effort if effort in EFFORTS else ws.get("default_effort") or "Balanced"
    max_steps, max_tokens = EFFORTS[effort]
    t0 = time.monotonic()
    live = _live(thread_id, create=True)
    text = (text or "").strip()
    history = thread_messages(thread_id)  # before the new user message, like app._chat_worker
    user_msg = add_message(thread_id, "user", text)
    if ws.get("name") == NEW_NAME and not history and len(list_threads(ws_id)) <= 1:
        # "+" makes an unnamed workspace; its first message names it, the way a thread is titled
        ws = update_workspace(ws_id, name=_title_from(text)) or ws
    # the thread's id goes back with the echo: when the app sent no thread_id, the server made this one, and
    # the app must send it with the next message or every message starts a new thread with no history
    emit("user", {"id": user_msg["id"], "text": text, "thread_id": thread_id, "thread_title": thread.get("title") or "",
                  "workspace_name": ws.get("name")})
    history_dicts = [{"role": m["role"], "text": m["content"], "meta": {}} for m in history]
    if thread.get("compacted_summary"):
        history_dicts = history_dicts[-8:]  # only the last 4 turns raw; the rest is in the summary
    from . import persona, router
    context = context_block(ws_id, thread_id)
    bot = _agent_of(ws.get("agent_id") or "theta")["agent_id"]  # the workspace's agent: its prompt, name and apps
    msgs = persona.build(history_dicts, text, bot=bot, context=context, summary="", scoped=True)
    route = router.pick(text, [{"role": m["role"], "content": m["content"]} for m in history])
    thoughts, tools_used, artifacts, text_parts = [], [], [], []

    def on_artifact(a):
        artifacts.append(a)
        emit("artifact", a)

    def drain():
        with _lock:
            out, live["steer"][:] = list(live["steer"]), []
        return out

    ctx = {"bot": bot, "user_text": text,
           "recent_tools": ["workspace_read_file", "workspace_search", "workspace_save_artifact",
                            "create_artifact", "update_artifact", "suggest_space_switch", "start_background_task"],
           "workspace_id": ws_id, "thread_id": thread_id, "on_artifact": on_artifact,
           "stopped": lambda: bool(_live(thread_id) and _live(thread_id)["stop"]),
           "inbox": drain}
    if client_id:
        ctx["client_id"] = client_id
    info = {}

    def on_note(note):
        if note:
            thoughts.append(note)
            emit("thought", {"text": note})

    def on_update(line):
        if line:
            thoughts.append(line)
            emit("thought", {"text": line})

    def _emit(ev, data):
        if ev == "delta":
            chunk = (data or {}).get("text") or ""
            if chunk:
                text_parts.append(chunk)
                emit("text", {"text": chunk})
        elif ev == "tool":
            if (data or {}).get("name"):
                tools_used.append(data["name"])
            emit("tool", data or {})
        elif ev in ("approval", "reset", "route", "progress"):
            emit(ev, data or {})  # passthrough: the phone already knows these shapes

    run = runner or _default_runner
    final = ""
    error = None
    try:
        final = run(route, msgs, _emit, info, ctx, on_note=on_note, on_update=on_update,
                    max_steps=max_steps, max_tokens=max_tokens) or ""
    except Exception as e:  # noqa: BLE001  a failed turn still stores what there is, then reports the error
        from . import models
        error = str(e)[:300]
        if isinstance(e, models.ModelError):
            final = final or ""
    duration_ms = int((time.monotonic() - t0) * 1000)
    stopped = bool(live["stop"])
    if stopped and "(Stopped" not in final:
        final = (final + "\n\n(Stopped.)").strip()
    stored = add_message(thread_id, "assistant", final, thoughts, tools_used, duration_ms)
    with _lock:
        _LIVE.pop(thread_id, None)
    secs = max(1, duration_ms // 1000)
    summary = f"Thought for {secs}s"
    if tools_used:
        summary += f" · {len(tools_used)} tool{'s' if len(tools_used) != 1 else ''} used"
    if thoughts:
        summary += f" · {thoughts[-1][:80]}"
    done = {"message": stored, "artifacts": artifacts, "cards": list(ctx.get("cards") or []),
            "summary": summary, "stopped": stopped, "duration_ms": duration_ms}
    if error:
        done["error"] = error
        emit("error", {"error": error})
    emit("done", done)
    return stored


# ---------------------------------------------------------------- background handoff

def run_artifact_background(ws_id, artifact_id, goal=None, ping_chat=None):
    """Hand an artifact's next step to a background task (bg_tasks.start): the result lands in the
    main Theta chat + push, and the new artifact version appears in the workspace (or, for a global
    artifact, as a new global version). `ws_id` is "" for a global artifact. `ping_chat` is the
    Workspace -> Primary Chat opt-in: True posts one concise status message in Primary Chat with
    the new artifact version attached once the run saves it (bg_tasks._maybe_ping_chat); False
    never pings; None defaults to on for a workspace artifact, off for a global one."""
    from . import bg_tasks
    a = get_artifact_by_id(artifact_id)
    if not a or (ws_id and a["workspace_id"] != str(ws_id)):
        raise ToolError("no such artifact in this workspace")
    goal = (str(goal or "").strip() or
            f"Improve the artifact \"{a['title']}\" (v{a['version']})"
            + (f" in workspace {ws_id}." if ws_id else " (a global artifact)."))
    scoped = f"Workspace id: {ws_id}\n" if ws_id else "Global artifact (no workspace).\n"
    man = f"Workspace files (manifest):\n{manifest(ws_id) or '(no files)'}\n\n" if ws_id else ""
    save_with = (f"save it with update_artifact with artifact_id={a['id']} and workspace={ws_id} "
                 if ws_id else
                 f"save it with update_artifact with artifact_id={a['id']} (leave workspace out: "
                 f"it is a global artifact) ")
    full_goal = (f"{goal}\n\n{scoped}Artifact: {a['title']} (v{a['version']}, kind {a['kind']})\n"
                 f"Current content:\n{a['content'][:4000]}\n\n"
                 f"{man}"
                 f"When you have the new version, {save_with}"
                 f"and a short change_note saying what changed.")
    title = f"Workspace: {a['title']}" if ws_id else a['title']
    return bg_tasks.start(bot="theta", title=title, goal=full_goal, ping_chat=ping_chat,
                          workspace_id=ws_id or "", artifact_id=a["id"])


# ---------------------------------------------------------------- routes

def _sse(event, data):
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode()


def _body(req):
    from .app import HTTPError
    try:
        return req.json()
    except Exception as e:  # noqa: BLE001
        raise HTTPError(400, "body must be a JSON object") from e


def _err404(what):
    from .app import HTTPError
    raise HTTPError(404, f"no such {what}")


def route(req, start):
    """One dispatcher for /api/workspaces and everything under /api/workspaces/ (signed-in only)."""
    from .app import HTTPError, respond_json
    import queue
    ensure_tables()
    m, path = req.method, req.path.rstrip("/") or "/api/workspaces"
    rest = path[len("/api/workspaces"):]
    parts = [p for p in rest.split("/") if p]

    def need_ws():
        ws = _get_ws(parts[0]) if parts else None
        if not ws:
            _err404("workspace")
        return ws

    def need_thread(ws):
        t = _get_thread(ws["id"], parts[2]) if len(parts) > 2 else None
        if not t:
            _err404("thread")
        return t

    # -- /api/workspaces
    if not parts:
        if m == "GET":
            out = []
            for w in list_workspaces():
                d = dict(w)
                c = db._conn()
                d["files"] = c.execute("SELECT COUNT(*) FROM workspace_files WHERE workspace_id = ?",
                                       (w["id"],)).fetchone()[0]
                d["artifacts"] = c.execute("SELECT COUNT(*) FROM workspace_artifacts WHERE workspace_id = ?",
                                           (w["id"],)).fetchone()[0]
                d["threads"] = c.execute("SELECT COUNT(*) FROM workspace_threads WHERE workspace_id = ?",
                                         (w["id"],)).fetchone()[0]
                out.append(d)
            return respond_json(start, {"workspaces": out, "archived": archived_workspaces()})
        if m == "POST":
            b = _body(req)
            try:
                ws = create_workspace(b.get("name"), b.get("instructions") or "", b.get("default_effort") or "Balanced",
                                      b.get("agent_id") or "theta")
            except ToolError as e:
                raise HTTPError(400, str(e)) from e
            return respond_json(start, {"workspace": ws}, status=201)
        raise HTTPError(405, "method not allowed")

    # -- /api/workspaces/handoff/accept (before need_ws: "handoff" is not a workspace id)
    if parts == ["handoff", "accept"]:
        if m == "POST":
            b = _body(req)
            try:
                return respond_json(start, accept_handoff_packet(b.get("packet_id")))
            except ToolError as e:
                raise HTTPError(404, str(e)) from e
        raise HTTPError(405, "method not allowed")

    ws = need_ws()

    # -- /api/workspaces/<id>
    if len(parts) == 1:
        if m == "GET":
            out = dict(ws)
            out["files"] = list_files(ws["id"])
            out["threads"] = list_threads(ws["id"])
            out["artifacts"] = artifacts(ws["id"])
            return respond_json(start, {"workspace": out})
        if m == "POST" or m == "PATCH":  # POST is the historical rename/update; PATCH is the same update
            b = _body(req)
            try:
                return respond_json(start, {"workspace": update_workspace(ws["id"], b.get("name"), b.get("instructions"),
                                                                          b.get("default_effort"), b.get("agent_id"))})
            except ToolError as e:
                raise HTTPError(400, str(e)) from e
        if m == "DELETE":
            delete_workspace(ws["id"])
            return respond_json(start, {"ok": True})
        raise HTTPError(405, "method not allowed")

    seg = parts[1]

    # -- files
    if seg == "files":
        if len(parts) == 2:
            if m == "GET":
                return respond_json(start, {"files": list_files(ws["id"])})
            if m == "POST":
                b = _body(req)
                if not (b.get("name") or "").strip():
                    raise HTTPError(400, "name is required")
                try:
                    f = add_file(ws["id"], b["name"], b.get("content"), b.get("mime") or "", b.get("url"))
                except ToolError as e:
                    raise HTTPError(400, str(e)) from e
                return respond_json(start, {"file": f}, status=201)
            raise HTTPError(405, "method not allowed")
        if len(parts) == 3 and m == "DELETE":
            try:
                delete_file(ws["id"], parts[2])
            except ToolError as e:
                raise HTTPError(404, str(e)) from e
            return respond_json(start, {"ok": True})
        raise HTTPError(405, "method not allowed")

    # -- threads
    if seg == "threads":
        if len(parts) == 2:
            if m == "GET":
                return respond_json(start, {"threads": list_threads(ws["id"])})
            if m == "POST":
                b = _body(req)
                return respond_json(start, {"thread": create_thread(ws["id"], b.get("title") or "")}, status=201)
            raise HTTPError(405, "method not allowed")
        t = need_thread(ws)
        if len(parts) == 3:
            if m == "GET":
                return respond_json(start, {"thread": get_thread_with_messages(ws["id"], t["id"])})
            raise HTTPError(405, "method not allowed")
        if len(parts) == 4 and m == "POST":
            b = _body(req)
            if seg == "threads" and parts[3] == "branch":
                if b.get("message_id") is None:
                    raise HTTPError(400, "message_id is required")
                try:
                    return respond_json(start, {"thread": branch_thread(ws["id"], t["id"], b["message_id"])}, status=201)
                except ToolError as e:
                    raise HTTPError(404, str(e)) from e
            if parts[3] == "rewind":
                if b.get("message_id") is None:
                    raise HTTPError(400, "message_id is required")
                try:
                    return respond_json(start, {"thread": rewind_thread(ws["id"], t["id"], b["message_id"])})
                except ToolError as e:
                    raise HTTPError(404, str(e)) from e
        raise HTTPError(405, "method not allowed")

    # -- chat
    if seg == "chat":
        if len(parts) == 2 and m == "POST":
            b = _body(req)
            text = (b.get("text") or "").strip()
            if not text:
                raise HTTPError(400, "text is required")
            tid = b.get("thread_id")
            t = _get_thread(ws["id"], tid) if tid else None
            if tid and not t:
                _err404("thread")
            if not t:
                t = create_thread(ws["id"], title=text[:60])
            effort = b.get("effort") or ws["default_effort"]
            q = queue.Queue()

            def work():
                try:
                    run_workspace_turn(ws, t, text, lambda e, d: q.put((e, d)), effort=effort,
                                       client_id=b.get("client_id"))
                except Exception as e:  # noqa: BLE001  the stream reports it, it never hangs
                    q.put(("error", {"error": f"{type(e).__name__}: {str(e)[:200]}"}))
            threading.Thread(target=work, name="workspace-chat", daemon=True).start()

            def gen():
                yield b": stream open\n\n"
                while True:
                    ev, data = q.get()
                    yield _sse(ev, data)
                    if ev in ("done", "error"):
                        return
            start("200 OK", [("Content-Type", "text/event-stream; charset=utf-8"),
                             ("Cache-Control", "no-cache, no-transform"), ("X-Accel-Buffering", "no")])
            return gen()
        if len(parts) == 3 and m == "POST" and parts[2] == "stop":
            b = _body(req)
            return respond_json(start, {"ok": True, "stopped": stop_turn(b.get("thread_id"))})
        if len(parts) == 3 and m == "POST" and parts[2] == "steer":
            b = _body(req)
            if not (b.get("text") or "").strip():
                raise HTTPError(400, "text is required")
            steer_turn(b.get("thread_id"), b["text"])
            return respond_json(start, {"ok": True, "queued": True})
        raise HTTPError(405, "method not allowed")

    # -- compact
    if seg == "compact" and len(parts) == 2 and m == "POST":
        b = _body(req)
        tid = b.get("thread_id")
        t = _get_thread(ws["id"], tid) if tid else None
        if tid and not t:
            _err404("thread")
        if not t:
            threads = list_threads(ws["id"])
            if not threads:
                raise HTTPError(404, "no thread to compact")
            t = threads[0]
        t = compact_thread(ws["id"], t["id"])
        return respond_json(start, {"thread": t, "gauge": context_gauge(ws["id"], t["id"])})

    # -- artifacts
    if seg == "artifacts":
        if len(parts) == 2 and m == "GET":
            return respond_json(start, {"artifacts": artifacts(ws["id"], req.query.get("thread"))})
        if len(parts) == 3 and m == "GET":
            a = get_artifact(ws["id"], parts[2])
            if not a:
                _err404("artifact")
            return respond_json(start, {"artifact": a})
        if len(parts) == 4 and m == "POST" and parts[3] == "run-background":
            b = _body(req)
            try:
                rec = run_artifact_background(ws["id"], parts[2], b.get("goal"), ping_chat=b.get("ping_chat"))
            except ToolError as e:
                raise HTTPError(400, str(e)) from e
            return respond_json(start, {"task": rec})
        raise HTTPError(405, "method not allowed")

    # -- memory / instructions
    if seg == "memory" and len(parts) == 2 and m == "POST":
        b = _body(req)
        try:
            ws = memory_op(ws["id"], b.get("op"), b.get("fact"), b.get("index"))
        except ToolError as e:
            raise HTTPError(400, str(e)) from e
        return respond_json(start, {"workspace": ws})
    if seg == "instructions" and len(parts) == 2 and m == "POST":
        b = _body(req)
        if not isinstance(b.get("text"), str):
            raise HTTPError(400, "text is required")
        return respond_json(start, {"workspace": set_instructions(ws["id"], b["text"])})

    raise HTTPError(404, "unknown workspace route")


def artifacts_route(req, start):
    """The global artifact list for the Projects > Artifacts tab (and any sheet that needs one
    artifact without knowing its workspace first):
        GET  /api/artifacts[?workspace_id=&thread=&title=&limit=]  newest first, each row with workspace_name
        GET  /api/artifacts/<id>                                    one artifact, any scope
        POST /api/artifacts/<id>/run-background {goal?}              hand it to a background task
    The per-workspace GET /api/workspaces/<id>/artifacts stays as-is."""
    from .app import HTTPError, respond_json
    ensure_tables()
    m, path = req.method, req.path.rstrip("/") or "/api/artifacts"
    rest = path[len("/api/artifacts"):]
    parts = [p for p in rest.split("/") if p]
    if not parts:
        if m == "GET":
            q = req.query or {}
            return respond_json(start, {"artifacts": list_artifacts(
                workspace_id=q.get("workspace_id"), thread_id=q.get("thread"),
                title=q.get("title"), limit=q.get("limit"))})
        raise HTTPError(405, "method not allowed")
    a = get_artifact_by_id(parts[0])
    if not a:
        _err404("artifact")
    if len(parts) == 1:
        if m == "GET":
            d = dict(a)
            d["workspace_name"] = (_get_ws(a["workspace_id"]) or {}).get("name") if a["workspace_id"] else None
            return respond_json(start, {"artifact": d})
        raise HTTPError(405, "method not allowed")
    if len(parts) == 2 and parts[1] == "run-background" and m == "POST":
        b = _body(req)
        try:
            rec = run_artifact_background(a["workspace_id"], a["id"], b.get("goal"), ping_chat=b.get("ping_chat"))
        except ToolError as e:
            raise HTTPError(400, str(e)) from e
        return respond_json(start, {"task": rec})
    raise HTTPError(404, "unknown artifact route")


ROUTES = {"/api/workspaces": route, "/api/workspaces/": route,
          "/api/artifacts": artifacts_route, "/api/artifacts/": artifacts_route}
