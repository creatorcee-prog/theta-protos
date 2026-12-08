"""Hermes-inspired Post-Turn Background Learning Loop for Theta.

After non-trivial turns (>=2 tools, error recovery, or explicit user correction),
quietly distills durable lessons into:
  - persona/USER.md   (user preferences)
  - persona/MEMORY.md (environment/project facts)
  - SKILL.md          (reusable procedural playbooks)

All proposals land in ~/.config/theta-protos/pending/ for safe review unless
PROTOS_LEARN_AUTO_MEMORY=1 is set for low-risk USER/MEMORY bullets.
Locked skills are never auto-modified.
"""

import json
import os
import re
import threading
import time
from pathlib import Path

from . import models, skills

_PENDING_DIR = Path(os.environ.get("PROTOS_PENDING_DIR") or (skills.USER_CONFIG_DIR / "pending"))
_CORRECTION_RX = re.compile(
    r"\b(from now on|always remember|never do that|next time|don'?t forget|remember that|stop doing|prefer when you)\b",
    re.I,
)

_DISTILL_SCHEMA = {
    "type": "object",
    "properties": {
        "should_save": {"type": "boolean"},
        "kind": {"type": "string", "enum": ["none", "user", "memory", "skill"]},
        "fact": {"type": "string", "description": "Short 1-line bullet for USER.md or MEMORY.md."},
        "skill_name": {"type": "string", "description": "Lowercase slug if kind=='skill'."},
        "skill_description": {"type": "string"},
        "skill_content": {"type": "string", "description": "Concise markdown playbook steps if kind=='skill'."},
        "reason": {"type": "string"},
    },
    "required": ["should_save", "kind"],
}

_lock = threading.Lock()
_last_run = 0.0
MIN_INTERVAL_S = 20.0


def _ensure_pending() -> Path:
    _PENDING_DIR.mkdir(parents=True, exist_ok=True)
    return _PENDING_DIR


def should_distill(user_text: str, tools_ran: list, had_error: bool = False) -> bool:
    if os.environ.get("PROTOS_LEARN_DISABLED") == "1":
        return False
    if had_error:
        return True
    if len(tools_ran or ()) >= 2:
        return True
    if _CORRECTION_RX.search(user_text or ""):
        return True
    return False


def stage_proposal(proposal: dict) -> dict:
    d = _ensure_pending()
    pid = f"lrn-{int(time.time() * 1000)}"
    item = {
        "id": pid,
        "created_at": round(time.time(), 1),
        "status": "pending",
        "kind": proposal.get("kind") or "memory",
        "fact": str(proposal.get("fact") or "").strip(),
        "skill_name": str(proposal.get("skill_name") or "").strip().lower(),
        "skill_description": str(proposal.get("skill_description") or "").strip(),
        "skill_content": str(proposal.get("skill_content") or "").strip(),
        "reason": str(proposal.get("reason") or "").strip()[:240],
    }
    (d / f"{pid}.json").write_text(json.dumps(item, indent=2), encoding="utf-8")
    # Cap pending queue to 30 newest
    old = sorted(d.glob("lrn-*.json"))[:-30]
    for f in old:
        f.unlink(missing_ok=True)
    return item


def list_pending() -> list[dict]:
    d = _ensure_pending()
    out = []
    for f in sorted(d.glob("lrn-*.json"), reverse=True):
        try:
            j = json.loads(f.read_text(encoding="utf-8"))
            if j.get("status") == "pending":
                out.append(j)
        except Exception:
            continue
    return out


def review_proposal(pid: str, decision: str) -> dict:
    d = _ensure_pending()
    fp = d / f"{pid}.json"
    if not fp.exists():
        raise FileNotFoundError(f"Proposal {pid} not found")
    item = json.loads(fp.read_text(encoding="utf-8"))
    dec = str(decision or "").strip().lower()
    if dec not in ("approve", "reject"):
        raise ValueError("decision must be 'approve' or 'reject'")
    if dec == "reject":
        item["status"] = "rejected"
        fp.write_text(json.dumps(item, indent=2), encoding="utf-8")
        return {"ok": True, "status": "rejected", "id": pid}

    kind = item.get("kind")
    if kind in ("user", "memory"):
        ok, msg = skills.append_md_fact(kind, item.get("fact") or "")
        item["status"] = "applied" if ok else "failed"
        item["result"] = msg
    elif kind == "skill":
        msg = skills.manage_skill(
            op="update",
            name=item.get("skill_name") or "",
            description=item.get("skill_description") or "",
            content=item.get("skill_content") or "",
        )
        item["status"] = "applied"
        item["result"] = msg
    else:
        item["status"] = "ignored"
        item["result"] = "nothing to apply"
    fp.write_text(json.dumps(item, indent=2), encoding="utf-8")
    return {"ok": item["status"] == "applied", "status": item["status"], "id": pid, "result": item.get("result", "")}


def _distill_worker(bot: str, user_text: str, reply_text: str, tools_ran: list, had_error: bool):
    try:
        prompt = (
            f"User message:\n{(user_text or '')[:1000]}\n\n"
            f"Tools ran: {', '.join(tools_ran or []) or '(none)'} (had_error={had_error})\n\n"
            f"Assistant reply:\n{(reply_text or '')[:1200]}\n\n"
            "Did this turn reveal a DURABLE user preference (kind='user'), environment/project fact (kind='memory'), "
            "or a reusable multi-step workaround/playbook (kind='skill')? "
            "If it was ordinary one-off chatter, set should_save=false and kind='none'."
        )
        res = models.structured_json(
            prompt=prompt,
            schema=_DISTILL_SCHEMA,
            system="You are Theta's background learning distiller. Be highly selective: only save durable, reusable lessons.",
            max_tokens=450,
            timeout=30.0,
        )
        if not res or not res.get("should_save") or res.get("kind") == "none":
            return
        kind = res.get("kind")
        if kind in ("user", "memory") and os.environ.get("PROTOS_LEARN_AUTO_MEMORY") == "1":
            skills.append_md_fact(kind, res.get("fact") or "")
        else:
            stage_proposal(res)
    except Exception:
        pass


def maybe_learn_async(bot: str, user_text: str, reply_text: str, tools_ran: list, had_error: bool = False):
    """Fire-and-forget post-turn background distillation (rate-limited, never blocks the user)."""
    global _last_run
    if not should_distill(user_text, tools_ran, had_error=had_error):
        return False
    now = time.monotonic()
    with _lock:
        if now - _last_run < MIN_INTERVAL_S:
            return False
        _last_run = now
    t = threading.Thread(
        target=_distill_worker,
        args=(bot, user_text, reply_text, list(tools_ran or ()), had_error),
        name="theta-learn",
        daemon=True,
    )
    t.start()
    return True


def route_learn(req, start):
    from .app import HTTPError, read_json, respond_json
    if req.method == "GET":
        return respond_json(start, {"pending": list_pending()})
    if req.method == "POST":
        body = read_json(req) or {}
        pid = str(body.get("id") or "").strip()
        decision = str(body.get("decision") or "").strip()
        if not pid or not decision:
            raise HTTPError(400, "id and decision ('approve'|'reject') are required")
        try:
            return respond_json(start, review_proposal(pid, decision))
        except FileNotFoundError as e:
            raise HTTPError(404, str(e))
        except ValueError as e:
            raise HTTPError(400, str(e))
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/learn/pending": route_learn}
