"""Read, react, act or reply (server/quiet.py): a bare "ok" with nothing offered gets Read and no model call; a
thank-you gets a heart and no words; "sounds good" after Theta offered something runs a tool turn told to do it,
and a reply of exactly [read] is stored silent and never streamed. The model is faked."""
import http.client, json, os, sys, tempfile, threading
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
os.environ.pop("PROTOS_KEY", None)
from server import app as appmod, db, ext, models, persona, quiet, router, tools


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
ext.reset(); tools._ext_reset(); tools._ext()
router.CLASSIFIER = None
CALLS, STREAMS, SCRIPT = [], [], []


def fake_call(provider, model, messages, tools_=None, max_tokens=1024, on_text=None, tool_choice="auto", timeout=None):
    CALLS.append({"messages": messages, "tools": [t["name"] for t in (tools_ or [])]})
    step = SCRIPT.pop(0) if SCRIPT else {"text": "Done."}
    if step.get("chunks"):  # streamed in pieces, as a real model would
        step = dict(step, text="".join(step["chunks"]))
        for c in step["chunks"]:
            on_text and on_text(c)
    elif step.get("text") and on_text:
        on_text(step["text"])
    return {"text": step.get("text", ""), "tool_calls": step.get("tool_calls") or [], "reasoning": "",
            "usage": {"tokens_in": 10, "tokens_out": 2, "cache_read": 0, "cache_write": 0}}


def fake_stream(provider, model, messages, max_tokens=1024, usage=None):
    STREAMS.append(messages)
    step = SCRIPT.pop(0) if SCRIPT else {}
    return iter(step.get("chunks") or [step.get("text") or "Hey."])


models.call, models.stream = fake_call, fake_stream


def sse(port, text):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    c.request("POST", "/api/chat", body=json.dumps({"bot": "theta", "text": text}).encode(), headers={"Content-Type": "application/json"})
    r = c.getresponse()
    events, ev, data = [], None, []
    for line in r.read().decode().split("\n"):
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


def deltas(evs):
    return "".join(d.get("text", "") for e, d in evs if e == "delta")


def done(evs):
    return [d for e, d in evs if e == "done"][-1]


# ---------------------------------------------------------------- telling them apart
check("acknowledgements are recognised", all(quiet.kind(t) == "ack" for t in ["ok", "Sounds good!", "got it", "👍", "cool.", "yep", "will do", "ok thanks"]))
check("thank-yous too", all(quiet.kind(t) == "thanks" for t in ["thanks!", "Thank you so much", "ty", "appreciate it", "❤️"]))
check("but not questions or requests", all(quiet.kind(t) is None for t in ["ok but what about tuesday?", "sounds good, also book the table",
                                                                             "can you check my email", "ok?", "no"]))

httpd = appmod.make("127.0.0.1", 0)
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

# ---------------------------------------------------------------- "ok" with nothing offered: Read, no words, no model
db.add_message("theta", "assistant", "Your package lands tomorrow before noon.", {})
CALLS.clear(); STREAMS.clear()
evs = sse(port, "ok")
d = done(evs)
check("a bare ok gets no model call", not CALLS and not STREAMS)
check("and a silent reply: read, no words", d["meta"].get("silent") and d["meta"].get("read") and d["text"] == "" and not deltas(evs), d)

# ---------------------------------------------------------------- thanks: a heart, no words
evs = sse(port, "thanks!")
d = done(evs)
u = [x for e, x in evs if e == "user"][-1]
check("a thank-you gets a heart on their message and no words", d["meta"].get("silent") and d["meta"].get("reacted") == "❤️"
      and (u.get("meta") or {}).get("reactions", {}).get("theta") == "❤️" and not deltas(evs), (d, u))

# ---------------------------------------------------------------- "sounds good" to an offer: do it, then just Read
db.add_message("theta", "assistant", "Want me to remind you at 1:30 to leave?", {})
CALLS.clear()
SCRIPT[:] = [{"tool_calls": [{"id": "r1", "name": "remind_me", "args": {"text": "leave for Sam", "in_minutes": 30}}]}, {"text": "[read]"}]
evs = sse(port, "sounds good")
d = done(evs)
check("'sounds good' to an offer runs a tool turn told to do it", CALLS and any("They agreed to what you offered" in str(m.get("content")) for m in CALLS[0]["messages"] if m.get("role") == "user"))
check("the tool ran", "remind_me" in (d["meta"].get("tools") or []), d["meta"])
check("and the reply was exactly [read]: stored silent, never streamed", d["meta"].get("silent") and d["text"] == "" and "[read" not in deltas(evs), (d, deltas(evs)))

# ---------------------------------------------------------------- a thank-you after a question is a normal turn
db.add_message("theta", "assistant", "Should I book it?", {})
STREAMS.clear(); CALLS.clear()
SCRIPT[:] = [{"text": "Anytime."}]
evs = sse(port, "thanks")
check("a thank-you after a question isn't silenced", not done(evs)["meta"].get("silent"), done(evs))

# ---------------------------------------------------------------- the model may answer [read] on its own
db.add_message("theta", "assistant", "Good luck today.", {})
STREAMS.clear()
SCRIPT[:] = [{"chunks": ["[re", "ad]"]}]
evs = sse(port, "haha that's so true lol")
d = done(evs)
check("a plain reply of [read] is silent too, and the token never streams", d["meta"].get("silent") and d["text"] == "" and deltas(evs) == "", (d, deltas(evs)))
SCRIPT[:] = [{"chunks": ["[It", " was fun]"]}]
evs = sse(port, "what did you think of it lol")
check("a reply that only starts like the token still streams in full", deltas(evs) == "[It was fun]" and done(evs)["text"] == "[It was fun]", deltas(evs))

# ---------------------------------------------------------------- what the model sees afterwards
hist = db.messages("theta", limit=40)
msgs = persona.build(hist, "next")
check("in history a silent reply reads as [read] (turns still alternate)", any(m["role"] == "assistant" and m["content"] == "[read]" for m in msgs))
check("and the prompt says when to answer [read]", "answer with exactly [read]" in persona.STYLE)
httpd.shutdown()
print("all quiet tests passed")
