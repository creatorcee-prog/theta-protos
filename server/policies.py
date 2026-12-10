"""Granular capability & permission policies with prefix/path/domain rules and session grants.

Frontier-harness policy engine (Claude Code / Codex / Antigravity pattern):
- Rules are evaluated in strict precedence:
    1. DENY rules (built-in + user) — always win, even over session grants.
    2. Taint barrier — if the turn read untrusted external content or runs unattended,
       `pc_run` / `pc_write_file` downgrade `allow` -> `ask`.
    3. Active Session Grants — time-bounded in-memory grants ("Allow for this session").
    4. User persistent rules (`db.settings["permission_policies"]`).
    5. Built-in default rules (safe read-only prefixes allowed, mutating commands ask).

API:
  GET  /api/policies
  POST /api/policies  {op: "add_rule"|"remove_rule"|"grant_session"|"revoke_session"|"clear_sessions", ...}
"""

import fnmatch
import os
import re
import shlex
import secrets
import threading
import time
import urllib.parse
from pathlib import Path

from . import db

SETTING = "permission_policies"

# Built-in hard DENY rules (never overridable by session grants or auto-approve)
BUILTIN_DENY = [
    {"tool": "pc_read_file", "action": "deny", "pattern": "~/.ssh/*", "note": "SSH keys"},
    {"tool": "pc_read_file", "action": "deny", "pattern": "~/.gnupg/*", "note": "GPG keys"},
    {"tool": "pc_read_file", "action": "deny", "pattern": "~/.aws/*", "note": "AWS credentials"},
    {"tool": "pc_read_file", "action": "deny", "pattern": "~/.config/theta-protos/.env", "note": "Theta secrets"},
    {"tool": "pc_read_file", "action": "deny", "pattern": "*/.env", "note": "Env secrets"},
    {"tool": "pc_read_file", "action": "deny", "pattern": "*/.env.*", "note": "Env secrets"},
    {"tool": "pc_write_file", "action": "deny", "pattern": "~/.ssh/*", "note": "SSH keys"},
    {"tool": "pc_write_file", "action": "deny", "pattern": "~/.gnupg/*", "note": "GPG keys"},
    {"tool": "pc_write_file", "action": "deny", "pattern": "~/.config/theta-protos/.env", "note": "Theta secrets"},
    {"tool": "pc_run", "action": "deny", "pattern": "__root_delete__", "note": "Destructive root delete"},
    {"tool": "pc_run", "action": "deny", "pattern": "*mkfs*", "note": "Filesystem format"},
    {"tool": "pc_run", "action": "deny", "pattern": "*dd if=*", "note": "Raw disk write"},
    {"tool": "pc_run", "action": "deny", "pattern": "*| sh*", "note": "Pipe to shell"},
    {"tool": "pc_run", "action": "deny", "pattern": "*| bash*", "note": "Pipe to bash"},
]

# Built-in ASK rules (require explicit user approval unless granted for session / user-allowed)
BUILTIN_ASK = [
    {"tool": "pc_run", "action": "ask", "pattern": "git push*", "note": "Remote git push"},
    {"tool": "pc_run", "action": "ask", "pattern": "git reset*", "note": "Destructive git reset"},
    {"tool": "pc_run", "action": "ask", "pattern": "git clean*", "note": "Destructive git clean"},
    {"tool": "pc_run", "action": "ask", "pattern": "sudo *", "note": "Privileged command"},
    {"tool": "pc_run", "action": "ask", "pattern": "systemctl *", "note": "Service control"},
    {"tool": "pc_run", "action": "ask", "pattern": "pacman *", "note": "Package manager"},
    {"tool": "pc_run", "action": "ask", "pattern": "yay *", "note": "Package manager"},
    {"tool": "pc_run", "action": "ask", "pattern": "paru *", "note": "Package manager"},
    {"tool": "pc_run", "action": "ask", "pattern": "rm *", "note": "Delete files"},
]

# Built-in safe read-only ALLOW prefixes
BUILTIN_ALLOW = [
    {"tool": "pc_run", "action": "allow", "pattern": "git status*", "note": "Read-only git"},
    {"tool": "pc_run", "action": "allow", "pattern": "git diff*", "note": "Read-only git"},
    {"tool": "pc_run", "action": "allow", "pattern": "git log*", "note": "Read-only git"},
    {"tool": "pc_run", "action": "allow", "pattern": "ls*", "note": "List files"},
    {"tool": "pc_run", "action": "allow", "pattern": "pwd", "note": "Print working dir"},
    {"tool": "pc_run", "action": "allow", "pattern": "echo *", "note": "Echo"},
    {"tool": "pc_run", "action": "allow", "pattern": "uname*", "note": "System info"},
    {"tool": "pc_run", "action": "allow", "pattern": "df *", "note": "Disk usage"},
    {"tool": "pc_run", "action": "allow", "pattern": "free*", "note": "Memory usage"},
    {"tool": "pc_run", "action": "allow", "pattern": "pytest*", "note": "Run tests"},
]

_lock = threading.Lock()
_session_grants: dict[str, dict] = {}


def _norm_path(raw: str) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    try:
        return str(Path(s).expanduser().resolve())
    except Exception:
        return os.path.expanduser(s)


def _extract_target(tool: str, args: dict) -> str:
    a = args if isinstance(args, dict) else {}
    if tool == "pc_run":
        return str(a.get("command") or "").strip()
    if tool in ("pc_read_file", "pc_write_file", "pc_list_dir", "pc_open"):
        return _norm_path(a.get("path") or a.get("target") or "")
    if tool in ("browse_open", "browse_submit"):
        url = str(a.get("url") or "").strip()
        try:
            return (urllib.parse.urlsplit(url).hostname or url).lower()
        except Exception:
            return url.lower()
    return str(a.get("to") or a.get("target") or a.get("url") or "").strip()


# Root-level targets only: wiping these whole trees is the hard block.
_TOP_DIRS = {
    "/home", "/etc", "/usr", "/var", "/boot", "/root", "/opt", "/srv",
    "/bin", "/sbin", "/lib", "/lib64", "/lib32", "/proc", "/sys", "/dev",
    "/mnt", "/media", "/run", "/tmp",
}


def _is_root_path(p: str) -> bool:
    """True only for a root path or its whole contents, e.g. /, /*, /home, /home/*."""
    q = str(p or "")
    if q in ("/", "/*", "~", "~/"):
        return True
    base = q[:-2] if q.endswith("/*") else q
    base = base.rstrip("/")
    if base in ("", "/"):
        return True
    return base in _TOP_DIRS


def _is_root_delete(cmd: str) -> bool:
    """True for a recursive delete aimed at a root path. Subdirectories are allowed."""
    c = str(cmd or "")
    if "rm" not in c:
        return False
    for seg in re.split(r"[;&|\n]", c):
        try:
            toks = shlex.split(seg, posix=True)
        except Exception:
            toks = seg.split()
        while toks and toks[0] in ("sudo", "doas", "command", "nice"):
            toks = toks[1:]
        if not toks or toks[0] != "rm":
            continue
        rest = toks[1:]
        flags = [t for t in rest if t.startswith("-")]
        recursive = any("r" in f.lower() for f in flags if not f.startswith("--")) or any(
            f == "--recursive" for f in flags
        )
        if not recursive:
            continue
        paths = [t for t in rest if not t.startswith("-")]
        if any(_is_root_path(t) for t in paths):
            return True
    return False


def _matches(tool: str, pattern: str, target: str) -> bool:
    if not pattern or not target:
        return False
    if pattern == "__root_delete__":
        return _is_root_delete(target)
    pat = str(pattern).strip()
    if tool in ("pc_read_file", "pc_write_file", "pc_list_dir", "pc_open"):
        if pat.startswith("~/"):
            pat = str(Path.home().resolve()) + pat[1:]
        return fnmatch.fnmatch(target, pat) or fnmatch.fnmatch(target.lower(), pat.lower())
    if tool in ("browse_open", "browse_submit"):
        return fnmatch.fnmatch(target.lower(), pat.lower())
    return fnmatch.fnmatch(target, pat) or fnmatch.fnmatch(target.lower(), pat.lower())


def user_rules() -> list[dict]:
    v = db.get_setting(SETTING)
    if isinstance(v, dict) and isinstance(v.get("rules"), list):
        return [r for r in v["rules"] if isinstance(r, dict) and r.get("tool") and r.get("pattern")]
    return []


def add_rule(tool: str, action: str, pattern: str, note: str = "") -> dict:
    act = str(action or "").strip().lower()
    if act not in ("allow", "ask", "deny"):
        raise ValueError("action must be 'allow', 'ask', or 'deny'")
    tool = str(tool or "").strip()
    pattern = str(pattern or "").strip()
    if not tool or not pattern:
        raise ValueError("tool and pattern are required")
    rules = user_rules()
    entry = {"tool": tool, "action": act, "pattern": pattern, "note": str(note or "")[:120]}
    rules.append(entry)
    db.set_setting(SETTING, {"rules": rules})
    return entry


def remove_rule(index: int) -> bool:
    rules = user_rules()
    if not (0 <= index < len(rules)):
        return False
    rules.pop(index)
    db.set_setting(SETTING, {"rules": rules})
    return True


def grant_session(tool: str, pattern: str, ttl_seconds: int = 3600, note: str = "") -> dict:
    """Grant temporary in-memory permission for `tool` matching `pattern` (default 1 hour)."""
    tool = str(tool or "").strip()
    pattern = str(pattern or "").strip()
    if not tool or not pattern:
        raise ValueError("tool and pattern are required")
    ttl = max(60, min(int(ttl_seconds or 3600), 86400))
    now = time.time()
    gid = "sg-" + secrets.token_hex(4)
    grant = {
        "id": gid,
        "tool": tool,
        "pattern": pattern,
        "note": str(note or "")[:120],
        "created_at": round(now, 1),
        "expires_at": round(now + ttl, 1),
    }
    with _lock:
        _prune_locked(now)
        _session_grants[gid] = grant
    return dict(grant)


def revoke_session(gid: str) -> bool:
    with _lock:
        return _session_grants.pop(str(gid or ""), None) is not None


def clear_sessions() -> int:
    with _lock:
        n = len(_session_grants)
        _session_grants.clear()
        return n


def _prune_locked(now: float):
    expired = [k for k, v in _session_grants.items() if v.get("expires_at", 0) <= now]
    for k in expired:
        _session_grants.pop(k, None)


def active_sessions() -> list[dict]:
    now = time.time()
    with _lock:
        _prune_locked(now)
        return [dict(v) for v in _session_grants.values()]


def _turbo() -> bool:
    """True when the composer Permissions pill is Turbo: hard denies only, no built-in asks, no taint asks."""
    try:
        return str(db.get_setting("pc_perm") or "").strip().lower() == "turbo"
    except Exception:  # noqa: BLE001
        return False


def evaluate(tool: str, args: dict, ctx: dict | None = None, info: dict | None = None) -> dict:
    """Evaluate a tool call against deny rules, taint barrier, session grants, user rules, and defaults.
    Returns {"action": "allow"|"ask"|"deny", "reason": str, "rule": str, "source": str}.
    """
    target = _extract_target(tool, args or {})
    u_rules = user_rules()
    turbo = _turbo()

    # 1. Hard DENY (user deny + built-in deny) — always wins
    for src, rlist in (("user_deny", [r for r in u_rules if r.get("action") == "deny"]), ("builtin_deny", BUILTIN_DENY)):
        for r in rlist:
            if r["tool"] == tool and _matches(tool, r["pattern"], target):
                return {
                    "action": "deny",
                    "reason": f"Blocked by policy ({r.get('note') or r['pattern']}).",
                    "rule": r["pattern"],
                    "source": src,
                }

    # 2. Active session grant (still subject to taint barrier below)
    sess_hit = None
    for g in active_sessions():
        if g["tool"] == tool and _matches(tool, g["pattern"], target):
            sess_hit = g
            break

    # 3. User persistent allow/ask rules
    user_hit = None
    for r in u_rules:
        if r["tool"] == tool and r.get("action") in ("allow", "ask") and _matches(tool, r["pattern"], target):
            user_hit = r
            break

    # 4. Built-in ASK / ALLOW defaults
    decision = {"action": "allow", "reason": "", "rule": "", "source": "default"}
    if sess_hit:
        decision = {"action": "allow", "reason": "Allowed by active session grant.", "rule": sess_hit["pattern"], "source": "session"}
    elif user_hit and turbo and user_hit.get("action") == "ask":
        decision = {"action": "allow", "reason": "Turbo overrides user ask rule.", "rule": user_hit["pattern"], "source": "turbo"}
    elif user_hit:
        decision = {
            "action": user_hit["action"],
            "reason": f"Matched user policy ({user_hit.get('note') or user_hit['pattern']}).",
            "rule": user_hit["pattern"],
            "source": "user",
        }
    else:
        for r in BUILTIN_ASK:
            if r["tool"] == tool and _matches(tool, r["pattern"], target):
                if turbo:
                    break  # Turbo: built-in ask list does not card, hard denies above still win
                decision = {
                    "action": "ask",
                    "reason": f"Requires approval ({r.get('note') or r['pattern']}).",
                    "rule": r["pattern"],
                    "source": "builtin_ask",
                }
                break
        else:
            for r in BUILTIN_ALLOW:
                if r["tool"] == tool and _matches(tool, r["pattern"], target):
                    decision = {"action": "allow", "reason": "", "rule": r["pattern"], "source": "builtin_allow"}
                    break

    # 5. Taint barrier: untrusted external content or unattended turns downgrade allow -> ask on local exec/write
    if decision["action"] == "allow" and tool in ("pc_run", "pc_write_file") and not turbo:
        try:
            from . import approvals
            is_tainted = approvals.tainted(info) or bool((ctx or {}).get("routine") or (ctx or {}).get("resume"))
        except Exception:
            is_tainted = False
        if is_tainted:
            return {
                "action": "ask",
                "reason": "Requires approval because this turn read untrusted external content or ran unattended.",
                "rule": "taint_barrier",
                "source": "taint",
            }

    return decision


def summary() -> dict:
    return {
        "user_rules": user_rules(),
        "session_grants": active_sessions(),
        "builtin_deny_count": len(BUILTIN_DENY),
        "builtin_ask_count": len(BUILTIN_ASK),
        "builtin_allow_count": len(BUILTIN_ALLOW),
    }


def route_policies(req, start):
    from .app import HTTPError, respond_json
    if req.method == "GET":
        return respond_json(start, summary())
    if req.method == "POST":
        body = req.json()
        op = str(body.get("op") or "").strip().lower()
        try:
            if op == "add_rule":
                entry = add_rule(body.get("tool"), body.get("action"), body.get("pattern"), body.get("note", ""))
                return respond_json(start, {"ok": True, "rule": entry, **summary()})
            if op == "remove_rule":
                ok = remove_rule(int(body.get("index", -1)))
                return respond_json(start, {"ok": ok, **summary()})
            if op == "grant_session":
                g = grant_session(body.get("tool"), body.get("pattern"), int(body.get("ttl_seconds") or 3600), body.get("note", ""))
                return respond_json(start, {"ok": True, "grant": g, **summary()})
            if op == "revoke_session":
                ok = revoke_session(body.get("id"))
                return respond_json(start, {"ok": ok, **summary()})
            if op == "clear_sessions":
                n = clear_sessions()
                return respond_json(start, {"ok": True, "cleared": n, **summary()})
            raise HTTPError(400, "unknown op")
        except ValueError as e:
            raise HTTPError(400, str(e)) from None
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/policies": route_policies}
