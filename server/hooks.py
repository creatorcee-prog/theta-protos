"""Deterministic lifecycle hooks for Theta's agent harness.

Hooks run deterministic Python or user shell triggers at 4 lifecycle points
with ZERO extra prompt tokens:

  - UserPromptSubmit : right before a turn starts (can inject short extra context)
  - PreToolUse       : right before a tool executes (can block with exit code 2 or {"block": true})
  - PostToolUse      : right after a tool returns (output trimming for local LLMs, live UI sync)
  - Stop             : right before the final assistant reply is saved (anti-hallucination guard, notifications)

User hooks live in ~/.config/theta-protos/hooks.json (optional):
  {
    "PreToolUse": [{"name": "guard", "matcher": "^pc_run$", "command": "/path/to/script.sh", "timeout": 5}],
    "PostToolUse": [],
    "UserPromptSubmit": [],
    "Stop": []
  }
"""

import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path

CONFIG_PATH = Path(os.environ.get("PROTOS_HOOKS_FILE") or (Path.home() / ".config/theta-protos/hooks.json"))
USER_AGENTS_MD = Path(os.environ.get("PROTOS_USER_AGENTS_MD") or (Path.home() / ".config/theta-protos/AGENTS.md"))

EVENTS = ("UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop")
LOCAL_TOOL_OUTPUT_MAX = 3600

_stats_lock = threading.Lock()
_stats = {ev: 0 for ev in EVENTS}
_recent = []  # last 25 hook events for /api/hooks

# Claims that strongly imply a concrete side-effect was just performed
_ACTION_CLAIM_RX = re.compile(
    r"\b("
    r"i(?:'ve| have)?\s+(?:added|scheduled|created|deleted|removed|moved|updated|set|opened|launched|sent|saved|written|run|executed)\b[^.!?\n]{0,80}\b(?:calendar|event|reminder|firefox|chrome|app|file|email|text|command)"
    r"|added\s+to\s+your\s+(?:theta\s+)?(?:in-app\s+)?calendar"
    r"|firefox\s+opened\b"
    r")",
    re.I,
)
_WRITE_TOOL_PREFIXES = ("calendar_add", "calendar_move", "calendar_delete", "remind_me", "reminders",
                        "pc_open", "pc_run", "pc_act", "pc_write_file", "pc_mouse_", "pc_type_", "pc_press_",
                        "browse_open", "browse_act", "browse_batch", "icloud_event_add", "icloud_event_delete",
                        "memory_edit", "plan_update", "routine_create", "obsidian_add")


def _record(event, name, detail=""):
    with _stats_lock:
        _stats[event] = _stats.get(event, 0) + 1
        _recent.append({"t": round(time.time(), 1), "event": event, "hook": name, "detail": str(detail)[:120]})
        if len(_recent) > 25:
            del _recent[:-25]


def load_user_hooks():
    """Load optional user hooks from ~/.config/theta-protos/hooks.json."""
    if not CONFIG_PATH.exists():
        return {}
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def user_agents_note():
    """Optional short user rules from ~/.config/theta-protos/AGENTS.md (capped to 1,200 chars)."""
    if not USER_AGENTS_MD.exists():
        return ""
    try:
        txt = USER_AGENTS_MD.read_text(encoding="utf-8").strip()
        return txt[:1200] if txt else ""
    except Exception:
        return ""


def _run_shell_hooks(event, payload, tool_name=""):
    """Execute any matching user shell hooks for `event`. Returns (blocked_reason, notes_list)."""
    cfg = load_user_hooks()
    entries = cfg.get(event) or []
    if not isinstance(entries, list):
        return None, []
    notes = []
    for h in entries:
        if not isinstance(h, dict) or not h.get("command"):
            continue
        matcher = h.get("matcher")
        if matcher and tool_name and not re.search(str(matcher), str(tool_name)):
            continue
        if matcher and not tool_name and event in ("PreToolUse", "PostToolUse"):
            continue
        name = str(h.get("name") or h.get("command"))[:48]
        timeout = max(1, min(int(h.get("timeout") or 5), 20))
        try:
            res = subprocess.run(
                str(h["command"]),
                input=json.dumps(payload),
                capture_output=True,
                text=True,
                shell=True,
                timeout=timeout,
            )
            _record(event, name, f"exit={res.returncode}")
            if res.returncode == 2 and event == "PreToolUse":
                reason = (res.stderr or res.stdout or f"Blocked by hook '{name}'").strip()[:240]
                return reason, notes
            out = (res.stdout or "").strip()
            if out.startswith("{"):
                try:
                    j = json.loads(out)
                    if j.get("block") and event == "PreToolUse":
                        return str(j.get("reason") or f"Blocked by hook '{name}'")[:240], notes
                    if j.get("note"):
                        notes.append(str(j["note"])[:400])
                except ValueError:
                    pass
        except Exception as e:
            _record(event, name, f"err={type(e).__name__}")
    return None, notes


def on_user_prompt(bot, text, provider=""):
    """Run UserPromptSubmit hooks. Returns optional short context note to append."""
    notes = []
    extra_md = user_agents_note()
    if extra_md:
        notes.append("User AGENTS.md rules:\n" + extra_md)
        _record("UserPromptSubmit", "user_agents_md", f"{len(extra_md)} chars")
    _, shell_notes = _run_shell_hooks("UserPromptSubmit", {"event": "UserPromptSubmit", "bot": bot, "text": text, "provider": provider})
    notes.extend(shell_notes)
    return "\n\n".join(notes)


def on_pre_tool(bot, tool_name, args, provider=""):
    """Run PreToolUse hooks. Returns block reason string or None to allow."""
    blocked, _ = _run_shell_hooks(
        "PreToolUse",
        {"event": "PreToolUse", "bot": bot, "tool": tool_name, "args": args, "provider": provider},
        tool_name=tool_name,
    )
    return blocked


def on_post_tool(bot, tool_name, args, output, provider=""):
    """Run PostToolUse hooks: trim huge outputs for local models, broadcast live UI sync, run user hooks."""
    out = str(output or "")
    # Built-in 1: File-backed Observation Masking for local 14B-30B models (Manus / Claude Code pattern)
    # Saves full raw output to /tmp/theta_obs/ so nothing is ever lost, while keeping active context lean.
    if provider == "local" and len(out) > LOCAL_TOOL_OUTPUT_MAX:
        obs_dir = Path("/tmp/theta_obs")
        obs_path = ""
        try:
            obs_dir.mkdir(parents=True, exist_ok=True)
            safe_t = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(tool_name or "tool"))[:32]
            fp = obs_dir / f"{int(time.time() * 1000)}_{safe_t}.txt"
            fp.write_text(out, encoding="utf-8")
            obs_path = str(fp)
            # Keep only the 40 newest observation files
            old = sorted(obs_dir.glob("*.txt"))[:-40]
            for f in old:
                try:
                    f.unlink()
                except OSError:
                    pass
        except Exception:
            obs_path = ""
        total_len = len(out)
        handle = f"Full {total_len:,} chars saved to {obs_path} (call pc_read_file if you need exact lines)." if obs_path else f"Trimmed {total_len - 1800:,} chars."
        out = out[:1400] + f"\n\n[... Observation masked: {handle} ...]\n\n" + out[-400:]
        _record("PostToolUse", "observation_mask", f"{tool_name} {total_len}c -> {obs_path or 'trimmed'}")
    # Built-in 2: broadcast live cross-device sync after state-changing tools
    if any(str(tool_name).startswith(p) for p in ("calendar_", "remind", "memory_", "plan_", "pc_")):
        try:
            from . import app
            if hasattr(app, "broadcast_event"):
                app.broadcast_event("sync", {"bot": bot, "reason": f"tool:{tool_name}"})
                _record("PostToolUse", "sync_on_write", tool_name)
        except Exception:
            pass
    _, shell_notes = _run_shell_hooks(
        "PostToolUse",
        {"event": "PostToolUse", "bot": bot, "tool": tool_name, "args": args, "output": out[:2000], "provider": provider},
        tool_name=tool_name,
    )
    if shell_notes:
        out = out + "\n" + "\n".join(shell_notes)
    return out


def on_stop(bot, reply_text, tools_ran, provider=""):
    """Run Stop hooks: built-in anti-hallucination guard + user Stop hooks. Returns final reply text."""
    out = str(reply_text or "")
    ran = list(tools_ran or ())
    did_write = any(any(str(t).startswith(p) for p in _WRITE_TOOL_PREFIXES) for t in ran)
    if not did_write and out and _ACTION_CLAIM_RX.search(out):
        _record("Stop", "hallucination_guard", "flagged unverified action claim")
        out = out.rstrip() + "\n\n*(Heads-up: no calendar/PC tool actually ran on this turn — tell me to retry if you want me to execute it.)*"
    _, shell_notes = _run_shell_hooks(
        "Stop",
        {"event": "Stop", "bot": bot, "text": out[:2000], "tools_ran": ran, "provider": provider},
    )
    if shell_notes:
        out = out.rstrip() + "\n\n" + "\n".join(shell_notes)
    return out


def status():
    cfg = load_user_hooks()
    with _stats_lock:
        counts = dict(_stats)
        recent = list(_recent)
    return {
        "config_path": str(CONFIG_PATH),
        "user_agents_md": str(USER_AGENTS_MD),
        "user_agents_md_active": bool(user_agents_note()),
        "builtins": ["trim_local_output (PostToolUse)", "sync_on_write (PostToolUse)", "hallucination_guard (Stop)"],
        "user_hooks": {ev: [h.get("name") or h.get("command") for h in (cfg.get(ev) or []) if isinstance(h, dict)] for ev in EVENTS},
        "counts": counts,
        "recent": recent,
    }


def route_hooks(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, status())


ROUTES = {"/api/hooks": route_hooks}
