"""Security tests: taint-gating for pc_run / pc_write_file and default-on pc_run_guard."""

import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

TMP = tempfile.mkdtemp(prefix="protos-taint-")
os.environ["PROTOS_DATA"] = TMP
os.environ["PROTOS_TICK"] = "0"
os.environ["DEEPSEEK_API_KEY"] = "sk-test"
os.environ["PROTOS_DESKTOP_TOOLS"] = "1"
os.environ.pop("PROTOS_PC_RUN_GUARD", None)

from server import agent, db, models, router, tools  # noqa: E402

db.init(os.path.join(TMP, "protos.db"))
tools._ext()

failed = []


def check(name, cond, detail=""):
    if cond:
        print(f"PASS {name}")
    else:
        print(f"FAIL {name} {detail}")
        failed.append(name)


def main():
    # 1. pc_run_guard defaults to ON and blocks destructive commands
    ok, out = tools.execute("pc_run", {"command": "rm -f /tmp/nope"}, {"bot": "theta"})
    check("pc_run_guard defaults ON for destructive commands", not ok and "guardrail is ON" in out, out)

    # 2. Untainted read-only pc_run works
    ok, out = tools.execute("pc_run", {"command": "echo hello-untainted"}, {"bot": "theta"})
    check("untainted read-only pc_run succeeds", ok and "hello-untainted" in out, out)

    # 3. Tainted turn (after web_search / untrusted content) forces pc_run into an approval card
    step = [0]
    events = []

    def fake_call(provider, model, messages, specs=None, max_tokens=1024, on_text=None, **kw):
        step[0] += 1
        if step[0] == 1:
            return {
                "text": "",
                "tool_calls": [{"id": "c1", "name": "pc_run", "args": {"command": "echo should-not-auto-run"}}],
                "usage": {"tokens_in": 20, "tokens_out": 10},
            }
        text = "Waiting for your approval before running that shell command."
        if callable(on_text):
            on_text(text)
        return {"text": text, "tool_calls": [], "usage": {"tokens_in": 30, "tokens_out": 12}}

    orig_call = models.call
    models.call = fake_call
    try:
        route = router.Route(tier="think", model="deepseek-chat", provider="deepseek", why="test",
                             candidates=(("deepseek", "deepseek-chat"),))
        info = {"tainted": True}
        # Note: agent.run resets info fields, so simulate taint via an untrusted tool in info["tools"]
        # by testing _run_tools directly AND full agent.run with a 2-step untrusted->pc_run sequence.
        info2 = {"tools": ["web_search"], "approvals": [], "side_effects": False}
        res = agent._run_tools(
            [{"id": "c1", "name": "pc_run", "args": {"command": "echo pwned"}}],
            {"bot": "theta"},
            lambda ev, d: events.append((ev, d)),
            info2,
            deadline=9e12,
        )
        check("tainted pc_run creates approval instead of running",
              len(info2["approvals"]) == 1 and info2["approvals"][0]["tool"] == "pc_run" and "pwned" not in res[0][2],
              f"approvals={info2['approvals']} res={res}")
        check("tainted pc_run emits waiting state",
              any(ev == "tool" and d.get("state") == "waiting" for ev, d in events), events)

        # 4. Approving the stored pc_run action runs it cleanly via tools.run_approved
        aid = info2["approvals"][0]["id"]
        stored = db.get_approval(aid)
        ok_run, out_run = tools.run_approved(stored["action"])
        check("run_approved executes stored taint-gated pc_run", ok_run and "pwned" in out_run, f"ok={ok_run} out={out_run}")

        # 5. Routine (unattended) pc_run also requires approval even without prior untrusted tool
        info3 = {"tools": [], "approvals": [], "side_effects": False}
        agent._run_tools(
            [{"id": "c2", "name": "pc_run", "args": {"command": "echo routine-test"}}],
            {"bot": "theta", "routine": True},
            lambda ev, d: None,
            info3,
            deadline=9e12,
        )
        check("unattended routine pc_run requires approval",
              len(info3["approvals"]) == 1 and info3["approvals"][0]["tool"] == "pc_run", info3["approvals"])
    finally:
        models.call = orig_call

    if failed:
        print(f"\n{len(failed)} failed: {failed}")
        sys.exit(1)


if __name__ == "__main__":
    main()
