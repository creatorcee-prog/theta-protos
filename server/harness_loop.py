"""Autonomous Fresh-Context Goal Loop (claude-code-harness + Codex pattern).

Maintains Markdown source-of-truth ledgers (`spec.md` + `Plans.md`) on disk and
executes up to `max_cycles` (default 6, hard cap 8) fresh-context agent cycles —
each cycle tackles the next unchecked `- [ ]` item in `Plans.md`, verifies it,
updates the checklist, and wakes up clean on the next step to eliminate context rot.
"""

import os
import re
import secrets
import threading
import time
from pathlib import Path

from . import models, skills

MAX_CYCLES_HARD = 8
_UNCHECKED_RX = re.compile(r"^- \[ \]\s+(.+)$", re.M)

_PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "spec": {"type": "string", "description": "Concise acceptance criteria."},
        "steps": {
            "type": "array",
            "items": {"type": "string"},
            "minItems": 2,
            "maxItems": 8,
        },
    },
    "required": ["spec", "steps"],
}

_lock = threading.Lock()
_loops = {}  # loop_id -> state dict


def _loops_dir() -> Path:
    base = Path(os.environ.get("PROTOS_DATA") or (Path.home() / ".local/share/theta-protos"))
    d = base / "loops"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _next_unchecked(plans_md: str):
    m = _UNCHECKED_RX.search(plans_md or "")
    return m.group(1).strip() if m else None


def _mark_step_done(plans_path: Path, step_text: str, note: str = ""):
    cur = plans_path.read_text(encoding="utf-8")
    target = f"- [ ] {step_text}"
    suffix = f" — {note[:120]}" if note else ""
    replacement = f"- [x] {step_text}{suffix}"
    if target in cur:
        plans_path.write_text(cur.replace(target, replacement, 1), encoding="utf-8")


def init_ledger(goal: str, steps: list[str] = None, cwd: str = "") -> tuple[str, Path]:
    lid = f"loop-{int(time.time())}-{secrets.token_hex(2)}"
    ldir = _loops_dir() / lid
    ldir.mkdir(parents=True, exist_ok=True)
    spec_txt = f"# Spec\n\nGoal: {goal}\n"
    if cwd:
        spec_txt += f"Working directory: `{cwd}`\n"
    step_list = [str(s).strip() for s in (steps or []) if str(s).strip()]
    if not step_list:
        try:
            plan = models.structured_json(
                prompt=f"Create a concise spec and 3-6 concrete executable checklist steps for:\n\n{goal}",
                schema=_PLAN_SCHEMA,
                system="You are a disciplined engineering planner. Keep steps atomic and verifiable.",
                max_tokens=450,
                timeout=25.0,
            )
            if plan.get("spec"):
                spec_txt += "\n## Acceptance Criteria\n" + str(plan["spec"]).strip() + "\n"
            step_list = [str(s).strip() for s in (plan.get("steps") or []) if str(s).strip()]
        except Exception as e:
            print(f"[protos] harness_loop planner fallback: {type(e).__name__}: {e}", flush=True)
    if not step_list:
        step_list = [f"Investigate and plan: {goal}", f"Execute main work for: {goal}", "Verify results and summarize"]
    plans_txt = "# Plans\n\n" + "\n".join(f"- [ ] {s}" for s in step_list[:MAX_CYCLES_HARD]) + "\n"
    (ldir / "spec.md").write_text(spec_txt, encoding="utf-8")
    (ldir / "Plans.md").write_text(plans_txt, encoding="utf-8")
    return lid, ldir


def _run_loop_thread(lid: str, ldir: Path, bot: str, cwd: str, max_cycles: int):
    from . import agent, persona, router, tools
    spec_path = ldir / "spec.md"
    plans_path = ldir / "Plans.md"
    cascade = skills.cascade_agents_md(cwd) if cwd else ""

    for cycle in range(1, max_cycles + 1):
        with _lock:
            st = _loops.get(lid)
            if not st or st.get("stop_requested"):
                if st:
                    st["status"] = "stopped"
                return
            st["cycle"] = cycle
        plans_md = plans_path.read_text(encoding="utf-8")
        step = _next_unchecked(plans_md)
        if not step:
            with _lock:
                _loops[lid]["status"] = "done"
            break
        with _lock:
            _loops[lid]["current_step"] = step

        spec_md = spec_path.read_text(encoding="utf-8")
        prompt = (
            f"You are executing Cycle {cycle}/{max_cycles} of an autonomous goal loop.\n"
            f"Focus ONLY on this unchecked step:\n> {step}\n\n"
            f"--- spec.md ---\n{spec_md[:1600]}\n\n"
            f"--- Plans.md ---\n{plans_md[:1600]}\n"
        )
        if cascade:
            prompt += f"\n--- Repo AGENTS.md ---\n{cascade[:1600]}\n"
        prompt += "\nExecute this step using your tools, verify the outcome, and reply with a 1-2 sentence completion summary."

        try:
            avail = models.available()
            prov = "local" if "local" in avail else (avail[0] if avail else None)
            if not prov:
                raise RuntimeError("No model provider available")
            is_local = (prov == "local")
            model_id = models.default_model(prov)
            sys_p = persona.system_prompt(bot=bot, tools=True, lean=is_local)
            msgs = [{"role": "system", "content": sys_p}, {"role": "user", "content": prompt}]
            route = router.Route(
                tier="think",
                model=model_id,
                provider=prov,
                why="harness_loop",
                candidates=((prov, model_id),),
            )
            info = {}
            res = agent.run(
                route,
                msgs,
                lambda _ev, _data: None,
                info=info,
                ctx={
                    "bot": bot,
                    "sources": [],
                    "user_text": prompt,
                    "stopped": lambda: bool(_loops.get(lid, {}).get("stop_requested")),
                },
                max_steps=8,
            )
            text = res.get("text") if isinstance(res, dict) else str(res or "")
            first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
            summary = (first_line or "Completed step.")[:140]
            _mark_step_done(plans_path, step, summary)
            with _lock:
                _loops[lid]["log"].append({"cycle": cycle, "step": step, "summary": summary, "t": round(time.time(), 1)})
        except Exception as e:
            with _lock:
                _loops[lid]["log"].append({"cycle": cycle, "step": step, "error": str(e)[:180], "t": round(time.time(), 1)})
                _loops[lid]["status"] = "error"
            return

    with _lock:
        if _loops[lid]["status"] == "running":
            _loops[lid]["status"] = "done"
    try:
        from . import app
        if hasattr(app, "broadcast_event"):
            app.broadcast_event("sync", {"bot": bot, "reason": f"harness_loop:{lid}"})
    except Exception as e:
        print(f"[protos] harness_loop broadcast failed: {type(e).__name__}: {e}", flush=True)


def start_loop(goal: str, steps: list[str] = None, cwd: str = "", max_cycles: int = 6, bot: str = "theta") -> dict:
    cap = max(1, min(int(max_cycles or 6), MAX_CYCLES_HARD))
    lid, ldir = init_ledger(goal, steps=steps, cwd=cwd)
    state = {
        "id": lid,
        "goal": goal,
        "cwd": cwd,
        "dir": str(ldir),
        "status": "running",
        "cycle": 0,
        "max_cycles": cap,
        "current_step": "",
        "stop_requested": False,
        "created_at": round(time.time(), 1),
        "log": [],
    }
    with _lock:
        _loops[lid] = state
    t = threading.Thread(target=_run_loop_thread, args=(lid, ldir, bot, cwd, cap), name=f"theta-{lid}", daemon=True)
    t.start()
    return dict(state)


def stop_loop(lid: str = "") -> dict:
    with _lock:
        targets = [lid] if lid and lid in _loops else [k for k, v in _loops.items() if v.get("status") == "running"]
        for k in targets:
            _loops[k]["stop_requested"] = True
            _loops[k]["status"] = "stopping"
    return {"stopped": targets}


def list_loops() -> list[dict]:
    with _lock:
        return [dict(v) for v in sorted(_loops.values(), key=lambda x: x["created_at"], reverse=True)]


def _tool_harness_loop(args, ctx):
    op = str(args.get("op") or "start").strip().lower()
    if op == "status":
        items = list_loops()
        if not items:
            return "No active or recent autonomous loops."
        return "\n".join(
            f"- {x['id']} [{x['status']}] cycle {x['cycle']}/{x['max_cycles']}: {x['goal']} (current: {x['current_step'] or 'done'})"
            for x in items[:5]
        )
    if op == "stop":
        r = stop_loop(str(args.get("id") or ""))
        return f"Stop requested for: {', '.join(r['stopped']) or 'none'}."
    goal = str(args.get("goal") or "").strip()
    if not goal:
        raise ValueError("goal is required to start a harness_loop")
    st = start_loop(
        goal=goal,
        steps=args.get("steps"),
        cwd=str(args.get("cwd") or ""),
        max_cycles=int(args.get("max_cycles") or 6),
        bot=(ctx or {}).get("bot") or "theta",
    )
    return f"Started autonomous loop `{st['id']}` (up to {st['max_cycles']} fresh-context cycles, ledger at `{st['dir']}/Plans.md`)."


LOOP_TOOLS = [
    {
        "name": "harness_loop",
        "risk": "write",
        "description": "Start, inspect, or stop an autonomous multi-cycle goal loop backed by spec.md + Plans.md (each cycle runs with fresh context to prevent context rot).",
        "params": {
            "type": "object",
            "properties": {
                "op": {"type": "string", "enum": ["start", "status", "stop"]},
                "goal": {"type": "string", "description": "Overall goal for op='start'."},
                "steps": {"type": "array", "items": {"type": "string"}, "description": "Optional explicit checklist steps for Plans.md."},
                "cwd": {"type": "string", "description": "Optional project directory (loads directory-cascading AGENTS.md)."},
                "max_cycles": {"type": "integer", "description": "Max fresh-context cycles (1-8, default 6)."},
                "id": {"type": "string", "description": "Loop ID for op='stop'."},
            },
            "required": ["op"],
        },
        "fn": _tool_harness_loop,
    },
]


def route_loop(req, start):
    from .app import HTTPError, read_json, respond_json
    if req.method == "GET":
        return respond_json(start, {"loops": list_loops()})
    if req.method == "POST":
        body = read_json(req) or {}
        op = str(body.get("op") or "start").lower()
        if op == "stop":
            return respond_json(start, stop_loop(str(body.get("id") or "")))
        goal = str(body.get("goal") or "").strip()
        if not goal:
            raise HTTPError(400, "goal is required")
        return respond_json(start, start_loop(goal, steps=body.get("steps"), cwd=str(body.get("cwd") or ""),
                                              max_cycles=int(body.get("max_cycles") or 6)))
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/harness/loop": route_loop}
