"""Helpers on every message (server/helpers.py): a DeepSeek scout reads each message alongside Theta; its notes reach
a quick reply and a tool turn; it's paid from the shared worker budget, saved on the message, and skipped when the
budget is used or the setting is off. The model is faked."""
import http.client, json, os, sys, tempfile, threading, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_HELPERS="1", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
os.environ.pop("PROTOS_KEY", None)
from server import app as appmod, db, ext, helpers, models, router, subagents, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init(); ext.reset(); tools._ext_reset(); tools._ext(); router.CLASSIFIER = None
MAIN, SCOUT = [], []
SCOUT_JSON = {"intent": "check the weather for the game", "tools": ["weather"], "context": "the game is at 7 at Ball Arena",
              "watch": "say whether a coat is needed", "tone": "short, lowercase"}
DELAY = {"s": 0.0}


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    if "You are a helper for Theta" in messages[0]["content"]:
        time.sleep(DELAY["s"])
        SCOUT.append({"provider": provider, "messages": messages})
        return {"text": json.dumps(SCOUT_JSON), "tool_calls": [], "usage": {"tokens_in": 1500, "tokens_out": 80}}
    MAIN.append(messages)
    if on_text:
        on_text("Bring a coat.")
    return {"text": "Bring a coat.", "tool_calls": [], "reasoning": "", "usage": {"tokens_in": 10, "tokens_out": 2}}


def fake_stream(provider, model, messages, max_tokens=1024, usage=None):
    MAIN.append(messages)
    return iter(["sure thing."])


models.call, models.stream = fake_call, fake_stream


def sse(port, text):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    c.request("POST", "/api/chat", body=json.dumps({"bot": "theta", "text": text}).encode(), headers={"Content-Type": "application/json"})
    out = c.getresponse().read().decode()
    c.close()
    return out


httpd = appmod.make("127.0.0.1", 0)
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

# ---------------------------------------------------------------- a tool turn
sse(port, "do i need a coat for the game tonight")
check("a scout reads the message, on DeepSeek", len(SCOUT) == 1 and SCOUT[0]["provider"] == "deepseek")
check("it sees the message", "do i need a coat for the game tonight" in SCOUT[0]["messages"][-1]["content"])
first = MAIN[0]
blob = json.dumps(first)
check("its notes reach Theta's turn, marked as hints", "A helper's quick read" in blob and "Ball Arena" in blob and "short, lowercase" in blob)
u = [m for m in db.messages("theta") if m["role"] == "user"][-1]
check("the notes are kept on the message, with what they cost", u["meta"].get("helper", {}).get("intent") == "check the weather for the game"
      and u["meta"]["helper"]["cost_usd"] > 0, u["meta"])
check("and paid from the workers' budget", subagents.spent_today() > 0)

# ---------------------------------------------------------------- a late scout: notes come at the next step
MAIN.clear(); SCOUT.clear()
sc = helpers.Scout()
check("a scout that isn't in yet gives no notes", sc.notes() == "")
sc.data = {"intent": "x"}
check("once in, its notes are given once", sc.notes().startswith("[A helper") and sc.notes() == "")

# ---------------------------------------------------------------- off, and out of budget
db.set_setting("helpers", False)
SCOUT.clear()
sse(port, "what's on my calendar tomorrow")
check("the setting turns them off", not SCOUT)
db.set_setting("helpers", True)
db.set_setting("subagent_daily_usd", subagents.spent_today())
SCOUT.clear()
sse(port, "and the day after?")
check("with the workers' budget used, helpers skip quietly", not SCOUT)
db.set_setting("subagent_daily_usd", 0.05)

# ---------------------------------------------------------------- a quick reply waits only a moment
DELAY["s"] = 3.0
MAIN.clear(); SCOUT.clear()
t = time.monotonic()
sse(port, "haha nice")
check("a slow scout holds a reply up by about a second at most", time.monotonic() - t < helpers.WAIT + 1.5, time.monotonic() - t)
httpd.shutdown()
print("all helpers tests passed")
