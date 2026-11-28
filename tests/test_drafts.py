"""Two drafts (server/drafts.py): with the setting on, a DeepSeek writer makes a second draft and a grader sends the
better one, whole (nothing streams first); the verdict, the draft not sent and a lesson are kept; lessons and cards
that keep winning reach the prompt; a card the grader asks for is made; off, or without budget, draft A goes out
as before. The model is faked."""
import http.client, json, os, sys, tempfile, threading
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
os.environ.pop("PROTOS_KEY", None)
from server import app as appmod, cards, db, drafts, ext, models, persona, router, subagents, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init(); ext.reset(); tools._ext_reset(); tools._ext(); router.CLASSIFIER = None
LOG = []
B_TEXT = "Yep, **bring a coat**: 21° by the end. Want me to text Sam you're running late?"
VERDICT = {"pick_b": True, "card": None}


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    sysmsg = messages[0]["content"]
    if sysmsg.startswith("You improve one reply"):
        LOG.append("writer")
        return {"text": B_TEXT, "usage": {"tokens_in": 900, "tokens_out": 60}}
    if sysmsg.startswith("You grade two candidate"):
        LOG.append("grader")
        u = messages[-1]["content"]
        u = u[u.index("Reply 1:"):]  # the chat history above may hold B from an earlier turn
        one_is_b = u.index(B_TEXT) < u.index("Reply 2:") if B_TEXT in u else False
        pick = (1 if one_is_b else 2) if VERDICT["pick_b"] else (2 if one_is_b else 1)
        return {"text": json.dumps({"pick": pick, "why": "matches their short style and offers the next task",
                                    "lesson": "Lead with the answer, then offer the next task in one line.", "card": VERDICT["card"]}),
                "usage": {"tokens_in": 1200, "tokens_out": 50}}
    LOG.append("main")
    if on_text:
        on_text("It will be cold, 34 degrees now and 21 by the end of the game, so a coat is a good idea.")
    return {"text": "It will be cold, 34 degrees now and 21 by the end of the game, so a coat is a good idea.", "tool_calls": [],
            "usage": {"tokens_in": 10, "tokens_out": 20}}


def fake_stream(provider, model, messages, max_tokens=1024, usage=None):
    LOG.append("main")
    return iter(["It will be cold, ", "so a coat is a good idea."])


models.call, models.stream = fake_call, fake_stream
cards.cardify = lambda user_text, reply, kind, now: {"type": kind, "title": "made by the grader's ask"}


def sse(port, text):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=20)
    c.request("POST", "/api/chat", body=json.dumps({"bot": "theta", "text": text}).encode(), headers={"Content-Type": "application/json"})
    events, ev, data = [], None, []
    for line in c.getresponse().read().decode().split("\n"):
        if not line:
            if data:
                events.append((ev, json.loads("\n".join(data))))
            ev, data = None, []
        elif line.startswith("event: "):
            ev = line[7:]
        elif line.startswith("data: "):
            data.append(line[6:])
    c.close()
    return events


httpd = appmod.make("127.0.0.1", 0)
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()
done = lambda evs: [d for e, d in evs if e == "done"][-1]  # noqa: E731
deltas = lambda evs: [d["text"] for e, d in evs if e == "delta"]  # noqa: E731

# ---------------------------------------------------------------- off: as before
evs = sse(port, "do i need a coat for the game tonight")
check("off by default: one draft, no writer or grader", "writer" not in LOG and not done(evs)["meta"].get("drafts"))

# ---------------------------------------------------------------- on: two drafts, the better one sent whole
db.set_setting("two_drafts", True)
LOG.clear()
spent0 = subagents.spent_today()
evs = sse(port, "do i need a coat for the game tonight")
d = done(evs)
check("on: a second draft is written and graded", LOG.count("writer") == 1 and LOG.count("grader") == 1, LOG)
check("the grader's pick is what's sent", d["text"] == B_TEXT and d["meta"]["drafts"]["picked"] == "b", d)
check("and it goes out whole: nothing of draft A streamed first", deltas(evs) == [B_TEXT], deltas(evs))
check("the verdict keeps why, a lesson, and the draft not sent", d["meta"]["drafts"]["why"] and d["meta"]["drafts"]["lesson"]
      and "coat is a good idea" in d["meta"]["drafts"]["other"], d["meta"]["drafts"])
check("both calls come out of the workers' budget", subagents.spent_today() > spent0)

VERDICT["pick_b"] = False
evs = sse(port, "and tomorrow?")
check("when the grader prefers draft A, A is sent", "coat is a good idea" in done(evs)["text"] and done(evs)["meta"]["drafts"]["picked"] == "a")

# ---------------------------------------------------------------- a card the grader asks for
VERDICT.update(pick_b=True, card="checklist")
evs = sse(port, "what do i need to pack for the trip")
check("a card the grader says would help is made", any(c.get("type") == "checklist" for c in done(evs)["meta"].get("cards") or []), done(evs)["meta"].get("cards"))

# ---------------------------------------------------------------- learning
n = drafts.notes()
check("the lessons reach the prompt", "Lead with the answer, then offer the next task" in n and n in persona.system_prompt("theta"), n)
for _ in range(8):
    drafts._log({"picked": "b", "lesson": "", "card": "table"}, "a", "b")
check("and when cards keep winning, a line to reach for them", "Cards have been helping lately" in drafts.notes())

# ---------------------------------------------------------------- no budget
db.set_setting("subagent_daily_usd", subagents.spent_today())
LOG.clear()
evs = sse(port, "one more")
check("without budget, draft A goes out alone", "writer" not in LOG and done(evs)["meta"].get("drafts", {}).get("skipped"))
httpd.shutdown()
print("all drafts tests passed")
