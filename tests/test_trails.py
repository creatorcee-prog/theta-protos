"""Trails (server/trails.py): findings filed, tagged and signed by their author's address; reading one for a job
strengthens its trail, which fades with time; ask_author wakes the author; escalate goes one level up (worker ->
agent -> Theta -> user); workers file their results and keep their chat. The model is faked."""
import io, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
from server import agents, app, db, ext, models, router, tools, trails, workers


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


def wait(pred, s=10):
    end = time.time() + s
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


def call(path):
    p, _, qs = path.partition("?")
    env = {"REQUEST_METHOD": "GET", "PATH_INFO": p, "QUERY_STRING": qs, "CONTENT_LENGTH": "0", "wsgi.input": io.BytesIO(b""), "HTTP_X_PROTOS_KEY": "k"}
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


db.init(); ext.reset(); tools._ext_reset(); tools._ext(); router.CLASSIFIER = None
GOALS = []


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    GOALS.append(messages[-1]["content"] if messages else "")
    text = "Three desks under $500: FlexiSpot E7 $380, Uplift V2 $499, Fully Jarvis $479. All have 3+ year warranties."
    if on_text:
        on_text(text)
    return {"text": text, "tool_calls": [], "usage": {"tokens_in": 300, "tokens_out": 40}}


models.call = fake_call
agents.create({"name": "Job hunter"})

# ---------------------------------------------------------------- filing, signed
out = tools.execute("file_away", {"title": "Standing desks under $500", "body": "FlexiSpot E7 $380; Uplift V2 $499",
                                  "tags": ["desks", "Shopping!"], "how": "web_search: standing desk under 500"}, {"bot": "job-hunter"})
e = trails.search("desks")[0]
check("file_away files it, signed with the caller's address", e["author"] == "job-hunter@home" and "#%d" % e["id"] in str(out), out)
# (every entry now also gets date tags, so the check looks at the tags that were given, then at the dates)
check("every tag is signed too, and cleaned", [(t["tag"], t["by"]) for t in e["tags"] if not t["tag"][:2] in ("d-", "m-", "y-")] == [("desks", "job-hunter@home"), ("shopping", "job-hunter@home")])
check("and dated: day, month and year tags, so agents remember when it happened", sum(t["tag"][:2] in ("d-", "m-", "y-") for t in e["tags"]) == 3
      and any(t["tag"].startswith("d-20") for t in e["tags"]))
old = trails.file("you@home", "Hiked Angels Landing", tags=["experience"], when=time.time() - 40 * 86400)
check("something that happened earlier is dated when it happened", any(t["tag"] == trails.date_tags(time.time() - 40 * 86400)[0] for t in old["tags"]))
check("how it was found is kept", e["how"] == "web_search: standing desk under 500")
tools.execute("file_away", {"title": "Ergonomic chairs", "body": "Steelcase Leap", "tags": ["chairs"], "how": "a review"},
              {"bot": "theta", "worker": "j1", "address": "w1.theta@home"})
check("a worker signs with its own address", trails.search("chairs")[0]["author"] == "w1.theta@home")

# ---------------------------------------------------------------- the trail: use strengthens, time fades
s0 = trails.get(e["id"])["trail"]
r = str(tools.execute("trail_read", {"id": e["id"], "why": "comparing desks for the home office"}, {"bot": "theta"}))
e2 = trails.get(e["id"])
check("reading it for a job strengthens the trail", e2["trail"] > s0 and e2["uses"] == 1 and "FlexiSpot" in r, (s0, e2["trail"]))
u = trails.uses(e["id"])[0]
check("and records who used it and what for", u["by"] == "theta@home" and u["why"] == "comparing desks for the home office")
old = dict(e2, last_used=time.time() - 14 * 86400)
check("a trail halves after two weeks unused", abs(trails.effective(old) - e2["strength"] / 2) < 0.01)
check("search finds by words and tags, strongest first", trails.search("", ["desks"])[0]["id"] == e["id"])
tools.execute("trail_tag", {"id": e["id"], "tags": ["office"]}, {"bot": "theta"})
check("a tag added later is signed by whoever added it", any(t["tag"] == "office" and t["by"] == "theta@home" for t in trails.get(e["id"])["tags"]))

# ---------------------------------------------------------------- ask the author
GOALS.clear()
r = str(tools.execute("ask_author", {"id": e["id"], "question": "why is this tagged shopping?"}, {"bot": "theta"}))
check("ask_author wakes the author at its address", "job-hunter@home" in r, r)
check("its worker gets the entry and the question", wait(lambda: any("why is this tagged shopping?" in g and "#%d" % e["id"] in g for g in GOALS)))
check("and the answer comes back to the asker's chat", wait(lambda: any("answered" in m["text"] for m in db.messages("theta"))))
check("the entry is marked questioned", trails.get(e["id"])["state"] == "questioned")
r = str(tools.execute("ask_author", {"id": e["id"], "question": "and office?", "tag": "office"}, {"bot": "theta"}))
check("asking about a tag goes to that tag's author (here: yourself)", "your own entry" in r, r)

# ---------------------------------------------------------------- escalation, one level at a time
tools.execute("escalate", {"issue": "the price page needs a login", "id": e["id"]}, {"bot": "job-hunter", "worker": "j9", "address": "w9.job-hunter@home"})
check("a worker escalates to its agent's chat", any("Escalated by w9.job-hunter@home" in m["text"] for m in db.messages("job-hunter")))
r = str(tools.execute("escalate", {"issue": "I can't see the bank"}, {"bot": "job-hunter"}))
check("an agent escalates to Theta", "theta@home" in r and wait(lambda: any(j["agent"] == "theta" and "Escalation" in j["title"] for j in workers.all_jobs())), r)
pushes = []
from server import push  # noqa: E402
push.notify = lambda *a, **k: pushes.append(a) or 1
tools.execute("escalate", {"issue": "the bank needs your login again"}, {"bot": "theta"})
check("Theta escalates to the user: top of the chat and a notification", any("This needs you" in m["text"] for m in db.messages("theta")) and pushes)
check("the entry is marked escalated", trails.get(e["id"])["state"] == "escalated")

# ---------------------------------------------------------------- workers file their results and keep their chat
j = workers.start("job-hunter", "Find desks", "Find three standing desks under $500")
check("a worker's result is filed, signed by the worker", wait(lambda: any(x["id"] == j["id"] and x.get("filed") for x in workers.all_jobs())))
f = trails.get([x for x in workers.all_jobs() if x["id"] == j["id"]][0]["filed"])
check("tagged with its agent, and how it was found", f["author"] == j["address"] and any(t["tag"] == "job-hunter" for t in f["tags"]) and f["how"].startswith("worker job:"), f)
s, d = call(f"/api/workers/{j['id']}")
check("GET /api/workers/<id> gives its chat and its files", s == 200 and d["chat"] and any(x["id"] == f["id"] for x in d["files"]), d.get("chat"))
s, d = call("/api/trails?tag=desks")
check("GET /api/trails lists filed entries", s == 200 and any(x["id"] == e["id"] for x in d["entries"]))
s, d = call(f"/api/trails/{e['id']}")
check("GET /api/trails/<id> includes who used it", s == 200 and d["used"] and d["used"][0]["by"] == "theta@home")
print("all trails tests passed")
