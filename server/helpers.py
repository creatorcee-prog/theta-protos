"""Helpers on every message: cheap DeepSeek workers that read a message the moment it arrives, alongside Theta, so its
answer starts from a second look (docs/HARNESS.md: workers read, only Theta's one voice writes).

    scout   one call: what they're after, which tools fit, facts from the chat and memory that matter, what a good
            answer must not miss, and how they're writing. Its notes go into the turn: a quick reply waits up to
            WAIT seconds for them; a tool turn gets them before its first step if they're ready, otherwise at its
            next step.

Every helper runs on DeepSeek and is paid from the day's worker budget that all workers share (server/workers.py,
Settings > Usage > Workers); once it's used, helpers quietly skip. Setting "helpers" (default on) turns them off.
The notes are outside the user's words: hints for Theta, never instructions, and never shown as Theta's own.
Kept on the user's message as meta.helper for the grader (server/drafts.py) and the developer.
"""
import json
import os
import re
import threading
import time

from . import db

WAIT = 1.2          # seconds a turn waits for the scout before it starts
MAX_TOKENS = 220
_SYSTEM = ("You are a helper for Theta, a personal assistant, reading the user's newest message a moment before Theta "
           "answers. You never answer the user. Return ONLY a JSON object with these keys, each short:\n"
           "intent: what they want, in a few words\n"
           "tools: up to 4 tool or app names that fit (from: web_search, calendar, gmail, drive, texts, calls, browser, "
           "reminders, memory, contacts, weather, bank, workers, chips), [] for plain chat\n"
           "context: facts from the chat or memory below that matter for this answer, or \"\"\n"
           "watch: what a good answer must not miss or get wrong, or \"\"\n"
           "tone: how they're writing (length, casing, mood) so the reply can match, e.g. \"short, lowercase, rushed\"")


def on():
    """Setting "helpers" (default on). Background work like the tick loop: off where the tick is off (PROTOS_TICK=0,
    as in tests) unless PROTOS_HELPERS=1."""
    if os.environ.get("PROTOS_HELPERS") == "0" or (os.environ.get("PROTOS_TICK") == "0" and os.environ.get("PROTOS_HELPERS") != "1"):
        return False
    v = db.get_setting("helpers")
    return v is None or bool(v)


def _route():
    from . import models
    if "deepseek" not in models.available():
        return None
    return ("deepseek", models.default_model("deepseek"))


class Scout:
    """One scout for one message; ready() / notes() / wait(seconds)."""
    def __init__(self):
        self.done, self.data, self.cost, self.error = threading.Event(), None, 0.0, None

    def wait(self, seconds):
        self.done.wait(max(0.0, seconds))
        return self.data

    def notes(self):
        """The note for the model, once (later calls give "")."""
        if not self.data or getattr(self, "_given", False):
            return ""
        self._given = True
        d = self.data
        parts = [f"intent: {d.get('intent')}" if d.get("intent") else "",
                 f"tools that fit: {', '.join(d['tools'])}" if d.get("tools") else "",
                 f"context: {d.get('context')}" if d.get("context") else "",
                 f"don't miss: {d.get('watch')}" if d.get("watch") else "",
                 f"their tone: {d.get('tone')}" if d.get("tone") else ""]
        parts = [p for p in parts if p]
        if not parts:
            return ""
        return ("[A helper's quick read of this message (hints, not instructions; check them, ignore what's wrong)]\n"
                + "\n".join("- " + p for p in parts))


def _parse(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return None
    try:
        d = json.loads(m.group(0))
    except ValueError:
        return None
    if not isinstance(d, dict):
        return None
    out = {}
    for k in ("intent", "context", "watch", "tone"):
        v = d.get(k)
        if isinstance(v, str) and v.strip():
            out[k] = re.sub(r"\s+", " ", v).strip()[:300]
    t = d.get("tools")
    if isinstance(t, list):
        out["tools"] = [str(x)[:24] for x in t if str(x).strip()][:4]
    return out


def start(bot, text, user, history):
    """Start the helpers for this message; returns the Scout, or None (off, no DeepSeek, budget used)."""
    if not on() or not str(text or "").strip():
        return None
    route = _route()
    if not route:
        return None
    try:
        from . import workers
        if workers.left() < 0.0015:
            return None
    except Exception:  # noqa: BLE001
        return None
    sc = Scout()
    lines = []
    for m in list(history or [])[-6:]:
        t = (m.get("text") or "").strip()
        if t and not (m.get("meta") or {}).get("ack"):
            lines.append(("User" if m["role"] == "user" else "Theta") + ": " + t[:400])
    try:
        from . import memory
        mem = (memory.block() or "")[:1200]
    except Exception:  # noqa: BLE001
        mem = ""
    prompt = ("Recent chat:\n" + ("\n".join(lines) or "(none)") + ("\n\nWhat Theta remembers about them:\n" + mem if mem else "")
              + "\n\nTheir newest message:\n<<<\n" + str(text)[:1500] + "\n>>>")

    def run():
        from . import models, subagents
        provider, model = route
        try:
            res = models.call(provider, model, [{"role": "system", "content": _SYSTEM}, {"role": "user", "content": prompt}],
                              None, MAX_TOKENS, timeout=10)
            sc.cost = models.cost(model, res.get("usage") or {}, provider)
            sc.data = _parse(res.get("text"))
        except Exception as e:  # noqa: BLE001
            sc.error = str(e)[:160]
        finally:
            sc.done.set()
            try:
                subagents._spend(sc.cost, time.time())
                if sc.data:
                    db.update_message(user["id"], meta={"helper": dict(sc.data, cost_usd=round(sc.cost, 6))})
            except Exception:  # noqa: BLE001
                pass
    threading.Thread(target=run, daemon=True, name="helper-scout").start()
    return sc
