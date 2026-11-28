"""The suggested next message (server/suggest.py): the reply's first choice chip when it has them, else one small
model call in the user's voice, NONE meaning no suggestion; worked out once and kept; never for an old reply or a
silent read. The model is faked."""
import io, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
from server import app, db, ext, models, router, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


def call(path):
    p, _, qs = path.partition("?")
    env = {"REQUEST_METHOD": "GET", "PATH_INFO": p, "QUERY_STRING": qs, "CONTENT_LENGTH": "0", "wsgi.input": io.BytesIO(b""), "HTTP_X_PROTOS_KEY": "k"}
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


db.init(); ext.reset(); tools._ext_reset(); tools._ext(); router.CLASSIFIER = None
CALLS, ANSWER = [], {"text": "what about tomorrow?"}
models.call = lambda p, m, msgs, *a, **k: (CALLS.append(msgs), {"text": ANSWER["text"], "tool_calls": [], "usage": {}})[1]

db.add_message("theta", "user", "is it going to snow tonight?")
r = db.add_message("theta", "assistant", "Yes, 2-4 inches after 8.", {})
s, j = call(f"/api/suggest?id={r['id']}")
check("a suggestion comes from one small model call", s == 200 and j["text"] == "what about tomorrow?" and len(CALLS) == 1, j)
check("the model is shown the chat and asked for the user's next message", "User: is it going to snow tonight?" in CALLS[0][-1]["content"]
      and "Theta: Yes, 2-4 inches" in CALLS[0][-1]["content"])
s, j = call(f"/api/suggest?id={r['id']}")
check("it's worked out once and kept", j["text"] == "what about tomorrow?" and len(CALLS) == 1)
r2 = db.add_message("theta", "assistant", "Want me to remind you?", {"actions": [{"label": "Yes, at 7", "value": "Remind me at 7"}, {"label": "No"}]})
s, j = call(f"/api/suggest?id={r2['id']}")
check("a reply with choices suggests the first, with no model call", j["text"] == "Yes, at 7" and len(CALLS) == 1, j)
s, j = call(f"/api/suggest?id={r['id']}")
check("an older reply gets none once the chat has moved on (it was kept from before)", j["text"] in ("what about tomorrow?", ""))
r3 = db.add_message("theta", "assistant", "Bye!", {})
ANSWER["text"] = "NONE"
s, j = call(f"/api/suggest?id={r3['id']}")
check("NONE means no suggestion", j["text"] == "", j)
r4 = db.add_message("theta", "assistant", "", {"silent": True})
s, j = call(f"/api/suggest?id={r4['id']}")
check("a silent read gets none", j["text"] == "")
ANSWER["text"] = "x" * 200
r5 = db.add_message("theta", "assistant", "Done.", {})
s, j = call(f"/api/suggest?id={r5['id']}")
check("a rambling suggestion is dropped", j["text"] == "")
print("all suggest tests passed")
