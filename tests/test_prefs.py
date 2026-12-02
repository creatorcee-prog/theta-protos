"""The preference test (server/prefs.py): the writer of the final rewrite is sampled from the user's picks; every so
often both writers rewrite and the user picks blind, which moves the odds; a pick makes that version the reply.
The models are faked."""
import json, os, random, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="1", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test", ANTHROPIC_API_KEY="sk-ant-test")
os.environ.pop("PROTOS_KEY", None)
from server import db, drafts, models, prefs, subagents, workers


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
keys = [k for k, _, _ in prefs.available()]
check("both writers are available with both keys", any(k.startswith("deepseek:") for k in keys) and "anthropic:claude-haiku-5-5" in keys, keys)
DS = next(k for k in keys if k.startswith("deepseek:"))
HK = "anthropic:claude-haiku-5-5"

# sampling follows the picks: after Haiku wins 20 of 20, it writes nearly every time
db.set_setting("writer_prefs", {HK: {"wins": 20, "losses": 0}, DS: {"wins": 0, "losses": 20}})
rng = random.Random(7)
n = sum(1 for _ in range(200) if prefs.pick_writer(rng)[0] == "anthropic")
check("the preferred writer writes most of the time", n > 180, n)
db.set_setting("writer_prefs", {})
n = sum(1 for _ in range(400) if prefs.pick_writer(rng)[0] == "anthropic")
check("with no picks yet, both write about as often", 140 < n < 260, n)

# a test turn: armed once per turn, both askers agree, take() uses it up; not again within the gap
class Always:
    def random(self): return 0.0
db.set_setting("pref_arm", {}); db.set_setting("pref_last_ask", 0)
check("a turn can be armed as a test", prefs.armed(now=10 ** 6, rng=Always()))
check("the second ask in the same turn agrees", prefs.armed(now=10 ** 6 + 1, rng=Always()))
check("take() uses the decision up", prefs.take(now=10 ** 6 + 2) and not prefs.take(now=10 ** 6 + 3))
db.set_setting("pref_last_ask", 10 ** 6)
check("not again within six hours", not prefs.armed(now=10 ** 6 + 3600, rng=Always()))
db.set_setting("pref_arm", {})
db.set_setting("pref_test", False)
check("off in settings: never a test", not prefs.armed(now=10 ** 9, rng=Always()))
db.set_setting("pref_test", None); db.set_setting("pref_arm", {})

# offer and record: blind order, the pick wins a point, the other loses one
cmp_ = prefs.offer([(DS, "deepseek version"), (HK, "haiku version")], now=5000)
check("the offer has two options and no model names", len(cmp_["options"]) == 2 and "anthropic" not in json.dumps(cmp_), cmp_)
hk_opt = next(o["k"] for o in cmp_["options"] if o["text"] == "haiku version")
check("recording a pick names the winning writer", prefs.record(cmp_["id"], hk_opt) == HK)
c = prefs.counts()
check("the winner gains and the other loses", c[HK]["wins"] == 1 and c[DS]["losses"] == 1, c)
check("a test can be answered only once", prefs.record(cmp_["id"], hk_opt) is None)

# the whole turn: two drafts off, but this turn is a test, so both writers rewrite and the reply carries the choice
CALLS = []


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    CALLS.append((provider, messages[0]["content"][:20]))
    if messages[0]["content"].startswith("You improve one reply"):
        return {"text": f"Rewrite by {provider}", "usage": {"tokens_in": 500, "tokens_out": 30}}
    return {"text": json.dumps({"pick": 1, "why": "", "lesson": "", "card": None}), "usage": {"tokens_in": 500, "tokens_out": 20}}


models.call = fake_call
workers.left = lambda *a, **k: 1.0
subagents._spend = lambda *a, **k: None
db.set_setting("two_drafts", False); db.set_setting("pref_arm", {"t": __import__("time").time(), "on": True})
text, meta = drafts.choose("Do I need a coat?", [], "Yes, it's cold.")
check("a test turn asks both writers", {p for p, s in CALLS if s.startswith("You improve")} == {"deepseek", "anthropic"}, CALLS)
check("the reply carries the choice, blind", meta.get("compare") and len(meta["compare"]["options"]) == 2
      and text in {o["text"] for o in meta["compare"]["options"]}, meta)

# an ordinary two-drafts turn: the writer is the sampled one, the grader DeepSeek
CALLS.clear(); db.set_setting("two_drafts", True); db.set_setting("pref_arm", {"t": __import__("time").time(), "on": False})
db.set_setting("writer_prefs", {HK: {"wins": 50, "losses": 0}, DS: {"wins": 0, "losses": 50}})
text, meta = drafts.choose("Do I need a coat?", [], "Yes, it's cold.")
check("the preferred writer rewrites, DeepSeek grades", CALLS[0][0] == "anthropic" and CALLS[1][0] == "deepseek"
      and meta["drafts"]["writer"] == HK, (CALLS, meta))

# the route: a pick makes that version the reply
mid = db.add_message("theta", "assistant", "x", {"compare": prefs.offer([(DS, "A text"), (HK, "B text")])})["id"]
m = db.get_message(mid); cmp_ = m["meta"]["compare"]


class Req:
    method = "POST"
    def __init__(self, b): self.b = b
    def json(self): return self.b


got = {}
out = prefs._route_pick(Req({"msg_id": mid, "id": cmp_["id"], "k": cmp_["options"][1]["k"]}), lambda s, h: got.setdefault("s", s))
m = db.get_message(mid)
check("the picked version becomes the reply", m["text"] == cmp_["options"][1]["text"] and m["meta"]["compare"]["picked"] == cmp_["options"][1]["k"], m)
print("all prefs tests passed")
