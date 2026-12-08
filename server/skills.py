"""Markdown Brain Stack & Progressive-Disclosure Skills (Hermes + Codex pattern).

Manages:
  - persona/USER.md   (bounded ~1,400 chars: stable user profile)
  - persona/MEMORY.md (bounded ~2,200 chars: durable environment & project facts)
  - persona/skills/<slug>/SKILL.md + ~/.config/theta-protos/skills/<slug>/SKILL.md
    (YAML frontmatter: name, description, locked; progressive disclosure via index_block + load_skill)
  - Codex-style AGENTS.md directory cascade (root -> cwd, strict byte cap)
"""

import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PERSONA_DIR = ROOT / "persona"
USER_CONFIG_DIR = Path(os.environ.get("PROTOS_CONFIG_DIR") or (Path.home() / ".config/theta-protos"))

USER_MD_CAP = 1400
MEMORY_MD_CAP = 2200
CASCADE_CAP = 4000

_FOOTER_RX = re.compile(r"\n\(Edit this file[^\n]*\)\s*$")
_SLUG_RX = re.compile(r"^[a-z0-9][a-z0-9_-]{0,47}$")


def _strip_footer(text: str) -> str:
    return _FOOTER_RX.sub("", (text or "").strip()).strip()


def _read_bounded(primary: Path, override: Path, cap: int) -> str:
    parts = []
    for p in (primary, override):
        if p and p.exists():
            try:
                t = _strip_footer(p.read_text(encoding="utf-8"))
                if t:
                    parts.append(t)
            except OSError:
                pass
    joined = "\n\n".join(parts).strip()
    if len(joined) > cap:
        joined = joined[: cap - 1].rstrip() + "…"
    return joined


def user_md() -> str:
    return _read_bounded(PERSONA_DIR / "USER.md", USER_CONFIG_DIR / "USER.md", USER_MD_CAP)


def memory_md() -> str:
    return _read_bounded(PERSONA_DIR / "MEMORY.md", USER_CONFIG_DIR / "MEMORY.md", MEMORY_MD_CAP)


def append_md_fact(which: str, fact: str) -> tuple[bool, str]:
    """Append a concise bullet fact to persona/USER.md or persona/MEMORY.md (deduplicated & bounded)."""
    which = (which or "").strip().lower()
    if which not in ("user", "memory"):
        return False, "which must be 'user' or 'memory'"
    fact = " ".join(str(fact or "").strip().split())
    if not fact:
        return False, "empty fact"
    path = PERSONA_DIR / ("USER.md" if which == "user" else "MEMORY.md")
    cap = USER_MD_CAP if which == "user" else MEMORY_MD_CAP
    path.parent.mkdir(parents=True, exist_ok=True)
    cur = path.read_text(encoding="utf-8") if path.exists() else f"# {which.upper()}\n"
    if fact.lower() in cur.lower():
        return False, "already recorded"
    bullet = fact if fact.startswith("- ") else f"- {fact}"
    m = _FOOTER_RX.search(cur)
    if m:
        body = cur[: m.start()].rstrip()
        footer = cur[m.start() :]
    else:
        body, footer = cur.rstrip(), ""
    new_body = body + "\n" + bullet
    if len(new_body) > cap:
        return False, f"{path.name} is at its {cap}-char cap; edit or prune older bullets first"
    path.write_text(new_body + ("\n" + footer if footer else "\n"), encoding="utf-8")
    return True, f"Added to {path.name}"


# ---- SKILL.md discovery & management -----------------------------------------

def _parse_frontmatter(raw: str) -> tuple[dict, str]:
    text = (raw or "").lstrip("\ufeff")
    if not text.startswith("---"):
        return {}, text.strip()
    end = text.find("\n---", 3)
    if end < 0:
        return {}, text.strip()
    meta_block = text[3:end].strip()
    body = text[end + 4 :].lstrip("\r\n").strip()
    meta = {}
    for line in meta_block.splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        k = k.strip().lower()
        v = v.strip().strip('"').strip("'")
        if v.lower() in ("true", "yes"):
            meta[k] = True
        elif v.lower() in ("false", "no"):
            meta[k] = False
        else:
            meta[k] = v
    return meta, body


def _skill_dirs():
    return [
        ("builtin", PERSONA_DIR / "skills"),
        ("user", USER_CONFIG_DIR / "skills"),
    ]


def list_skills() -> list[dict]:
    """Discover all SKILL.md files (user overrides builtin of the same name)."""
    found = {}
    for source, base in _skill_dirs():
        if not base.exists():
            continue
        for md in sorted(base.glob("*/SKILL.md")):
            try:
                raw = md.read_text(encoding="utf-8")
            except OSError:
                continue
            meta, body = _parse_frontmatter(raw)
            name = str(meta.get("name") or md.parent.name).strip().lower()
            desc = str(meta.get("description") or "").strip()
            if not desc:
                first_line = next((ln.strip("# ").strip() for ln in body.splitlines() if ln.strip()), "")
                desc = first_line[:120]
            found[name] = {
                "name": name,
                "description": desc,
                "locked": bool(meta.get("locked", False)),
                "path": str(md),
                "source": source,
            }
    return [found[k] for k in sorted(found)]


def index_block() -> str:
    """Compact progressive-disclosure skill menu for the system prompt."""
    items = list_skills()
    if not items:
        return ""
    lines = ["Procedural skills (call `load_skill` with a name before doing that kind of task):"]
    for s in items:
        lines.append(f"- `{s['name']}`: {s['description']}")
    return "\n".join(lines)


def load_skill(name: str) -> str:
    """Load the full markdown body of a skill by name."""
    key = str(name or "").strip().lower()
    for s in list_skills():
        if s["name"] == key:
            raw = Path(s["path"]).read_text(encoding="utf-8")
            _meta, body = _parse_frontmatter(raw)
            return f"# Skill: {s['name']}\n\n{body}"
    avail = ", ".join(s["name"] for s in list_skills()) or "(none)"
    raise ValueError(f"Unknown skill '{name}'. Available: {avail}")


def manage_skill(op: str, name: str, description: str = "", content: str = "", locked=None, target: str = "user") -> str:
    """Create, update, lock, unlock, or delete a SKILL.md file."""
    op = str(op or "").strip().lower()
    slug = str(name or "").strip().lower().replace(" ", "-")
    if not _SLUG_RX.match(slug):
        raise ValueError("Skill name must be lowercase letters, numbers, hyphens, or underscores (1-48 chars).")
    existing = next((s for s in list_skills() if s["name"] == slug), None)
    base = (PERSONA_DIR / "skills") if target == "builtin" else (USER_CONFIG_DIR / "skills")
    path = Path(existing["path"]) if existing else (base / slug / "SKILL.md")

    if op in ("lock", "unlock"):
        if not existing:
            raise ValueError(f"Skill '{slug}' does not exist.")
        raw = path.read_text(encoding="utf-8")
        meta, body = _parse_frontmatter(raw)
        is_locked = (op == "lock")
        desc = meta.get("description") or existing["description"]
        _write_skill_file(path, slug, desc, body, is_locked)
        return f"Skill '{slug}' is now {'locked' if is_locked else 'unlocked'}."

    if existing and existing.get("locked") and op in ("update", "delete", "create"):
        raise ValueError(f"Skill '{slug}' is locked. Unlock it first before modifying.")

    if op == "delete":
        if not existing:
            raise ValueError(f"Skill '{slug}' does not exist.")
        path.unlink(missing_ok=True)
        try:
            path.parent.rmdir()
        except OSError:
            pass
        return f"Deleted skill '{slug}'."

    if op in ("create", "update"):
        if not content.strip():
            raise ValueError("Skill content cannot be empty.")
        desc = description.strip() or (existing["description"] if existing else f"Playbook for {slug}")
        is_locked = bool(locked) if locked is not None else bool(existing.get("locked") if existing else False)
        _write_skill_file(path, slug, desc, content.strip(), is_locked)
        return f"Saved skill '{slug}' at {path}."

    raise ValueError("op must be one of: create, update, delete, lock, unlock")


def _write_skill_file(path: Path, slug: str, description: str, body: str, locked: bool):
    path.parent.mkdir(parents=True, exist_ok=True)
    safe_desc = description.replace("\n", " ").strip()
    fm = f"---\nname: {slug}\ndescription: {safe_desc}\nlocked: {'true' if locked else 'false'}\n---\n\n"
    path.write_text(fm + body.strip() + "\n", encoding="utf-8")


# ---- Codex-style AGENTS.md directory cascade ---------------------------------

def cascade_agents_md(cwd: str, root: str = None, max_chars: int = CASCADE_CAP) -> str:
    """Walk from `root` (or git root) down to `cwd`, merging AGENTS.md / AGENTS.override.md (capped)."""
    if not cwd:
        return ""
    p = Path(cwd).expanduser().resolve()
    if not p.exists():
        return ""
    if p.is_file():
        p = p.parent
    # Find git root if root not specified
    stop = Path(root).expanduser().resolve() if root else None
    if stop is None:
        cur = p
        while True:
            if (cur / ".git").exists():
                stop = cur
                break
            if cur.parent == cur:
                stop = p
                break
            cur = cur.parent
    chain = []
    cur = p
    while True:
        chain.append(cur)
        if cur == stop or cur.parent == cur:
            break
        cur = cur.parent
    chain.reverse()
    chunks = []
    used = 0
    for d in chain:
        for fname in ("AGENTS.override.md", "AGENTS.md"):
            f = d / fname
            if f.is_file():
                try:
                    txt = f.read_text(encoding="utf-8").strip()
                except OSError:
                    continue
                if txt:
                    header = f"[{d.name}/{fname}]\n"
                    rem = max_chars - used
                    if rem <= len(header) + 40:
                        return "\n\n".join(chunks)
                    piece = (header + txt)[:rem]
                    chunks.append(piece)
                    used += len(piece) + 2
                break  # at most one file per directory, override wins
    return "\n\n".join(chunks)


# ---- Tool registration for server/tools.py -----------------------------------

def _tool_load_skill(args, ctx):
    return load_skill(args.get("name") or "")


def _tool_skill_manage(args, ctx):
    return manage_skill(
        op=args.get("op") or "update",
        name=args.get("name") or "",
        description=args.get("description") or "",
        content=args.get("content") or "",
        locked=args.get("locked"),
    )


SKILL_TOOLS = [
    {
        "name": "load_skill",
        "risk": "read",
        "description": "Load the full step-by-step playbook for a named procedural skill (SKILL.md) before doing that task.",
        "params": {
            "type": "object",
            "properties": {
                "name": {"type": "string", "description": "Skill slug from the procedural skills list (e.g. pc-control, phone-calling, deep-research, plan-and-build, calendar-scheduling)."},
            },
            "required": ["name"],
        },
        "fn": _tool_load_skill,
    },
    {
        "name": "skill_manage",
        "risk": "write",
        "description": "Create, update, lock, unlock, or delete a reusable procedural skill (SKILL.md) so Theta remembers workflows across sessions.",
        "params": {
            "type": "object",
            "properties": {
                "op": {"type": "string", "enum": ["create", "update", "delete", "lock", "unlock"]},
                "name": {"type": "string", "description": "Lowercase slug, e.g. 'obs-recording' or 'deploy-site'."},
                "description": {"type": "string", "description": "One-line description of when to load this skill."},
                "content": {"type": "string", "description": "Markdown playbook steps."},
                "locked": {"type": "boolean", "description": "If true, prevents automated learning updates from modifying this skill."},
            },
            "required": ["op", "name"],
        },
        "fn": _tool_skill_manage,
    },
]
