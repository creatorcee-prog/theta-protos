"""Watches and projects (server/watches.py, server/projects.py), with the network and the model faked: a news watch
learns what's out on its first look and speaks only about new stories; a price watch reads the page's own price and
speaks on a drop (or under a target); a project's parts each get a worker that files under the project; a product
comparison merges into one table and a pick once every worker is done; workers and the team's files are always
offered to Theta."""
import json, os, sys, tempfile, time
sys.dont_write_bytecode = True
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_QUIET="1", DEEPSEEK_API_KEY="sk-test")
from server import db, ext, models, persona, projects, tools, trails, watches, workers  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
PAGES = {}
watches._get = lambda url, limit=0: PAGES[url.split("?")[0] if "news.google" not in url else "news"]
feed = lambda items: "<rss><channel>" + "".join(f"<item><title>{t} - Src</title><link>https://n.example/{i}</link><source>Src</source></item>" for i, t in items) + "</channel></rss>"  # noqa: E731

# ---------------------------------------------------------------- news and topic watches
PAGES["news"] = feed([(1, "Old story"), (2, "Older story")])
w = watches.add("topic", "St. George housing")
check("the first look only learns what's out (no message)", watches.check(w) is None and len(w["seen"]) == 2)
PAGES["news"] = feed([(3, "Rents fall for third month"), (1, "Old story")])
m = watches.check(w)
check("a new story: one message with it, nothing about the old ones", m and "Rents fall for third month" in m["text"] and "Old story" not in m["text"]
      and m["meta"]["source"] == "watch", m and m["text"])
check("nothing new: quiet", watches.check(w) is None)

# ---------------------------------------------------------------- price watches
page = lambda p: f'<script type="application/ld+json">{{"@type":"Product","offers":{{"@type":"Offer","price":"{p}"}}}}</script>'  # noqa: E731
check("the page's own price, from its structured data", watches.price_of(page("348.00")) == 348.0)
check("or its product price meta", watches.price_of('<meta property="product:price:amount" content="1,299.99">') == 1299.99)
PAGES["https://shop.example/sony"] = page("348")
pw = watches.add("price", "Sony WH-1000XM6", "https://shop.example/sony", below=300)
check("the first look remembers the price", watches.check(pw) is None and pw["last_price"] == 348)
PAGES["https://shop.example/sony"] = page("329")
check("a drop that's still over the target: quiet", watches.check(pw) is None)
PAGES["https://shop.example/sony"] = page("289")
m = watches.check(pw)
check("under the target: says so, with the old price", m and "$289.00" in m["text"] and "$329.00" in m["text"] and "under your $300" in m["text"], m and m["text"])
check("a price watch needs the product's link", not tools.execute("watch_add", {"kind": "price", "subject": "x"}, {})[0])
ok, out = tools.execute("watch_list", {}, {})
check("watch_list shows them", ok and "St. George housing" in out and "Sony" in out, out)

# ---------------------------------------------------------------- projects
STARTED = []


def fake_start(agent_id, title, goal, origin=None, reply_to=None, now=None, tags=()):
    j = {"id": f"j{len(STARTED)}", "agent": agent_id, "address": f"w{len(STARTED) + 1}.theta@home", "title": title, "goal": goal,
         "state": "running", "message": None, "tags": list(tags)}
    STARTED.append(j)
    return j


workers.start = fake_start
workers._jobs = lambda: STARTED
ok, out = tools.execute("project_start", {"title": "Move to St. George", "goal": "Find a 2-bed rental under $1,800", "parts": ["neighborhoods", "rentals"]}, {"bot": "theta"})
p = projects.projects()[0]
check("a project's parts each get a worker now", ok and len(STARTED) == 2 and p["jobs"] == ["j0", "j1"], out)
check("and they file under the project", all(j["tags"] == [f"project-{p['id']}"] for j in STARTED))
trails.file("w1.theta@home", "Little Valley: quiet, newer builds", "...", tags=[f"project-{p['id']}", "worker"])
tools.execute("project_note", {"project": "Move to St. George", "text": "Needs a garage"}, {})
ok, out = tools.execute("project_read", {"project": p["id"]}, {})
check("project_read: goal, notes, workers and what's filed", ok and "Needs a garage" in out and "Little Valley" in out and "w2.theta@home" in out, out)

STARTED.clear()
ok, out = tools.execute("compare_products", {"items": ["Sony WH-1000XM6", "Bose QC Ultra"], "criteria": "noise canceling, battery"}, {"bot": "theta"})
cp = projects.projects()[0]
check("compare: one worker per product", ok and len(STARTED) == 2 and cp["kind"] == "compare", out)
check("compare needs 2 to 5", not tools.execute("compare_products", {"items": ["one"]}, {})[0])
projects.tick(time.time())
check("not merged while workers are running", not projects.projects()[0].get("merged"))
for j in STARTED:
    j["state"] = "done"
    j["message"] = db.add_message("theta", "assistant", f"{j['title']}: $348, great ANC, 30 h battery")["id"]
CALLS = []
models.call = lambda provider, model, messages, tools_=None, max_tokens=1024, **k: CALLS.append(messages) or {
    "text": json.dumps({"columns": ["", "Price", "Battery"], "rows": [["Sony", "$348", "30 h"], ["Bose", "$379", "24 h"]], "pick": "Sony: better battery for less."}),
    "usage": {"tokens_in": 900, "tokens_out": 120}}
msg = projects._merge(projects.projects()[0])
card = msg["meta"]["cards"][0]
check("all done: one table and a pick, posted", card["type"] == "table" and card["rows"][0][0] == "Sony" and "Sony: better battery" in msg["text"], msg)
check("merged once", projects.projects()[0]["merged"] and projects.projects()[0]["state"] == "done")

# ---------------------------------------------------------------- Theta uses workers and the team's files
picked = tools.pick_tools("what's a good mattress")
check("start_job and trail_search are always offered (they came only with words like 'job')", "start_job" in picked and "trail_search" in picked, picked)
check("and Theta is told to hand off long jobs, split parts, and check the files first",
      "start_job" in persona.STYLE and "trail_search" in persona.STYLE and "One worker per part" in persona.STYLE)
check("voice notes are always offered, and Theta knows when to choose one", "voice_note" in picked and "voice_note" in persona.STYLE)
js = open(os.path.join(ROOT, "web", "features", "projects.js"), encoding="utf-8").read()
check("projects.js: the menu sheet with watches and projects, no innerHTML", "/api/watches" in js and "/api/projects" in js and ".innerHTML" not in js)
if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all project tests passed")
