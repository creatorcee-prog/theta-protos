"""The nightly memory tidy (owner, Dec 3; from theta-app's memory upkeep), run by Theta's sleep (server/focus.py) before
it dreams. Three steps on the memory block (server/memory.py), each small and each reported in the morning message:

    review   from the chat since the last review, save up to REVIEW_MAX new facts the user said or clearly showed
             (never guesses, never secrets)
    merge    up to MERGE_MAX groups of lines that say the same thing, as one shorter line that keeps every fact
    fade     up to FADE_MAX lines that are plainly out of date (a trip that's over, a deadline that passed, a job they
             left), moved to the archive (setting "memory_archive", newest last, with the day and why), never deleted.
             theta-app faded lines nobody had used in weeks; protos doesn't count uses, so it asks instead, strictly.

Lines starting with "!" are pinned: never merged or faded. Every change goes through memory.edit, so the block's caps
and rules hold. The quick-tier model reads; with none configured the tidy is skipped.
"""
import json
import re
import time

from . import db, memory

REVIEW_MAX, MERGE_MAX, FADE_MAX, REVIEW_MIN = 3, 2, 3, 3
ARCHIVE_MAX = 300
SECRET = re.compile(r"\b(password|passcode|pin|ssn|social security|card number|cvv|api key|token)\b", re.I)


def _model(prompt, max_tokens=600):
    fn = memory.summarizer(max_tokens)
    if not fn:
        raise RuntimeError("no model is set up")
    return fn(prompt)


def _json(text):
    m = re.search(r"(\{.*\}|\[.*\])", text or "", re.S)
    try:
        return json.loads(m.group(1)) if m else None
    except ValueError:
        return None


def lines():
    return [ln[2:].strip() if ln.startswith("- ") else ln.strip() for ln in memory.block().split("\n") if ln.strip()]


def review(now=None):
    """New facts from the chat since the last review. Returns the lines saved."""
    last = int(db.get_setting("memtidy_last_id") or 0)
    msgs = [m for m in db.messages("theta", limit=120) if m["id"] > last and m.get("text")]
    if sum(1 for m in msgs if m["role"] == "user") < REVIEW_MIN:
        return []
    db.set_setting("memtidy_last_id", msgs[-1]["id"])
    transcript = "\n".join(f"{m['role']}: {str(m['text'])[:400]}" for m in msgs[-40:])
    got = _json(_model(
        "Read this chat between the user and Theta, their assistant. Up to " + str(REVIEW_MAX) + " short facts worth keeping "
        "long-term about the user, their preferences, or corrections they made to how Theta works, that aren't already in "
        "their memory below. Only what they said or clearly showed; never guesses, never secrets. Reply with JSON only: "
        '["fact", ...] or [].\n\nTheir memory:\n' + (memory.block() or "(empty)") + "\n\nThe chat:\n" + transcript))
    saved = []
    for f in (got if isinstance(got, list) else [])[:REVIEW_MAX]:
        f = " ".join(str(f).split())[:200]
        if f and not SECRET.search(f) and memory.edit("add", f).get("ok"):
            saved.append(f)
    return saved


def merge():
    """Lines that repeat each other, as one. Returns [(merged, [old lines])]."""
    cur = [ln for ln in lines() if not ln.startswith("!")]
    if len(cur) < 6:
        return []
    got = _json(_model(
        "These are memory lines about a user. Find at most " + str(MERGE_MAX) + " groups of lines that overlap or repeat "
        "each other and could be one shorter line without losing a fact. Reply with JSON only: "
        '[{"lines": [numbers], "merged": "the one line"}], or [] if none.\n\n' + "\n".join(f"{i}. {ln}" for i, ln in enumerate(cur))))
    done = []
    for g in (got if isinstance(got, list) else [])[:MERGE_MAX]:
        try:
            idx = sorted({int(i) for i in g["lines"]})
            merged = " ".join(str(g["merged"]).split())[:memory.LINE_CAP]
        except (KeyError, TypeError, ValueError):
            continue
        if len(idx) < 2 or any(i < 0 or i >= len(cur) for i in idx) or not merged or SECRET.search(merged):
            continue
        old = [cur[i] for i in idx]
        if not all(ln in lines() for ln in old):
            continue   # an earlier merge took one of them
        for ln in old[1:]:
            memory.edit("remove", None, ln)
        if memory.edit("replace", merged, old[0]).get("ok"):
            done.append((merged, old))
    return done


def fade(now=None, keep=()):
    """Lines plainly out of date, to the archive. Returns [(line, why)]. Lines in keep (saved this night) stay."""
    now = now or time.time()
    cur = [ln for ln in lines() if not ln.startswith("!") and ln not in keep]
    if not cur:
        return []
    from . import persona
    today = persona.local_now(now).strftime("%A %B %d, %Y")
    got = _json(_model(
        f"Today is {today}. These are memory lines about a user. Which are plainly out of date now: a trip or event that's "
        "over, a deadline that passed, a temporary state that has clearly ended? Be strict: a lasting fact, preference, person "
        f"or plan with no end in sight stays. At most {FADE_MAX}. Reply with JSON only: "
        '[{"line": number, "why": "short reason"}], or [] if none.\n\n' + "\n".join(f"{i}. {ln}" for i, ln in enumerate(cur)), 400))
    gone, arch = [], db.get_setting("memory_archive") or []
    for g in (got if isinstance(got, list) else [])[:FADE_MAX]:
        try:
            ln, why = cur[int(g["line"])], " ".join(str(g.get("why") or "").split())[:120]
        except (KeyError, TypeError, ValueError, IndexError):
            continue
        if ln in lines() and memory.edit("remove", None, ln).get("ok"):
            arch.append({"line": ln, "why": why, "day": time.strftime("%Y-%m-%d", time.localtime(now))})
            gone.append((ln, why))
    if gone:
        db.set_setting("memory_archive", arch[-ARCHIVE_MAX:])
    return gone


def tidy(now=None):
    """Review, merge, fade. Returns {"saved", "merged", "faded"} (a step that fails is left out)."""
    out = {"saved": [], "merged": [], "faded": []}
    for key, fn in (("saved", lambda: review(now)), ("merged", merge), ("faded", lambda: fade(now, out["saved"]))):
        try:
            out[key] = fn()
        except Exception:  # noqa: BLE001  one step failing never stops the night
            pass
    return out


def report(t):
    """The lines for the morning message, or []."""
    out = []
    if t["saved"]:
        out.append("Remembered from yesterday: " + "; ".join(t["saved"]) + ".")
    for merged, old in t["merged"]:
        out.append(f"Merged {len(old)} memories into one: {merged}")
    for ln, why in t["faded"]:
        out.append(f"Archived (out of date{': ' + why if why else ''}): {ln}")
    if t["faded"]:
        out.append("Archived memories aren't deleted; ask me to bring one back.")
    return out


def restore(text):
    """Put an archived line back. Returns the line, or None."""
    arch = db.get_setting("memory_archive") or []
    t = text.lower().strip()
    hit = next((a for a in reversed(arch) if t and t in a["line"].lower()), None)
    if not hit or not memory.edit("add", hit["line"]).get("ok"):
        return None
    db.set_setting("memory_archive", [a for a in arch if a is not hit])
    return hit["line"]


def _t_archive(args, ctx):
    if str(args.get("action") or "list") == "restore":
        got = restore(str(args.get("text") or ""))
        return f"Back in memory: {got}" if got else "Nothing in the archive matches that."
    arch = db.get_setting("memory_archive") or []
    if not arch:
        return "The memory archive is empty."
    return "Archived memories (newest last):\n" + "\n".join(f"- {a['line']} (archived {a['day']}{': ' + a['why'] if a.get('why') else ''})" for a in arch[-25:])


TOOLS = [{"name": "memory_archive", "risk": "write", "run": _t_archive,
          "description": ("Memories Theta archived at night as out of date. action list shows them; action restore with text "
                          "(words from the line) puts one back in memory. Use it when the user asks what you forgot or to "
                          "bring something back."),
          "params": {"type": "object", "properties": {"action": {"type": "string", "enum": ["list", "restore"]}, "text": {"type": "string"}}, "required": []}}]
