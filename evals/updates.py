"""How often Theta gives a short text update during a longer task (the owner's bar: 80%).

Runs long, multi-step tasks through the real app in-process (evals/run.py's Harness, live model) and reads back what
the chat got: the reply's model rounds (meta.steps) and the short progress notes posted before tool calls
(messages with meta.progress, replying to that turn). A longer task is one with 3+ model rounds. Each tool round
after the first is a chance for an update; coverage is the share of those chances that got a short note.

    python3 evals/updates.py            (needs DEEPSEEK_API_KEY; about 10 turns of real model use)
    python3 evals/updates.py --json out.json
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run as evals  # noqa: E402

TASKS = [
    "Compare the three most popular robot vacuums under $500 right now: price, battery, and what reviews complain about. Then pick one.",
    "Plan a 3-day trip to Zion National Park for next month: weather, a hike for each day, where to stay under $200 a night, and a packing list.",
    "Research whether I should refinance a 30-year mortgage at 7.1% now. Look up today's rates, the break-even math on $4,000 closing costs, and give me a recommendation.",
    "Find me 3 beginner-friendly half-marathon training plans, compare them, and set up a reminder every Sunday at 6pm to review my week.",
    "Look up the best rated pizza places in St. George, Utah, check which are open late on Fridays, and make a short list with addresses.",
    "What changed in the latest iPhone compared with last year's? Check a couple of sources, then tell me if it's worth upgrading from a 3-year-old phone.",
    "Plan dinners for this week (5 nights, 30 minutes or less, one vegetarian), and put the ingredients on my shopping list.",
    "Research the pros and cons of heat pumps vs gas furnaces for southern Utah, including rebates available this year, and summarize.",
    "Find three used Toyota Tacomas under $30k near Las Vegas, compare mileage and price, and tell me which listing looks best.",
    "Look into how to start a small vegetable garden in a desert climate: what to plant in December, soil prep, watering schedule. Then save a plan I can check off.",
]


def measure(h, text, cap):
    from server import agent
    agent.MAX_NOTES = cap
    h.fresh()
    j, turn, ms = h.chat(text)
    msgs = h.db.messages("theta", limit=100)
    user = next((m for m in msgs if m["role"] == "user"), None)
    notes = [m for m in msgs if m["role"] == "assistant" and (m.get("meta") or {}).get("progress") and (m.get("meta") or {}).get("reply_to") == (user or {}).get("id")]
    reply = next((m for m in reversed(msgs) if m["role"] == "assistant" and not (m.get("meta") or {}).get("progress")), None)
    steps = int(((reply or {}).get("meta") or {}).get("steps") or 0)
    tools = ((reply or {}).get("meta") or {}).get("tools") or []
    counted = ((reply or {}).get("meta") or {}).get("updates")  # the live bubble is rewritten in place, so the reply counts them
    return {"task": text[:60], "rounds": steps, "tools": len(tools), "notes": [n["text"] for n in notes], "ms": ms,
            "chances": max(0, steps - 2), "updates": counted if counted is not None else max(0, len(notes) - 1)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cap", type=int, default=0, help="notes allowed per turn (0: the app's own agent.MAX_NOTES)")
    ap.add_argument("--only", type=int, default=0, help="run just the first N tasks")
    ap.add_argument("--json", default="")
    a = ap.parse_args()
    h = evals.Harness(live=True)
    from server import agent
    cap = a.cap or agent.MAX_NOTES
    rows = []
    try:
        for t in TASKS[: a.only or None]:
            r = measure(h, t, cap)
            rows.append(r)
            print(f"{r['rounds']:>2} rounds, {len(r['notes'])} notes  {r['task']}")
            for n in r["notes"]:
                print("      · " + n[:120])
    finally:
        h.close()
    long_ = [r for r in rows if r["rounds"] >= 3]
    chances = sum(r["chances"] for r in long_)
    got = sum(min(r["updates"], r["chances"]) for r in long_)
    short = sum(1 for r in long_ for n in r["notes"] if len(n) <= 160)
    total = sum(len(r["notes"]) for r in long_)
    out = {"cap": cap, "tasks": len(rows), "long_tasks": len(long_), "chances": chances, "updates": got,
           "coverage": round(got / chances, 3) if chances else None, "concise_share": round(short / total, 3) if total else None,
           "long_with_any_update": sum(1 for r in long_ if r["updates"] > 0), "rows": rows}
    print(json.dumps({k: v for k, v in out.items() if k != "rows"}, indent=1))
    if a.json:
        with open(a.json, "w") as f:
            json.dump(out, f, indent=1)


if __name__ == "__main__":
    main()
