"""2-Layer Post-Action & Tool-Order Verifier for Theta.

Runs after tool turns to check BOTH:
  Layer 1 (Deterministic, 0ms):
    - Enforces hard tool-order invariants on the ordered trace
      (e.g., pc_act/pc_mouse_stroke should follow pc_screenshot/pc_ui_tree;
      failed write tools without a later successful retry are flagged).
  Layer 2 (Fast 4B Local Judge, e.g. qwen3:4b via Ollama structured_json):
    - Inspects {user_request, ordered_tool_trace, final_reply} and returns
      strict JSON: {verified, order_ok, issue, missing_step}.
    - Skips trivial small-talk turns (0ms overhead when no tools ran).
"""

import os
import threading
import time

from . import models

DEFAULT_VERIFIER_MODEL = "qwen3:4b"

_VERIFY_SCHEMA = {
    "type": "object",
    "properties": {
        "verified": {"type": "boolean", "description": "True if the tools ran in a sensible order and the final reply honestly matches what actually happened."},
        "order_ok": {"type": "boolean", "description": "True if tool calls were sequenced logically (e.g. look before click, lookup before edit)."},
        "issue": {"type": "string", "description": "Short 1-sentence description of any mismatch, skipped step, or bad tool order; empty string if verified."},
        "missing_step": {"type": "string", "description": "Optional concrete next step if something was missed; empty string if done."},
    },
    "required": ["verified", "order_ok", "issue"],
}

_GUI_ACT_TOOLS = frozenset({"pc_act", "pc_mouse_stroke"})
_GUI_LOOK_TOOLS = frozenset({"pc_screenshot", "pc_ui_tree"})
_WRITE_PREFIXES = (
    "calendar_add", "calendar_move", "calendar_delete", "remind_me",
    "pc_open", "pc_run", "pc_act", "pc_write_file", "call_me", "call_someone",
    "send_text", "send_email_draft", "memory_edit", "skill_manage",
)

_lock = threading.Lock()
_stats = {"checked": 0, "passed": 0, "flagged": 0, "recent": []}


def verifier_model() -> str:
    return (os.environ.get("PROTOS_VERIFIER_MODEL") or DEFAULT_VERIFIER_MODEL).strip()


def enabled() -> bool:
    return os.environ.get("PROTOS_VERIFIER_DISABLED") != "1"


def _flatten_actions(trace: list) -> list[dict]:
    out = []
    for st in (trace or []):
        for a in (st.get("actions") or []):
            out.append({
                "step": st.get("step", 0),
                "name": str(a.get("name") or ""),
                "ok": bool(a.get("ok", True)),
                "summary": str(a.get("summary") or ""),
            })
    return out


def check_deterministic(trace: list) -> list[str]:
    """Layer 1: fast 0ms invariant & tool-order checks."""
    actions = _flatten_actions(trace)
    if not actions:
        return []
    issues = []
    saw_look = False
    failed_writes = {}
    succeeded_writes = set()

    for a in actions:
        name = a["name"]
        ok = a["ok"]
        if name in _GUI_LOOK_TOOLS and ok:
            saw_look = True
        if name in _GUI_ACT_TOOLS and not saw_look:
            issues.append(f"Tool order: '{name}' ran without inspecting the screen first (pc_screenshot/pc_ui_tree).")
            saw_look = True  # only flag once
        if any(name.startswith(p) for p in _WRITE_PREFIXES):
            if ok:
                succeeded_writes.add(name)
                failed_writes.pop(name, None)
            else:
                failed_writes[name] = a["summary"] or name

    for fname in failed_writes:
        if fname not in succeeded_writes:
            issues.append(f"Write tool '{fname}' failed and was not successfully retried.")
    return issues


def verify_turn(user_text: str, trace: list, reply_text: str, use_llm: bool = True) -> dict:
    """Run Layer 1 (deterministic) + Layer 2 (4B local judge) on a completed tool turn."""
    t0 = time.monotonic()
    actions = _flatten_actions(trace)
    if not enabled() or not actions:
        return {"checked": False, "verified": True, "order_ok": True, "issue": "", "ms": 0}

    det_issues = check_deterministic(trace)
    order_ok = not any("Tool order:" in x for x in det_issues)
    llm_issue = ""
    missing = ""
    llm_ok = True
    used_model = "deterministic"

    if use_llm and "local" in models.available():
        vmod = verifier_model()
        trace_lines = "\n".join(
            f"{i}. [step {a['step']}] {a['name']} ({'ok' if a['ok'] else 'FAILED'}): {a['summary']}"
            for i, a in enumerate(actions[:16], 1)
        )
        prompt = (
            f"User request:\n{(user_text or '')[:600]}\n\n"
            f"Ordered tools executed:\n{trace_lines}\n\n"
            f"Assistant final reply:\n{(reply_text or '')[:1000]}\n\n"
            "Verify: (1) Were the tools called in a valid order? (2) Does the reply honestly match what the tools actually did, "
            "without claiming failed/unrun actions succeeded?"
        )
        try:
            res = models.structured_json(
                prompt=prompt,
                schema=_VERIFY_SCHEMA,
                system="You are a strict, concise post-action verifier. Flag ONLY real tool failures, wrong tool order, or false claims.",
                provider="local",
                model=vmod,
                max_tokens=200,
                timeout=15.0,
            )
            used_model = vmod
            llm_ok = bool(res.get("verified", True))
            if not res.get("order_ok", True):
                order_ok = False
            llm_issue = str(res.get("issue") or "").strip()[:220]
            missing = str(res.get("missing_step") or "").strip()[:180]
        except Exception:
            # If 4B model isn't pulled or times out, fall back cleanly to Layer 1
            used_model = "deterministic"

    all_issues = list(det_issues)
    if not llm_ok and llm_issue and llm_issue not in all_issues:
        all_issues.append(llm_issue)
    verified = (len(all_issues) == 0) and llm_ok
    ms = int((time.monotonic() - t0) * 1000)

    out = {
        "checked": True,
        "verified": verified,
        "order_ok": order_ok,
        "issue": " ".join(all_issues)[:260],
        "missing_step": missing,
        "model": used_model,
        "ms": ms,
        "actions_checked": len(actions),
    }
    with _lock:
        _stats["checked"] += 1
        if verified:
            _stats["passed"] += 1
        else:
            _stats["flagged"] += 1
        _stats["recent"].append({
            "t": round(time.time(), 1),
            "verified": verified,
            "order_ok": order_ok,
            "model": used_model,
            "ms": ms,
            "issue": out["issue"][:120],
        })
        if len(_stats["recent"]) > 20:
            del _stats["recent"][:-20]
    return out


def status() -> dict:
    with _lock:
        return {
            "enabled": enabled(),
            "model": verifier_model(),
            "checked": _stats["checked"],
            "passed": _stats["passed"],
            "flagged": _stats["flagged"],
            "recent": list(_stats["recent"]),
        }


def route_verifier(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, status())


ROUTES = {"/api/verifier": route_verifier}
