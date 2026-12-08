"""Tests for server/harness_loop.py (autonomous fresh-context goal loop)."""

import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

TMP = tempfile.mkdtemp(prefix="protos-harness-loop-")
os.environ["PROTOS_DATA"] = TMP
os.environ["PROTOS_TICK"] = "0"
os.environ["DEEPSEEK_API_KEY"] = "sk-test"

from server import db, harness_loop, models  # noqa: E402

db.init(os.path.join(TMP, "protos.db"))

failed = []


def check(name, cond, detail=""):
    if cond:
        print(f"PASS {name}")
    else:
        print(f"FAIL {name} {detail}")
        failed.append(name)


def main():
    calls = []

    def fake_call(provider, model, messages, tools=None, max_tokens=1024, on_text=None, **kw):
        calls.append((provider, model, len(messages)))
        text = f"Finished cycle {len(calls)} cleanly."
        if callable(on_text):
            on_text(text)
        return {
            "text": text,
            "tool_calls": [],
            "usage": {"tokens_in": 40, "tokens_out": 10},
        }

    orig_call = models.call
    orig_avail = models.available
    models.call = fake_call
    models.available = lambda: ["deepseek"]
    try:
        st = harness_loop.start_loop(
            goal="Verify harness loop execution",
            steps=["Inspect state", "Verify output"],
            max_cycles=4,
        )
        lid = st["id"]
        ldir = Path(st["dir"])

        # Wait up to 5 seconds for background thread to finish
        deadline = time.monotonic() + 5.0
        cur = st
        while time.monotonic() < deadline:
            items = [x for x in harness_loop.list_loops() if x["id"] == lid]
            if items and items[0]["status"] in ("done", "error", "stopped"):
                cur = items[0]
                break
            time.sleep(0.05)

        check("loop reaches done without error", cur["status"] == "done", f"status={cur['status']} log={cur['log']}")
        check("both steps executed in fresh cycles", len(cur["log"]) == 2 and len(calls) == 2, f"log={cur['log']}")
        plans_md = (ldir / "Plans.md").read_text(encoding="utf-8")
        check("Plans.md marks both steps checked", plans_md.count("- [x] ") == 2 and "- [ ] " not in plans_md, plans_md)
        check("spec.md written", (ldir / "spec.md").exists())
    finally:
        models.call = orig_call
        models.available = orig_avail

    if failed:
        print(f"\n{len(failed)} failed: {failed}")
        sys.exit(1)


if __name__ == "__main__":
    main()
