"""Notes and tasks (server/connectors.py): Notion (an internal integration token), Todoist (the API token) and Obsidian
(a vault kept in a Google Drive folder, read and written through the user's Google sign-in).

Tools: notion_search, notion_read, notion_append, todoist_tasks, todoist_add, todoist_done (+ todoist_reopen, its
undo), obsidian_search, obsidian_read, obsidian_add. Page and task text is outside text."""
import re
import urllib.parse

from . import connectors as C
from .tools import ToolError

# ---------------------------------------------------------------- Notion

NO = "https://api.notion.com/v1"


def _no(c, path, method="GET", body=None):
    return C.http(method, NO + path, headers={**C.bearer(c), "Notion-Version": "2022-06-28"}, body=body)


def _nid(v):
    s = str(v or "").replace("-", "")
    m = re.findall(r"[0-9a-f]{32}", s)
    if not m:
        raise ToolError("give a Notion page link or id (from notion_search)")
    return m[-1]


def _title(p):
    for v in (p.get("properties") or {}).values():
        if v.get("type") == "title":
            return "".join(t.get("plain_text", "") for t in v.get("title") or []) or "(untitled)"
    return "".join(t.get("plain_text", "") for t in p.get("title") or []) or "(untitled)"


def _notion_search(args, ctx):
    c = C.need("notion")
    rs = _no(c, "/search", "POST", {"query": str(args.get("query") or "")[:200], "page_size": 12}).get("results") or []
    if not rs:
        return "Nothing in Notion matches (only pages shared with the Theta integration are searchable)."
    return "Notion:\n" + "\n".join(f"- {_title(p)} ({p['object']}, edited {p.get('last_edited_time', '')[:10]}) id={p['id']} {p.get('url', '')}" for p in rs)


def _rich(b):
    t = b.get(b.get("type"), {}) or {}
    txt = "".join(x.get("plain_text", "") for x in t.get("rich_text") or [])
    kind = b.get("type")
    if kind and kind.startswith("heading"):
        return "#" * int(kind[-1]) + " " + txt
    if kind in ("bulleted_list_item", "numbered_list_item"):
        return "- " + txt
    if kind == "to_do":
        return ("- [x] " if t.get("checked") else "- [ ] ") + txt
    return txt


def _notion_read(args, ctx):
    c = C.need("notion")
    pid = _nid(args.get("page"))
    page = _no(c, f"/pages/{pid}")
    blocks = _no(c, f"/blocks/{pid}/children?page_size=100").get("results") or []
    body = "\n".join(x for x in (_rich(b) for b in blocks) if x)
    return f"# {_title(page)}\n{body[:9000] or '(empty page)'}"


def _notion_append(args, ctx):
    c = C.need("notion")
    pid = _nid(args.get("page"))
    lines = [ln for ln in str(args.get("text") or "").split("\n") if ln.strip()][:50]
    if not lines:
        raise ToolError("text is empty")
    kids = [{"object": "block", "type": "to_do" if ln.startswith("- [ ]") else "bulleted_list_item" if ln.startswith("- ") else "paragraph",
             **{("to_do" if ln.startswith("- [ ]") else "bulleted_list_item" if ln.startswith("- ") else "paragraph"):
                {"rich_text": [{"type": "text", "text": {"content": re.sub(r"^- (\[ \] )?", "", ln)[:1900]}}]}}} for ln in lines]
    _no(c, f"/blocks/{pid}/children", "PATCH", {"children": kids})
    return f"Added {len(kids)} line{'s' if len(kids) != 1 else ''} to the Notion page."


C.register({"id": "notion", "name": "Notion", "cat": "Productivity", "kind": "key", "what": "Search, read and add to your pages",
            "fields": [{"key": "token", "label": "Integration secret", "secret": True, "placeholder": "ntn_…"}],
            "check": lambda c: _no(c, "/users/me").get("name") or "Notion", "link": "https://www.notion.so/profile/integrations",
            "how": "In Notion: Settings > Connections > Develop or manage integrations > New integration (Internal). Copy "
                   "its secret and paste it here. Then, on each page Theta may use, open ••• > Connections and add it."})

# ---------------------------------------------------------------- Todoist

TD = "https://api.todoist.com/api/v1"


def _td(c, path, method="GET", body=None):
    return C.http(method, TD + path, headers=C.bearer(c), body=body)


def _items(j):
    return (j.get("results") if isinstance(j, dict) else j) or []


def _todoist_tasks(args, ctx):
    c = C.need("todoist")
    q = str(args.get("filter") or "today | overdue")[:200]
    ts = _items(_td(c, "/tasks/filter?query=" + urllib.parse.quote(q)))
    if not ts:
        return f"Todoist: nothing for {q!r}."
    return f"Todoist ({q}):\n" + "\n".join(
        f"- {t['content']}{' (due ' + ((t.get('due') or {}).get('string') or (t.get('due') or {}).get('date') or '') + ')' if t.get('due') else ''}"
        f"{' p' + str(5 - int(t.get('priority', 1))) if int(t.get('priority', 1)) > 1 else ''} id={t['id']}" for t in ts[:40])


def _todoist_add(args, ctx):
    c = C.need("todoist")
    content = str(args.get("content") or "").strip()[:500]
    if not content:
        raise ToolError("content is empty")
    body = {"content": content}
    if args.get("due"):
        body["due_string"] = str(args["due"])[:100]
    t = _td(c, "/tasks", "POST", body)
    return f"Added to Todoist: {content}" + (f" (due {(t.get('due') or {}).get('string', args.get('due'))})" if args.get("due") else "") + f" id={t.get('id')}"


def _todoist_done(args, ctx):
    c = C.need("todoist")
    tid = re.sub(r"[^\w-]", "", str(args.get("task_id") or ""))
    if not tid:
        raise ToolError("task_id is required (from todoist_tasks)")
    _td(c, f"/tasks/{tid}/close", "POST", {})
    try:
        from . import undo
        undo.offer(ctx, "Checked it off in Todoist.", "the task, back on your list", [("todoist_reopen", {"task_id": tid})], "It's back on your list.")
    except Exception:  # noqa: BLE001
        pass
    return "Checked off in Todoist."


def _todoist_reopen(args, ctx):
    c = C.need("todoist")
    tid = re.sub(r"[^\w-]", "", str(args.get("task_id") or ""))
    _td(c, f"/tasks/{tid}/reopen", "POST", {})
    return "It's back on the Todoist list."


def _td_home(c, now):
    ts = _items(_td(c, "/tasks/filter?query=" + urllib.parse.quote("today | overdue")))
    if not ts:
        return []
    return [{"title": f"{len(ts)} task{'s' if len(ts) != 1 else ''} today", "sub": " · ".join(t["content"] for t in ts[:2])[:90],
             "url": "https://app.todoist.com/app/today"}]


C.register({"id": "todoist", "name": "Todoist", "cat": "Productivity", "kind": "key", "what": "Add, sort and finish your tasks",
            "fields": [{"key": "token", "label": "API token", "secret": True}], "home": _td_home,
            "check": lambda c: (_td(c, "/user") or {}).get("full_name") or (_td(c, "/user") or {}).get("email") or "Todoist",
            "link": "https://app.todoist.com/app/settings/integrations/developer",
            "how": "In Todoist: Settings > Integrations > Developer > copy your API token, then paste it here."})

# ---------------------------------------------------------------- Obsidian, in a Google Drive folder


def _vault():
    c = C.need("obsidian")
    from . import google
    google._need("drive")
    return c, google


def _vault_id(g, name):
    q = f"mimeType = 'application/vnd.google-apps.folder' and name = '{name.replace(chr(39), '')}' and trashed = false"
    fs = g.api("GET", g.DRIVE + "/files", params={"q": q, "fields": "files(id,name)", "pageSize": 5}).get("files") or []
    if not fs:
        raise ToolError(f"there's no Google Drive folder named {name!r}")
    return fs[0]["id"]


def _ob_check(c):
    from . import google
    if not google.connected("drive"):
        raise ValueError("connect Google Drive first (Settings > Apps > Google Drive); the vault is read from there")
    c["folder_id"] = _vault_id(google, c["folder"])
    return c["folder"]


def _obsidian_search(args, ctx):
    c, g = _vault()
    q = str(args.get("query") or "").replace("'", " ")[:120]
    fs = g.api("GET", g.DRIVE + "/files", params={"q": f"fullText contains '{q}' and trashed = false and name contains '.md'",
                                                  "fields": "files(id,name,modifiedTime,parents)", "pageSize": 20}).get("files") or []
    if not fs:
        return f"No notes in the vault match {q!r}."
    return "Notes:\n" + "\n".join(f"- {f['name'][:-3]} (edited {f['modifiedTime'][:10]}) id={f['id']}" for f in fs)


def _note_file(g, c, name):
    n = str(name or "").strip().removesuffix(".md").replace("'", "")[:150]
    if not n:
        raise ToolError("give the note's name")
    fs = g.api("GET", g.DRIVE + "/files", params={"q": f"name = '{n}.md' and trashed = false", "fields": "files(id,name)", "pageSize": 3}).get("files") or []
    return n, (fs[0]["id"] if fs else None)


def _obsidian_read(args, ctx):
    c, g = _vault()
    n, fid = _note_file(g, c, args.get("note"))
    if not fid:
        return f"There's no note called {n!r}."
    return f"# {n}\n" + g.api("GET", g.DRIVE + f"/files/{fid}", params={"alt": "media"}, raw=True).decode("utf-8", "replace")[:12000]


def _obsidian_add(args, ctx):
    c, g = _vault()
    n, fid = _note_file(g, c, args.get("note"))
    text = str(args.get("text") or "").strip()
    if not text:
        raise ToolError("text is empty")
    up = "https://www.googleapis.com/upload/drive/v3/files"
    if fid:
        old = g.api("GET", g.DRIVE + f"/files/{fid}", params={"alt": "media"}, raw=True).decode("utf-8", "replace")
        g.api("PATCH", f"{up}/{fid}?uploadType=media", (old.rstrip("\n") + "\n\n" + text + "\n").encode(), headers={"Content-Type": "text/markdown"})
        return f"Added to {n}."
    meta = g.api("POST", g.DRIVE + "/files", {"name": n + ".md", "parents": [c["folder_id"]], "mimeType": "text/markdown"})
    g.api("PATCH", f"{up}/{meta['id']}?uploadType=media", (text + "\n").encode(), headers={"Content-Type": "text/markdown"})
    return f"Made the note {n} in the vault."


C.register({"id": "obsidian", "name": "Obsidian", "cat": "Productivity", "kind": "key", "what": "Read and add to your vault",
            "fields": [{"key": "folder", "label": "Vault folder in Google Drive", "placeholder": "Obsidian Vault"}], "check": _ob_check,
            "link": "https://obsidian.md",
            "how": "Theta reads your vault from Google Drive. Keep the vault in a Drive folder (Google Drive for desktop, or a "
                   "sync plugin like Remotely Save), connect Google Drive, and type the folder's name here."})

_S = {"type": "string"}
TOOLS = [
    {"name": "notion_search", "risk": "read", "untrusted": True, "run": _notion_search, "description": "Search the user's Notion pages and databases.",
     "params": {"type": "object", "properties": {"query": _S}}},
    {"name": "notion_read", "risk": "read", "untrusted": True, "run": _notion_read, "description": "Read a Notion page (link or id).",
     "params": {"type": "object", "properties": {"page": _S}, "required": ["page"]}},
    {"name": "notion_append", "risk": "write", "run": _notion_append, "description": "Add lines to the end of a Notion page ('- ' bullets, '- [ ] ' to-dos).",
     "params": {"type": "object", "properties": {"page": _S, "text": _S}, "required": ["page", "text"]}},
    {"name": "todoist_tasks", "risk": "read", "untrusted": True, "run": _todoist_tasks,
     "description": "Todoist tasks for a filter (default 'today | overdue'; e.g. '7 days', '#Work', 'p1').",
     "params": {"type": "object", "properties": {"filter": _S}}},
    {"name": "todoist_add", "risk": "write", "run": _todoist_add, "description": "Add a Todoist task; due in plain words ('tomorrow 5pm', 'every friday').",
     "params": {"type": "object", "properties": {"content": _S, "due": _S}, "required": ["content"]}},
    {"name": "todoist_done", "risk": "write", "run": _todoist_done, "description": "Check off a Todoist task (undoable from its receipt).",
     "params": {"type": "object", "properties": {"task_id": _S}, "required": ["task_id"]}},
    {"name": "todoist_reopen", "risk": "write", "run": _todoist_reopen, "description": "Put a checked-off Todoist task back (the undo for todoist_done).",
     "params": {"type": "object", "properties": {"task_id": _S}, "required": ["task_id"]}},
    {"name": "obsidian_search", "risk": "read", "untrusted": True, "run": _obsidian_search, "description": "Search the user's Obsidian notes.",
     "params": {"type": "object", "properties": {"query": _S}, "required": ["query"]}},
    {"name": "obsidian_read", "risk": "read", "untrusted": True, "run": _obsidian_read, "description": "Read an Obsidian note by name.",
     "params": {"type": "object", "properties": {"note": _S}, "required": ["note"]}},
    {"name": "obsidian_add", "risk": "write", "run": _obsidian_add, "description": "Add text to the end of an Obsidian note (made if it doesn't exist).",
     "params": {"type": "object", "properties": {"note": _S, "text": _S}, "required": ["note", "text"]}},
]
RELEVANT = r"\b(notion|todoist|to-?dos?|tasks?|obsidian|vault|notes?|wiki|journal)\b"
