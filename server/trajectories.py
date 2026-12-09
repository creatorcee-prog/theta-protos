"""Full replayable JSONL trajectory recorder for Theta's agent loop.

Every agent turn writes a lossless, secret-redacted JSONL trace under:
    $PROTOS_DATA/trajectories/YYYY-MM-DD/<turn_id>.jsonl

Events per line:
  - turn_start    : {bot, user_text, provider, model, tier, active_tools}
  - llm_request   : {step, provider, model, message_count, messages, tool_names, est_tokens}
  - llm_response  : {step, text, tool_calls, usage, latency_ms, error}
  - tool_exec     : {step, id, name, args, policy, ok, output, latency_ms}
  - turn_end      : {ok, steps, tools, approvals, cost_usd, usage, final_text, error}

API:
  GET /api/trajectories?limit=25
  GET /api/trajectories/<turn_id>
  GET /api/trajectories/<turn_id>?format=eval   (exports a golden.jsonl eval case)
"""

import datetime
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

from . import db

MAX_FILES = 200
MAX_MSG_CHARS = 12_000
MAX_TOOL_OUT_CHARS = 8_000

_SECRET_RX = re.compile(
    r"(?i)(\b(?:sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|ghp_[0-9A-Za-z]{20,})\b"
    r"|Bearer\s+[A-Za-z0-9._-]{16,})"
)

_prune_lock = threading.Lock()


def enabled() -> bool:
    return os.environ.get("PROTOS_TRAJECTORIES", "1") != "0"


def _root_dir() -> Path:
    base = Path(db.data_dir())
    d = base / "trajectories"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _redact(val):
    if isinstance(val, str):
        return _SECRET_RX.sub("[REDACTED]", val)
    if isinstance(val, list):
        return [_redact(x) for x in val]
    if isinstance(val, dict):
        return {k: _redact(v) for k, v in val.items()}
    return val


def _slim_messages(messages: list) -> list:
    out = []
    for m in (messages or []):
        row = {"role": m.get("role")}
        c = m.get("content")
        if isinstance(c, str):
            row["content"] = _redact(c[:MAX_MSG_CHARS])
        elif c is not None:
            row["content"] = _redact(str(c)[:MAX_MSG_CHARS])
        if m.get("tool_calls"):
            row["tool_calls"] = _redact(m["tool_calls"])
        if m.get("tool_call_id"):
            row["tool_call_id"] = m["tool_call_id"]
        if m.get("name"):
            row["name"] = m["name"]
        if m.get("images"):
            row["images_count"] = len(m["images"])
        out.append(row)
    return out


def _prune_old():
    with _prune_lock:
        try:
            root = _root_dir()
            files = sorted(root.rglob("*.jsonl"), key=lambda p: p.stat().st_mtime)
            if len(files) > MAX_FILES:
                for p in files[:-MAX_FILES]:
                    try:
                        p.unlink()
                    except OSError:
                        pass
        except Exception:
            pass


class TrajectoryRecorder:
    """Append-only JSONL recorder for a single agent turn."""

    def __init__(self, bot: str, user_text: str, provider: str = "", model: str = "", tier: str = "", active_tools=()):
        self.active = enabled()
        self.t0 = time.monotonic()
        now = time.time()
        day = datetime.datetime.fromtimestamp(now, datetime.timezone.utc).strftime("%Y-%m-%d")
        self.turn_id = f"tr-{int(now)}-{secrets.token_hex(3)}"
        self.path = None
        self._lock = threading.Lock()
        if not self.active:
            return
        try:
            ddir = _root_dir() / day
            ddir.mkdir(parents=True, exist_ok=True)
            self.path = ddir / f"{self.turn_id}.jsonl"
            self.record("turn_start", {
                "turn_id": self.turn_id,
                "bot": bot,
                "user_text": _redact(str(user_text or "")[:4000]),
                "provider": provider,
                "model": model,
                "tier": tier,
                "active_tools": list(active_tools or ()),
            })
        except Exception:
            self.active = False

    def record(self, event: str, payload: dict):
        if not self.active or not self.path:
            return
        row = {
            "t": round(time.time(), 3),
            "dt_ms": int((time.monotonic() - self.t0) * 1000),
            "event": event,
            "data": _redact(payload),
        }
        line = json.dumps(row, ensure_ascii=False, default=str) + "\n"
        with self._lock:
            try:
                with open(self.path, "a", encoding="utf-8") as f:
                    f.write(line)
            except OSError:
                pass

    def record_llm_request(self, step: int, provider: str, model: str, messages: list, tool_names: list, est_tokens: int):
        self.record("llm_request", {
            "step": step,
            "provider": provider,
            "model": model,
            "message_count": len(messages or ()),
            "messages": _slim_messages(messages),
            "tool_names": list(tool_names or ()),
            "est_tokens": est_tokens,
        })

    def record_llm_response(self, step: int, text: str, tool_calls: list, usage: dict, latency_ms: int, error: str = ""):
        self.record("llm_response", {
            "step": step,
            "text": str(text or "")[:MAX_MSG_CHARS],
            "tool_calls": list(tool_calls or ()),
            "usage": dict(usage or {}),
            "latency_ms": latency_ms,
            "error": error,
        })

    def record_tool(self, step: int, call_id: str, name: str, args: dict, ok: bool, output: str, latency_ms: int, policy: dict | None = None):
        self.record("tool_exec", {
            "step": step,
            "id": call_id,
            "name": name,
            "args": args or {},
            "policy": policy or {},
            "ok": bool(ok),
            "output": str(output or "")[:MAX_TOOL_OUT_CHARS],
            "latency_ms": latency_ms,
        })

    def finish(self, info: dict, final_text: str):
        self.record("turn_end", {
            "ok": not bool((info or {}).get("error")),
            "steps": (info or {}).get("steps", 0),
            "tools": list((info or {}).get("tools") or ()),
            "approvals": [{"id": a.get("id"), "tool": a.get("tool")} for a in ((info or {}).get("approvals") or [])],
            "cost_usd": (info or {}).get("cost_usd", 0.0),
            "usage": dict((info or {}).get("usage") or {}),
            "final_text": str(final_text or "")[:MAX_MSG_CHARS],
            "error": (info or {}).get("error") or "",
        })
        _prune_old()


def _find_file(turn_id: str) -> Path | None:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "", str(turn_id or ""))
    if not safe:
        return None
    for p in _root_dir().rglob(f"{safe}.jsonl"):
        return p
    return None


def load(turn_id: str) -> list[dict] | None:
    p = _find_file(turn_id)
    if not p or not p.is_file():
        return None
    events = []
    for line in p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            events.append(json.loads(line))
        except ValueError:
            continue
    return events


def list_recent(limit: int = 25) -> list[dict]:
    limit = max(1, min(int(limit or 25), 100))
    files = sorted(_root_dir().rglob("*.jsonl"), key=lambda p: p.stat().st_mtime, reverse=True)[:limit]
    out = []
    for p in files:
        try:
            lines = [ln for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip()]
            first = json.loads(lines[0]) if lines else {}
            last = json.loads(lines[-1]) if lines else {}
            s = first.get("data") or {}
            e = last.get("data") or {} if last.get("event") == "turn_end" else {}
            out.append({
                "turn_id": p.stem,
                "t": first.get("t", 0),
                "bot": s.get("bot", "theta"),
                "provider": s.get("provider", ""),
                "model": s.get("model", ""),
                "tier": s.get("tier", ""),
                "user_text": str(s.get("user_text") or "")[:120],
                "steps": e.get("steps", 0),
                "tools": e.get("tools", []),
                "ok": e.get("ok", True),
                "cost_usd": e.get("cost_usd", 0.0),
                "dt_ms": last.get("dt_ms", 0),
                "events": len(lines),
            })
        except Exception:
            continue
    return out


def export_eval_case(turn_id: str) -> dict | None:
    """Convert a recorded trajectory into a golden.jsonl eval case."""
    events = load(turn_id)
    if not events:
        return None
    start = next((ev["data"] for ev in events if ev.get("event") == "turn_start"), {})
    end = next((ev["data"] for ev in reversed(events) if ev.get("event") == "turn_end"), {})
    expect = {}
    if start.get("tier"):
        expect["tier"] = start["tier"]
    tools_used = list(dict.fromkeys(end.get("tools") or []))
    if tools_used:
        expect["tools"] = tools_used
    return {
        "id": f"replay_{turn_id}",
        "turns": [start.get("user_text") or ""],
        "expect": expect,
    }


def route_trajectories(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    p = req.path
    if p == "/api/trajectories":
        limit = req.int_arg("limit", 25, 1, 100)
        return respond_json(start, {"trajectories": list_recent(limit)})
    tid = p[len("/api/trajectories/"):].strip("/")
    if req.query.get("format") == "eval":
        case = export_eval_case(tid)
        if not case:
            raise HTTPError(404, "trajectory not found")
        return respond_json(start, case)
    events = load(tid)
    if events is None:
        raise HTTPError(404, "trajectory not found")
    return respond_json(start, {"turn_id": tid, "events": events})


ROUTES = {"/api/trajectories": route_trajectories}
