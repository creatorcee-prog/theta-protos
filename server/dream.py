"""Nightly Local GPU 'Dreaming', Learned Tool Playbooks, and Git-Backed Obsidian MemFS.

Inspired by Letta (/sleeptime dreaming + Git MemFS) and Hermes Agent (self-authored micro-skills):
- save_skill: agents save proven multi-step workflows into <Obsidian Vault>/Skills/<name>.md
- git_snapshot_vault: auto-commits <Obsidian Vault> so every memory & skill edit is versioned
- dream_cycle: runs once nightly (or via POST /api/dream/run) using local Ollama GPU ($0) to
  distill the day's multi-step turns & tool errors into <Obsidian Vault>/Skills/Learned Playbook.md,
  re-indexes vault_rag, and commits the vault to git.
"""

import json
import os
import re
import shutil
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

from . import db
from .tools import ToolError

DREAM_PROMPT = """You are Theta's nightly offline reflection routine.
Review today's multi-step tool runs and errors below. Extract at most 5 concise, concrete, reusable tool playbooks
(e.g. which tool works best for an app, what pitfall to avoid, what sequence succeeded).
Write plain Markdown bullet points only. If there are no useful new lessons, reply with exactly: NONE.

Today's turns:
{turns}"""


def git_snapshot_vault(message="Theta memory sync"):
    """Ensure the linked local Obsidian vault is git-initialized and commit any pending changes."""
    if os.environ.get("RAILWAY_ENVIRONMENT") or not shutil.which("git"):
        return {"ok": False, "skipped": True}
    from . import memory
    v = memory.obsidian_vault_dir()
    if not v or not v.is_dir():
        return {"ok": False, "error": "No local Obsidian vault linked."}
    try:
        if not (v / ".git").exists():
            subprocess.run(["git", "init", "-q"], cwd=str(v), check=True, timeout=8)
            subprocess.run(["git", "config", "user.name", "Theta"], cwd=str(v), check=False, timeout=5)
            subprocess.run(["git", "config", "user.email", "theta@local"], cwd=str(v), check=False, timeout=5)
            gi = v / ".gitignore"
            if not gi.exists():
                gi.write_text(".obsidian/workspace*.json\n.obsidian/cache\n.DS_Store\n", encoding="utf-8")
        subprocess.run(["git", "add", "-A"], cwd=str(v), check=True, timeout=10)
        st = subprocess.run(["git", "status", "--porcelain"], cwd=str(v), capture_output=True, text=True, timeout=8)
        if not (st.stdout or "").strip():
            return {"ok": True, "committed": False, "vault": str(v)}
        ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        subprocess.run(["git", "commit", "-q", "-m", f"{message} ({ts})"], cwd=str(v), check=True, timeout=10)
        return {"ok": True, "committed": True, "vault": str(v)}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": str(e)[:160]}


def save_skill(name, body):
    """Save a reusable workflow/playbook into <Obsidian Vault>/Skills/<name>.md and re-index vault_rag."""
    from . import memory
    v = memory.obsidian_vault_dir()
    if not v:
        raise ToolError("No local Obsidian vault is linked yet (link one in Settings > Memory).")
    clean = re.sub(r"[^A-Za-z0-9 _-]+", "", str(name or "")).strip()[:80]
    if not clean:
        raise ToolError("Provide a short skill name, e.g. 'Krita Drawing' or 'Heroic Launch'.")
    content = str(body or "").strip()
    if not content:
        raise ToolError("Provide the concise steps or playbook text.")
    skills_dir = v / "Skills"
    skills_dir.mkdir(parents=True, exist_ok=True)
    path = skills_dir / f"{clean}.md"
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    md = (
        f"---\ntags:\n  - theta\n  - skill\nupdated: {now_iso}\n---\n\n"
        f"# {clean}\n\n{content}\n"
    )
    path.write_text(md, encoding="utf-8")
    try:
        from . import vault_rag
        vault_rag.reindex(v, max_new_embeds=16)
    except Exception:
        pass
    git_snapshot_vault(f"Saved skill: {clean}")
    return {"ok": True, "path": str(path), "name": clean}


def _recent_tool_turns(hours=24):
    since = time.time() - hours * 3600
    rows = db.turns(limit=60)
    lines = []
    for r in rows:
        if float(r.get("t") or 0) < since:
            continue
        tools_used = r.get("tools") or []
        if isinstance(tools_used, str):
            try:
                tools_used = json.loads(tools_used)
            except ValueError:
                tools_used = []
        if not tools_used and not r.get("error"):
            continue
        err = f" | ERROR: {str(r['error'])[:140]}" if r.get("error") else ""
        lines.append(f"- model={r.get('provider')}/{r.get('model')} steps={r.get('steps')} tools={tools_used[:12]}{err}")
    return "\n".join(lines[:30])


def dream_cycle(force=False):
    """Run one offline dreaming consolidation pass (local GPU via Ollama, $0 cost)."""
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return {"ok": False, "skipped": "cloud"}
    today = datetime.now().strftime("%Y-%m-%d")
    last_day = db.get_setting("dream_last_day") or ""
    if not force and last_day == today:
        return {"ok": True, "skipped": "already ran today"}
    from . import memory
    v = memory.obsidian_vault_dir()
    if not v:
        return {"ok": False, "error": "No local Obsidian vault linked."}

    turns_txt = _recent_tool_turns(24)
    lessons_added = 0
    if turns_txt:
        fn = memory.summarizer(max_tokens=450)
        if fn:
            try:
                out = (fn(DREAM_PROMPT.format(turns=turns_txt)) or "").strip()
                if out and out.upper() != "NONE" and len(out) > 20:
                    skills_dir = v / "Skills"
                    skills_dir.mkdir(parents=True, exist_ok=True)
                    pb = skills_dir / "Learned Playbook.md"
                    prev = pb.read_text(encoding="utf-8", errors="replace").strip() if pb.is_file() else (
                        "---\ntags:\n  - theta\n  - skill\n  - dreaming\n---\n\n# Learned Playbook\n"
                    )
                    stamp = datetime.now().strftime("%Y-%m-%d")
                    pb.write_text(f"{prev}\n\n## {stamp}\n\n{out}\n", encoding="utf-8")
                    lessons_added = len([l for l in out.splitlines() if l.strip().startswith(("-", "*"))])
            except Exception:
                pass

    mem_res = memory.sync_to_obsidian(include_summaries=True)
    idx_res = {}
    try:
        from . import vault_rag
        idx_res = vault_rag.reindex(v, max_new_embeds=60)
    except Exception:
        pass
    git_res = git_snapshot_vault("Nightly dream consolidation")
    db.set_setting("dream_last_day", today)
    db.set_setting("dream_last", {"at": time.time(), "lessons": lessons_added, "git": git_res.get("committed", False)})
    return {"ok": True, "day": today, "lessons": lessons_added, "memory": mem_res, "index": idx_res, "git": git_res}


def tick(now):
    """Run nightly dreaming once a day during quiet hours (2am-5am local)."""
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return []
    try:
        from . import push
        h = push.user_now(now).hour
        if 2 <= h <= 5:
            dream_cycle(force=False)
    except Exception:  # noqa: BLE001
        pass
    return []


def _t_save_skill(args, ctx):
    r = save_skill(args.get("name"), args.get("steps") or args.get("content"))
    return f"Saved reusable skill '{r['name']}' to {r['path']} and indexed it for future recall."


def _r_dream_run(req, start):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, dream_cycle(force=True))


def _r_dream_status(req, start):
    from .app import respond_json
    return respond_json(start, {
        "last_day": db.get_setting("dream_last_day") or "",
        "last": db.get_setting("dream_last") or {},
    })


ROUTES = {
    "/api/dream/run": _r_dream_run,
    "/api/dream/status": _r_dream_status,
}

TOOLS = [
    {
        "name": "save_skill",
        "risk": "write",
        "description": "Save a proven multi-step workflow or tool playbook into the user's Obsidian Vault (Skills/) so you remember what works best next time.",
        "params": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Short skill title, e.g. 'Krita Drawing' or 'Heroic Launch'"},
                "steps": {"type": "string", "description": "Concise Markdown bullet steps and tips that worked"},
            },
            "required": ["name", "steps"],
        },
        "run": _t_save_skill,
    },
]
RELEVANT = r"\b(skill|playbook|dream|remember how|workflow|learned)\b"
