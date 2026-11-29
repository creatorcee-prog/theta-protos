"""Voice notes: Theta sends a short voice message in the chat, in the voice picked for live calls (server/livevoice.py,
Settings > Phone calls > Live call voice), made by the same Gemini model the calls use.

    voice_note (write)  {text}  -> "[voice:<id>]": put the marker on its own line in the reply; the app draws a voice
                                   bubble (web/features/voicenote.js): play, the waveform as Theta's dots, the length,
                                   and the transcript one tap away.
    GET /api/voice/<id>        {id, secs, peaks, text}   (signed-in)
    GET /api/voice/<id>.wav    the audio (signed-in)

At most DAILY_CAP a day and MAX_CHARS per note (setting "voice_daily_cap"). Needs GEMINI_API_KEY; without it the
tool says so. Stored as WAV in <data>/voice/.
"""
import asyncio
import json
import os
import re
import secrets
import struct
import threading
import time

from . import db
from .tools import ToolError

MAX_CHARS = 700
DAILY_CAP = 20
PEAKS = 48
_lock = threading.Lock()


def _dir():
    d = os.path.join(db.data_dir(), "voice")
    os.makedirs(d, exist_ok=True)
    return d


def _path(vid, ext):
    if not re.fullmatch(r"[0-9a-f]{32}", str(vid or "")):
        return None
    return os.path.join(_dir(), f"{vid}.{ext}")


async def _speak_async(text, voice):
    from .livecall import connect
    audio = b""
    async with connect("You read the user's text aloud exactly as written, in a warm, natural voice, nothing added.",
                       voice, keypad=False) as session:
        await session.send_client_content(turns={"role": "user", "parts": [{"text": f"Read this aloud exactly:\n{text}"}]},
                                          turn_complete=True)
        async for m in session.receive():
            sc = m.server_content
            if sc and sc.model_turn:
                for part in sc.model_turn.parts or []:
                    if part.inline_data and part.inline_data.data:
                        audio += part.inline_data.data
            if sc and sc.turn_complete:
                break
    return audio


def _speak(text, voice):
    """24 kHz 16-bit mono PCM of `voice` reading `text` (tests replace this)."""
    return asyncio.run(asyncio.wait_for(_speak_async(text, voice), 60))


def peaks(pcm, n=PEAKS):
    """The waveform the app draws: n loudness levels 0..1 (RMS per slice, scaled to the loudest)."""
    count = len(pcm) // 2
    if not count:
        return [0.0] * n
    samples = struct.unpack(f"<{count}h", pcm[:count * 2])
    size = max(1, count // n)
    out = []
    for i in range(n):
        chunk = samples[i * size:(i + 1) * size] or (0,)
        out.append((sum(s * s for s in chunk) / len(chunk)) ** .5)
    top = max(out) or 1.0
    return [round(v / top, 3) for v in out]


def _today():
    from . import tools
    return tools.local_time(time.time()).strftime("%Y-%m-%d")


def _take():
    cap = db.get_setting("voice_daily_cap")
    cap = DAILY_CAP if not isinstance(cap, int) else cap
    with _lock:
        v = db.get_setting("voice_made") or {}
        n = int(v.get(_today(), 0))
        if n >= cap:
            return False
        db.set_setting("voice_made", {_today(): n + 1})
        return True


def _t_voice_note(args, ctx):
    text = re.sub(r"\s+", " ", str(args.get("text") or "")).strip()
    if not text:
        raise ToolError("text is empty: pass what you'll say")
    if len(text) > MAX_CHARS:
        raise ToolError(f"keep a voice note under {MAX_CHARS} characters; say the gist and put details in the text")
    if not os.environ.get("GEMINI_API_KEY"):
        raise ToolError("voice notes need GEMINI_API_KEY on the server; answer in text")
    if not _take():
        raise ToolError("that's today's limit of voice notes; answer in text (it resets tomorrow)")
    from . import livevoice
    try:
        pcm = _speak(text, livevoice.voice())
    except Exception as e:  # noqa: BLE001
        raise ToolError(f"the voice service didn't answer ({type(e).__name__}); answer in text") from None
    if not pcm:
        raise ToolError("the voice service sent no audio; answer in text")
    vid = secrets.token_hex(16)
    with open(_path(vid, "wav"), "wb") as f:
        f.write(livevoice.wav(pcm))
    meta = {"id": vid, "secs": round(len(pcm) / 2 / 24000, 1), "peaks": peaks(pcm), "text": text, "t": time.time()}
    with open(_path(vid, "json"), "w") as f:
        json.dump(meta, f)
    return (f"[voice:{vid}]\nVoice note ready ({meta['secs']} s). Put the marker [voice:{vid}] on its own line in your "
            "reply and the user hears it; keep the written reply short, it shouldn't repeat what you said.")


def route(req, start):
    """GET /api/voice/<id> (its waveform and words) and /api/voice/<id>.wav (the audio). Signed-in only."""
    from . import app
    if req.method not in ("GET", "HEAD"):
        raise app.HTTPError(405, "method not allowed")
    name = req.path[len("/api/voice/"):]
    m = re.fullmatch(r"([0-9a-f]{32})(\.wav)?", name)
    if not m:
        raise app.HTTPError(404, "not found")
    path = _path(m.group(1), "wav" if m.group(2) else "json")
    if not path or not os.path.isfile(path):
        raise app.HTTPError(404, "not found")
    if not m.group(2):
        with open(path) as f:
            return app.respond_json(start, json.load(f))
    with open(path, "rb") as f:
        body = f.read()
    extra = [("Content-Length", str(len(body))), ("Cache-Control", "private, max-age=31536000, immutable")]
    if req.query.get("dl") == "1":
        extra.append(("Content-Disposition", f'attachment; filename="theta-voice-{m.group(1)[:8]}.wav"'))
    start("200 OK", app._headers("audio/wav", extra))
    return [body] if req.method == "GET" else [b""]


TOOLS = [
    {"name": "voice_note", "risk": "write", "run": _t_voice_note, "timeout": 75,
     "description": ("Send a short voice message in your own voice (the one they picked for calls). Use it when they ask, "
                     "and on your own when hearing it beats reading it (they're driving or used the mic, a warm short moment, a "
                     "heads-up to catch from a pocket); not for lists, links or numbers to copy. Returns a marker [voice:<id>]; "
                     "put it on its own line in your reply. Keep it under 700 characters, spoken style. "
                     "Example: {\"text\": \"Morning! Quick one: your 3:00 moved to 4:30, and it's snowing, so leave a bit early.\"}"),
     "params": {"type": "object", "properties": {"text": {"type": "string", "description": "What to say, as you'd say it."}},
                "required": ["text"]}},
]
RELEVANT = r"\b(voice (note|message|memo)|say it out loud|read (it|that) (to me|out loud|aloud)|let me hear)\b"
ROUTES = {"/api/voice/": route}
