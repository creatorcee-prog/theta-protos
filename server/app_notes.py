"""Notes and tasks (server/connectors.py): Notion (an internal integration token), Todoist (the API token) and Obsidian
(a vault kept in a Google Drive folder, read and written through the user's Google sign-in).

Tools: notion_search, notion_read, notion_append, todoist_tasks, todoist_add, todoist_done (+ todoist_reopen, its
undo), obsidian_search, obsidian_read, obsidian_add. Page and task text is outside text."""
import json
import os
import re
import secrets
import shutil
import subprocess
import time
import urllib.parse
from datetime import datetime
from pathlib import Path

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

# ---------------------------------------------------------------- Obsidian (local vault on desktop, Google Drive fallback)

DEFAULT_LOCAL_VAULT = Path.home() / "Documents" / "Theta Vault"


def _obsidian_config_path():
    return Path.home() / ".config" / "obsidian" / "obsidian.json"


def _discover_local_vaults():
    """Find Obsidian vaults registered in ~/.config/obsidian/obsidian.json plus ~/Documents/Theta Vault."""
    found = []
    seen = set()
    cfg = _obsidian_config_path()
    if cfg.is_file():
        try:
            data = json.loads(cfg.read_text(encoding="utf-8"))
            for _vid, info in (data.get("vaults") or {}).items():
                p = Path(str((info or {}).get("path") or "")).expanduser()
                if p.is_dir():
                    sp = str(p.resolve())
                    if sp not in seen:
                        seen.add(sp)
                        found.append({"name": p.name, "path": sp, "open": bool((info or {}).get("open"))})
        except Exception:
            pass
    if DEFAULT_LOCAL_VAULT.is_dir():
        sp = str(DEFAULT_LOCAL_VAULT.resolve())
        if sp not in seen:
            found.append({"name": DEFAULT_LOCAL_VAULT.name, "path": sp, "open": False})
    return found


def _register_in_obsidian(vault_path):
    """Ensure vault_path is registered in ~/.config/obsidian/obsidian.json so Obsidian opens it cleanly."""
    try:
        cfg = _obsidian_config_path()
        cfg.parent.mkdir(parents=True, exist_ok=True)
        data = json.loads(cfg.read_text(encoding="utf-8")) if cfg.is_file() else {}
        vaults = data.setdefault("vaults", {})
        sp = str(Path(vault_path).resolve())
        for info in vaults.values():
            if isinstance(info, dict) and str(Path(info.get("path") or "").expanduser().resolve()) == sp:
                return
        vid = secrets.token_hex(8)
        vaults[vid] = {"path": sp, "ts": int(time.time() * 1000)}
        cfg.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except Exception:
        pass


def _is_local_path_spec(folder):
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return False
    s = str(folder or "").strip()
    if not s:
        return True
    if s.startswith(("~", "/", "./", "../")):
        return True
    return Path(os.path.expanduser(s)).is_dir()


def _local_vault_dir(c=None):
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return None
    c = c if c is not None else (C.cred("obsidian") or {})
    raw = (c.get("local_path") or (c.get("folder") if c.get("mode") == "local" else "") or "").strip()
    if not raw:
        return None
    p = Path(os.path.expanduser(raw)).resolve()
    return p if p.is_dir() else None


def _vault():
    c = C.need("obsidian")
    lv = _local_vault_dir(c)
    if lv is not None:
        return c, lv
    from . import google
    google._need("drive")
    return c, google


def _vault_id(g, name):
    q = f"mimeType = 'application/vnd.google-apps.folder' and name = '{name.replace(chr(39), '')}' and trashed = false"
    fs = g.api("GET", g.DRIVE + "/files", params={"q": q, "fields": "files(id,name)", "pageSize": 5}).get("files") or []
    if not fs:
        raise ToolError(f"there's no Google Drive folder named {name!r}")
    return fs[0]["id"]


def link_local_vault(path_str=None, sync_memory=True):
    """Create (if needed), register, and link a local Obsidian vault, and transfer Theta Memory into it."""
    raw = (path_str or "").strip() or str(DEFAULT_LOCAL_VAULT)
    p = Path(os.path.expanduser(raw)).resolve()
    p.mkdir(parents=True, exist_ok=True)
    (p / ".obsidian").mkdir(exist_ok=True)
    _register_in_obsidian(p)
    C.save("obsidian", {"folder": str(p), "local_path": str(p), "mode": "local", "account": p.name})
    res = {"ok": True, "path": str(p), "name": p.name}
    if sync_memory:
        from . import memory
        res["memory"] = memory.sync_to_obsidian(include_summaries=True)
    try:
        from . import vault_rag
        res["index"] = vault_rag.reindex(p)
    except Exception:
        pass
    return res


def _ob_check(c):
    folder = str(c.get("folder") or "").strip()
    if _is_local_path_spec(folder):
        p = Path(os.path.expanduser(folder or str(DEFAULT_LOCAL_VAULT))).resolve()
        p.mkdir(parents=True, exist_ok=True)
        (p / ".obsidian").mkdir(exist_ok=True)
        _register_in_obsidian(p)
        c["folder"] = str(p)
        c["local_path"] = str(p)
        c["mode"] = "local"
        try:
            from . import memory
            memory.sync_to_obsidian(include_summaries=True)
        except Exception:
            pass
        return p.name
    from . import google
    if not google.connected("drive"):
        raise ValueError("enter a local folder path (e.g. ~/Documents/Theta Vault), or connect Google Drive first")
    c["folder_id"] = _vault_id(google, folder)
    return folder


def _safe_note_path(vault, name):
    clean = str(name or "").strip().removesuffix(".md").replace("\\", "/").strip("/")
    if not clean or ".." in clean.split("/"):
        raise ToolError("give a valid note name")
    target = (vault / (clean + ".md")).resolve()
    if vault not in target.parents:
        raise ToolError("note path must stay inside the vault")
    return clean, target


def _obsidian_search(args, ctx):
    c, g = _vault()
    q = str(args.get("query") or "").strip()[:120]
    if isinstance(g, Path):
        if q:
            try:
                from . import vault_rag
                sem = vault_rag.search(q, top_k=8, min_score=0.28)
                if sem:
                    return "Relevant Obsidian notes (semantic + keyword match):\n" + "\n".join(
                        f"- {h['note']} (score {h['score']}): {h['snippet'][:220].replace(chr(10), ' ')}" for h in sem
                    )
            except Exception:
                pass
        ql = q.lower()
        hits = []
        for md in sorted(g.rglob("*.md")):
            if any(part.startswith(".") for part in md.relative_to(g).parts):
                continue
            rel = str(md.relative_to(g))[:-3]
            try:
                txt = md.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            if not ql or ql in rel.lower() or ql in txt.lower():
                mtime = datetime.fromtimestamp(md.stat().st_mtime).strftime("%Y-%m-%d")
                hits.append(f"- {rel} (edited {mtime})")
                if len(hits) >= 25:
                    break
        return ("Notes:\n" + "\n".join(hits)) if hits else f"No notes in the vault match {q!r}."
    q = q.replace("'", " ")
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
    if isinstance(g, Path):
        n, p = _safe_note_path(g, args.get("note"))
        if not p.is_file():
            matches = [m for m in g.rglob("*.md") if m.stem.lower() == Path(n).name.lower()]
            if not matches:
                return f"There's no note called {n!r}."
            p = matches[0]
            n = str(p.relative_to(g))[:-3]
        return f"# {n}\n" + p.read_text(encoding="utf-8", errors="replace")[:12000]
    n, fid = _note_file(g, c, args.get("note"))
    if not fid:
        return f"There's no note called {n!r}."
    return f"# {n}\n" + g.api("GET", g.DRIVE + f"/files/{fid}", params={"alt": "media"}, raw=True).decode("utf-8", "replace")[:12000]


def _obsidian_add(args, ctx):
    c, g = _vault()
    text = str(args.get("text") or "").strip()
    if not text:
        raise ToolError("text is empty")
    if isinstance(g, Path):
        n, p = _safe_note_path(g, args.get("note"))
        p.parent.mkdir(parents=True, exist_ok=True)
        if p.is_file():
            old = p.read_text(encoding="utf-8", errors="replace")
            p.write_text(old.rstrip("\n") + "\n\n" + text + "\n", encoding="utf-8")
            return f"Added to {n}."
        p.write_text(text + "\n", encoding="utf-8")
        return f"Made the note {n} in the vault."
    n, fid = _note_file(g, c, args.get("note"))
    up = "https://www.googleapis.com/upload/drive/v3/files"
    if fid:
        old = g.api("GET", g.DRIVE + f"/files/{fid}", params={"alt": "media"}, raw=True).decode("utf-8", "replace")
        g.api("PATCH", f"{up}/{fid}?uploadType=media", (old.rstrip("\n") + "\n\n" + text + "\n").encode(), headers={"Content-Type": "text/markdown"})
        return f"Added to {n}."
    meta = g.api("POST", g.DRIVE + "/files", {"name": n + ".md", "parents": [c["folder_id"]], "mimeType": "text/markdown"})
    g.api("PATCH", f"{up}/{meta['id']}?uploadType=media", (text + "\n").encode(), headers={"Content-Type": "text/markdown"})
    return f"Made the note {n} in the vault."


def _r_obsidian_status(req, start):
    from .app import respond_json
    lv = _local_vault_dir()
    return respond_json(start, {
        "linked": lv is not None,
        "path": str(lv) if lv else "",
        "name": lv.name if lv else "",
        "default_path": str(DEFAULT_LOCAL_VAULT),
        "memory_file": str(lv / "Memory" / "Theta Memory.md") if lv else "",
        "obsidian_installed": bool(shutil.which("obsidian")),
        "vaults": _discover_local_vaults(),
    })


def _r_obsidian_link(req, start):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    b = req.json() or {}
    res = link_local_vault(b.get("path"), sync_memory=True)
    return respond_json(start, res)


def _r_obsidian_sync(req, start):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    from . import memory
    return respond_json(start, memory.sync_to_obsidian(include_summaries=True))


def _r_obsidian_open(req, start):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    lv = _local_vault_dir()
    if not lv:
        return respond_json(start, {"ok": False, "error": "No local Obsidian vault linked yet."}, 400)
    b = req.json() or {}
    target = (lv / "Memory" / "Theta Memory.md") if b.get("memory", True) else lv
    uri = "obsidian://open?path=" + urllib.parse.quote(str(target), safe="")
    opener = shutil.which("xdg-open")
    if opener:
        subprocess.Popen([opener, uri], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return respond_json(start, {"ok": True, "uri": uri})
    return respond_json(start, {"ok": False, "error": "xdg-open not available", "uri": uri}, 500)


def _r_obsidian_reindex(req, start):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    from . import vault_rag
    return respond_json(start, vault_rag.reindex(max_new_embeds=200))


ROUTES = {
    "/api/obsidian/status": _r_obsidian_status,
    "/api/obsidian/link": _r_obsidian_link,
    "/api/obsidian/sync": _r_obsidian_sync,
    "/api/obsidian/open": _r_obsidian_open,
    "/api/obsidian/reindex": _r_obsidian_reindex,
}


C.register({"id": "obsidian", "name": "Obsidian", "cat": "Productivity", "kind": "key", "what": "Read, write & sync Memory to your vault",
            "fields": [{"key": "folder", "label": "Local vault folder (or Drive folder)", "placeholder": "~/Documents/Theta Vault"}], "check": _ob_check,
            "link": "https://obsidian.md",
            "how": "On your PC, enter any local folder path (like ~/Documents/Theta Vault) and Theta links it directly — no Google Drive needed — and syncs your Memory two-way into Memory/Theta Memory.md."})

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
