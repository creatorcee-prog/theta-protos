#!/usr/bin/env python3
"""Inspect, export, and policy-replay Theta JSONL trajectories.

Usage:
    python3 tools/replay_trajectory.py --list
    python3 tools/replay_trajectory.py --show <turn_id>
    python3 tools/replay_trajectory.py --export-eval <turn_id>
    python3 tools/replay_trajectory.py --replay-policies <turn_id>
"""

import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from server import policies, trajectories  # noqa: E402


def cmd_list(limit: int):
    rows = trajectories.list_recent(limit)
    if not rows:
        print("No trajectories recorded yet.")
        return
    for r in rows:
        status = "OK " if r["ok"] else "ERR"
        tools = ",".join(r["tools"][:4]) or "-"
        print(f"{r['turn_id']}  [{status}]  {r['provider']}/{r['model']}  steps={r['steps']}  "
              f"{r['dt_ms']}ms  tools={tools}  | {r['user_text'][:60]}")


def cmd_show(turn_id: str):
    events = trajectories.load(turn_id)
    if events is None:
        print(f"Trajectory not found: {turn_id}", file=sys.stderr)
        sys.exit(1)
    for ev in events:
        kind = ev.get("event")
        dt = ev.get("dt_ms", 0)
        d = ev.get("data") or {}
        if kind == "turn_start":
            print(f"[{dt:5d}ms] START bot={d.get('bot')} {d.get('provider')}/{d.get('model')} tier={d.get('tier')}")
            print(f"          user: {d.get('user_text', '')[:200]}")
        elif kind == "llm_request":
            print(f"[{dt:5d}ms] LLM_REQ step={d.get('step')} msgs={d.get('message_count')} ~{d.get('est_tokens')}tok tools={len(d.get('tool_names') or [])}")
        elif kind == "llm_response":
            tcs = [c.get("name") for c in (d.get("tool_calls") or [])]
            print(f"[{dt:5d}ms] LLM_RES step={d.get('step')} {d.get('latency_ms')}ms calls={tcs} err={d.get('error') or '-'}")
        elif kind == "tool_exec":
            pol = (d.get("policy") or {}).get("action", "-")
            out = str(d.get("output") or "").replace("\n", " ")[:120]
            print(f"[{dt:5d}ms] TOOL    step={d.get('step')} {d.get('name')} ok={d.get('ok')} policy={pol} {d.get('latency_ms')}ms -> {out}")
        elif kind == "turn_end":
            print(f"[{dt:5d}ms] END     ok={d.get('ok')} steps={d.get('steps')} cost=${d.get('cost_usd', 0):.5f}")


def cmd_export_eval(turn_id: str):
    case = trajectories.export_eval_case(turn_id)
    if not case:
        print(f"Trajectory not found: {turn_id}", file=sys.stderr)
        sys.exit(1)
    print(json.dumps(case, ensure_ascii=False))


def cmd_replay_policies(turn_id: str):
    events = trajectories.load(turn_id)
    if events is None:
        print(f"Trajectory not found: {turn_id}", file=sys.stderr)
        sys.exit(1)
    ran_tools = []
    for ev in events:
        if ev.get("event") != "tool_exec":
            continue
        d = ev.get("data") or {}
        name = d.get("name") or ""
        args = d.get("args") or {}
        ran_tools.append(name)
        dec = policies.evaluate(name, args, ctx={"bot": "theta"}, info={"tools": list(ran_tools)})
        prev = (d.get("policy") or {}).get("action") or "allow"
        changed = " (CHANGED!)" if dec["action"] != prev else ""
        print(f"step={d.get('step')}  {name:18s}  was={prev:5s} -> now={dec['action']:5s}  [{dec['source']}] {dec['reason']}{changed}")


def main():
    ap = argparse.ArgumentParser(description="Theta trajectory inspector & policy replayer")
    ap.add_argument("--list", action="store_true", help="List recent trajectories")
    ap.add_argument("--limit", type=int, default=25)
    ap.add_argument("--show", metavar="TURN_ID", help="Print a trajectory step by step")
    ap.add_argument("--export-eval", metavar="TURN_ID", help="Export trajectory as a golden.jsonl case")
    ap.add_argument("--replay-policies", metavar="TURN_ID", help="Re-evaluate tool calls against current policies")
    args = ap.parse_args()

    if args.show:
        cmd_show(args.show)
    elif args.export_eval:
        cmd_export_eval(args.export_eval)
    elif args.replay_policies:
        cmd_replay_policies(args.replay_policies)
    else:
        cmd_list(args.limit)


if __name__ == "__main__":
    main()
