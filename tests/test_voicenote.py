"""Voice notes (server/voicenote.py, web/features/voicenote.js): the tool makes a WAV in the call voice, returns the
[voice:<id>] marker, keeps the waveform and words; the signed-in routes serve both; limits hold. The voice model is
faked; nothing leaves the machine."""
import io, json, math, os, struct, sys, tempfile
sys.dont_write_bytecode = True
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(), GEMINI_API_KEY="g-test")
from server import app, db, ext, livevoice, tools, voicenote  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
SAID = []
# 2 s of a tone that swells: quiet, then loud
PCM = b"".join(struct.pack("<h", int(12000 * (i / 48000) * math.sin(i / 8))) for i in range(48000))


def fake_speak(text, voice):
    SAID.append((text, voice))
    return PCM


voicenote._speak = fake_speak
livevoice.set_voice("Kore")
ok, out = tools.execute("voice_note", {"text": "Morning! Your 3:00 moved to 4:30."}, {"bot": "theta"})
import re  # noqa: E402
m = re.search(r"\[voice:([0-9a-f]{32})\]", out)
check("voice_note: the marker for the reply", ok and m, out)
check("in the voice picked for calls", SAID and SAID[-1] == ("Morning! Your 3:00 moved to 4:30.", "Kore"), SAID)
vid = m.group(1) if m else ""


def get(path, key="k"):
    env = {"REQUEST_METHOD": "GET", "PATH_INFO": path, "QUERY_STRING": "", "CONTENT_LENGTH": "0", "wsgi.input": io.BytesIO(b""),
           "wsgi.url_scheme": "http", "REMOTE_ADDR": "1.2.3.4"}
    if key:
        env["HTTP_X_PROTOS_KEY"] = key
    got = {}
    body = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]), h=dict(h))))
    return got["s"], got["h"], body


st, h, body = get(f"/api/voice/{vid}")
meta = json.loads(body or b"{}")
check("GET /api/voice/<id>: its length, waveform and words", st == 200 and meta.get("secs") == 2.0 and len(meta.get("peaks") or []) == 48
      and meta.get("text", "").startswith("Morning"), meta)
check("the waveform follows the loudness (quiet start, loud end)", meta["peaks"][2] < meta["peaks"][-2] and max(meta["peaks"]) == 1.0, meta.get("peaks"))
st, h, body = get(f"/api/voice/{vid}.wav")
check("GET /api/voice/<id>.wav: the audio", st == 200 and h["Content-Type"] == "audio/wav" and body[:4] == b"RIFF", (st, h))
check("signed out: refused", get(f"/api/voice/{vid}.wav", key=None)[0] == 401)
check("path safety", get("/api/voice/../../etc/passwd")[0] == 404 and get("/api/voice/abc.wav")[0] == 404)
ok, out = tools.execute("voice_note", {"text": "x" * 800}, {})
check("too long: refused, answer in text", not ok and "700" in out, out)
db.set_setting("voice_daily_cap", 1)
ok, out = tools.execute("voice_note", {"text": "again"}, {})
check("the daily cap holds", not ok and "limit" in out, out)
db.set_setting("voice_daily_cap", None)
os.environ.pop("GEMINI_API_KEY")
ok, out = tools.execute("voice_note", {"text": "hi"}, {})
check("no key: says so", not ok and "GEMINI_API_KEY" in out, out)
check("asked for a voice note: the tool is offered", tools.relevant("send me a voice note about it") and tools.relevant("read it to me"))

js = open(os.path.join(ROOT, "web", "features", "voicenote.js"), encoding="utf-8").read()
check("voicenote.js: swaps the marker for a voice bubble, plays from a blob, the transcript and Save, no innerHTML",
      "[voice:" in js and "URL.createObjectURL" in js and "Show transcript" in js and "navigator.share" in js
      and ".innerHTML" not in js and ".insertAdjacentHTML" not in js)
feats = open(os.path.join(ROOT, "web", "features.js"), encoding="utf-8").read()
check("and it's loaded", '"voicenote"' in feats)
if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all voice note tests passed")
