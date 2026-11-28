"""Keeping Sonnet off the bill unless it's needed: everyday messages don't route to the code tier; the code tier tries
DeepSeek first; a stuck turn escalates to DeepSeek's reasoner, not Sonnet; the reply checker grades with DeepSeek;
one Sonnet fallback doesn't stick; and every model call is counted by the part of Theta that made it."""
import os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_CLASSIFIER="0",
                  DEEPSEEK_API_KEY="sk-test", ANTHROPIC_API_KEY="sk-ant-test")
from server import db, models, router, selfcheck


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
router.CLASSIFIER = None
EVERYDAY = ["Let me know when the package arrives", "Update me on the weather tomorrow", "Select the best option for dinner",
            "Send the json to Sam", "Var Hub is coming saturday", "Public library hours?", "ok cool;", "Can you check the html of that page",
            "I got a ValidationError on the DMV site", "What does this function do in my day"]
wrong = [m for m in EVERYDAY if router.decide(m)[0] == "code"]
check("everyday messages don't go to the code tier", not wrong, wrong)
CODE = ["TypeError: cannot read property x of undefined", "fix my python script it throws an error", "def foo(x):\n    return x",
        "```js\nconst a = 1\n```", "SELECT name FROM users WHERE id = 3", "git push keeps failing"]
missed = [m for m in CODE if router.decide(m)[0] != "code"]
check("real code still does", not missed, missed)
check("the code tier tries DeepSeek first", router.candidates("code")[0][0] == "deepseek", router.candidates("code"))
check("no tier starts with Sonnet when DeepSeek is set up",
      all(router.candidates(t)[0][0] != "anthropic" for t in ("quick", "think", "code", "search")))

# a stuck turn: the stronger model is DeepSeek's reasoner, not Sonnet
strong = [c for c in router.candidates("think") if models.supports_tools(c[0]) and c != ("deepseek", "deepseek-chat")]
strong = [c for c in strong if c[0] != "anthropic"] or strong
check("a stuck turn escalates to DeepSeek's reasoner", strong[0] == ("deepseek", "deepseek-reasoner"), strong)
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "server", "agent.py")).read()
check("and agent.py says so", 'strong = [c for c in strong if c[0] != "anthropic"] or strong' in src)

# the reply checker: DeepSeek models grade each other
check("a deepseek-chat reply is graded by deepseek-reasoner", selfcheck._grader("deepseek-chat") == ("deepseek", "deepseek-reasoner"))
check("a deepseek-reasoner reply is graded by deepseek-chat, not Sonnet", selfcheck._grader("deepseek-reasoner") == ("deepseek", "deepseek-chat"))

# one Sonnet answer doesn't keep Sonnet first
last = router.Route(tier="quick", model="claude-sonnet-5-5", provider="anthropic", why="fallback", candidates=(), t=time.time())
r = router.pick("ok and then?", [], [], last=last)
check("a Sonnet fallback doesn't stick for the next message", r.provider == "deepseek", (r.provider, r.model, r.why))

# the ledger: every call, by model and caller, with its cost
def fake_gen(provider, model, messages, max_tokens, tools, usage, *rest):
    usage.update(tokens_in=1000, tokens_out=100)
    yield "text", "hi"
models._GENS["deepseek"] = fake_gen


ns = {"__name__": "server.cards", "models": models}  # a function that looks, to the ledger, like it's in server/cards.py
exec("def cardify_probe():\n    return models.complete('deepseek', 'deepseek-chat', [{'role': 'user', 'content': 'x'}])", ns)
ns["cardify_probe"](); ns["cardify_probe"]()
rows = models.ledger(1)
row = next((r for r in rows if r["caller"] == "cards.cardify_probe"), None)
check("every model call is counted by the part of Theta that made it", row and row["calls"] == 2 and row["model"] == "deepseek-chat", rows)
check("with its cost", row["cost_usd"] > 0, row)
print("all cost tests passed")
