"""Names the app knows (server/vocab.py), for highlighting and suggestions in the message box: agents with their
addresses, contacts by name only (no numbers or emails), chips, routines, workers and the apps."""
import io, json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
from server import agents, app, contacts, db, ext, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
agents.create({"name": "Job hunter"})
contacts.upsert({"name": "Sam Rivera", "phone": "+14355550101", "email": "sam@example.com"})
env = {"REQUEST_METHOD": "GET", "PATH_INFO": "/api/vocab", "QUERY_STRING": "", "CONTENT_LENGTH": "0", "wsgi.input": io.BytesIO(b""), "HTTP_X_PROTOS_KEY": "k"}
got = {}
j = json.loads(b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0])))))
items = j["items"]
k = lambda kind: [i for i in items if i["kind"] == kind]  # noqa: E731
check("GET /api/vocab answers", got["s"] == 200 and items)
check("agents come with their address to insert", any(i["text"] == "Job hunter" and i["insert"] == "job-hunter@home" for i in k("agent"))
      and any(i["insert"] == "theta@home" for i in k("agent")))
check("contacts by name", any(i["text"] == "Sam Rivera" for i in k("contact")))
check("and nothing private about them", "4355550101" not in json.dumps(j) and "sam@example.com" not in json.dumps(j))
check("the apps are there too", {"Calendar", "Gmail", "Workers"} <= {i["text"] for i in k("app")})
print("all vocab tests passed")
