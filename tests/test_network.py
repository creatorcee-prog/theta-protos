"""The network (server/network.py) over the files and tags: entries' kind-prefixed tags are the nodes, dated by their
date tags; things on one entry are linked; it finds connections the user might miss (two things never mentioned
together that share links, something that keeps coming back, a project gone quiet, an earlier decision); it grows
from the conversation with one model call (faked here) that files decisions and experiences, dated when they
happened; and Theta can note, look up and ask for connections."""
import io, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
from server import app, db, ext, models, network, persona, tools, trails  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


def call(method, path):
    path, _, qs = path.partition("?")
    env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": qs, "CONTENT_LENGTH": "0", "wsgi.input": io.BytesIO(b""), "HTTP_X_PROTOS_KEY": "k"}
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
now = time.time()
day = 86400
ago = lambda d: time.strftime("%Y-%m-%d", time.localtime(now - d * day))  # noqa: E731

# ---------------------------------------------------------------- noting things, dated
ok, out = tools.execute("network_note", {"kind": "experience", "title": "Hiked Angels Landing with Ana", "when": ago(60),
                                          "people": ["Ana"], "places": ["Zion"], "topics": ["hiking", "travel"]}, {"bot": "theta"})
e = trails.search("Angels Landing")[0]
tags = [t["tag"] for t in e["tags"]]
check("a note is filed with its kind, people, places and topics as tags", ok and {"experience", "person-ana", "place-zion", "topic-hiking", "topic-travel"} <= set(tags), tags)
check("and dated when it happened, not when it was told", f"d-{ago(60)}" in tags, tags)
tools.execute("network_note", {"kind": "info", "title": "Planning a December trip to Zion", "when": ago(30), "places": ["Zion"], "topics": ["hiking", "travel"]}, {"bot": "theta"})
tools.execute("network_note", {"kind": "info", "title": "Mark wants to train for a half marathon", "when": ago(5), "people": ["Mark"], "topics": ["hiking", "running"]}, {"bot": "theta"})
tools.execute("network_note", {"kind": "experience", "title": "Ran 10k with Mark", "when": ago(2), "people": ["Mark"], "topics": ["running", "travel"]}, {"bot": "theta"})
tools.execute("network_note", {"kind": "decision", "title": "Decided to rent in Little Valley instead of buying", "when": ago(10), "places": ["Little Valley"], "topics": ["housing"]}, {"bot": "theta"})
for d in (100, 70, 40):
    network.file_item({"kind": "info", "title": f"Sleep was rough ({d})", "when": ago(d), "topics": ["sleep"]})
p = trails.file("theta@home", "Old project note", tags=["project-abc123", "topic-budget"], now=now - 40 * day)
trails.file("theta@home", "Another project note", tags=["project-abc123", "topic-budget"], now=now - 30 * day)

g = network.build(now)
check("nodes come from the kind-prefixed tags", {"person-ana", "place-zion", "topic-hiking", "person-mark"} <= set(g["nodes"]), sorted(g["nodes"]))
check("things on one entry are linked", ("person-ana", "place-zion") in g["edges"])
check("a node knows when it first and last came up", g["nodes"]["place-zion"]["first"] == ago(60) and g["nodes"]["place-zion"]["last"] == ago(30))

ss = network.suggestions(g, now)
texts = " | ".join(s["text"] for s in ss)
check("a connection you might miss: Ana and Mark never came up together but both link to hiking and travel...",
      any(s["type"] == "bridge" and {s["a"], s["b"]} == {"person-ana", "person-mark"} for s in ss), texts)
check("something that keeps coming back across months", any(s["type"] == "recurring" and s["a"] == "topic-sleep" for s in ss), texts)
check("a project gone quiet", any(s["type"] == "quiet" and s["a"] == "project-abc123" for s in ss), texts)
check("an earlier decision when its subject comes up", any(s["type"] == "decision" for s in network.suggestions(g, now, focus="topic-housing")))

ok, out = tools.execute("network_look", {"name": "Zion"}, {})
check("network_look: what it's linked to and a dated timeline", ok and "Ana" in out and ago(60) in out and "Hiking" in out, out)
s, j = call("GET", "/api/network")
check("GET /api/network: nodes, links, suggestions, timeline", s == 200 and j["nodes"] and j["edges"] and j["suggestions"] and j["timeline"], {k: len(v) for k, v in j.items()})
s, j = call("GET", "/api/network?node=person-ana")
check("and one node: its links and entries", s == 200 and any(l["id"] == "place-zion" for l in j["links"]) and j["entries"], j)

# ---------------------------------------------------------------- growing from the conversation
db.add_message("theta", "user", "We finally booked the Zion cabin for Dec 8 with Ana.")
db.add_message("theta", "assistant", "Nice! Want a packing list?")
db.add_message("theta", "user", "Also I decided to stop drinking coffee after noon, sleep has been bad.")
SEEN = []
models.call = lambda provider, model, messages, tools_=None, max_tokens=1024, **k: SEEN.append(messages[0]["content"]) or {
    "text": json.dumps({"items": [{"kind": "decision", "title": "Stopped drinking coffee after noon", "body": "Because sleep has been bad.", "when": ago(0), "topics": ["sleep", "coffee"]},
                                  {"kind": "experience", "title": "Booked a cabin in Zion for Dec 8", "people": ["Ana"], "places": ["Zion"], "topics": ["travel"]}]}),
    "usage": {"tokens_in": 500, "tokens_out": 80}}
filed = network.grow(now)
check("one model call reads the new conversation and files what's worth keeping", len(SEEN) == 1 and "Zion cabin" in SEEN[0] and len(filed) == 2, filed)
check("a decision lands with its topics, and sleep keeps coming back", "topic-sleep" in [t["tag"] for t in filed[0]["tags"]]
      and network.build(now)["nodes"]["topic-sleep"]["count"] == 4)
check("it remembers where it read up to (nothing twice)", network.grow(now) == [] and len(SEEN) == 1)
check("Theta is told to note and look things up", "network_note" in persona.STYLE and "network_look" in persona.STYLE)

if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all network tests passed")
