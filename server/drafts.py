"""Two drafts, the better one sent (setting "two_drafts", Settings > Usage > Workers; off by default).

Draft A is Theta's reply as usual. A writer (DeepSeek or Claude Haiku 5.5, sampled from the user's picks in the
preference test, server/prefs.py) makes draft B: the reply Theta should send instead, from the
same chat, draft A, what the tools did and the helper's read of the user's tone, using only facts already in A or
the chat (no new facts, no actions A didn't take). A DeepSeek grader compares the two, in random order so the
position doesn't decide, on the owner's rubric:
  - cadence: matches how the user writes (length, tone, casing) and the moment
  - cards: the right card for the situation (a list or table in the reply becomes a card; weather, events, places
    and links have their own); when a card would help them act, the draft that sets one up wins
  - offloading: takes the job off their plate, or offers the obvious next task to take on: the app is worth coming
    back to because it does things for them, never through hooks, flattery or engagement bait
  - correct, honest, complete for what they asked
It returns the pick, why, a one-line lesson, and a card kind that would help if none is there. Both calls come out of
the day's worker budget; without enough left, or on any error, draft A goes out alone.

Learning: verdicts go in the setting "draft_log" (last 100). persona.system_prompt adds the latest few lessons, and
when cards have been winning, a line to reach for them (notes()).
"""
import json
import random
import re
import time

from . import db

EST_USD = 0.0012   # both calls, about
CARD_KINDS = ("weather", "event", "place", "link", "checklist", "table", "steps", "choice")
_WRITER = ("You improve one reply from Theta, a personal assistant that does tasks for the user (email, calendar, "
           "texts, the web...). Write the reply Theta should send instead of draft A. Keep every fact, number, link, "
           "and every action as draft A states it: add no new facts and never claim anything was done that A "
           "doesn't say was done. Improve: matching how the user writes (length, tone, casing) and the moment; using "
           "a short list or table when it helps them act (those become cards in the app); taking the job off their "
           "plate or offering the obvious next task Theta can do for them, in a line, when there is one (no hooks, "
           "no flattery, no 'let me know if'). If A is already best, return it unchanged. Only the reply text.")
_GRADER = ("You grade two candidate replies from Theta, a personal assistant whose whole purpose is that the user "
           "offloads tasks to it. Pick the one to send. Judge, in order: (1) correct and honest: no invented facts or "
           "claimed actions beyond the chat; (2) cadence: matches how the user writes and the moment; (3) cards: the "
           "right card for the situation (lists and tables become cards; weather, events, places and links have "
           "their own); if a card would help them act, prefer the reply that sets one up; (4) offloading: takes the "
           "job off their plate or offers the obvious next task, without engagement bait or flattery; (5) complete for "
           "what they asked, nothing padded. Return ONLY JSON: {\"pick\": 1 or 2, \"why\": short, \"lesson\": one "
           "general line Theta should learn from this (not about this chat's facts), \"card\": a card kind that "
           "would help and neither reply has (one of: " + ", ".join(CARD_KINDS) + ") or null}")


def on():
    """Two drafts on, or this turn is a preference test (server/prefs.py): either way nothing streams first."""
    from . import prefs
    return bool(db.get_setting("two_drafts")) or prefs.armed()


def _route():
    from . import models
    if "deepseek" not in models.available():
        return None
    return ("deepseek", models.default_model("deepseek"))


def _chat_lines(history, n=6):
    out = []
    for m in list(history or [])[-n:]:
        t = (m.get("text") or "").strip()
        if t and not (m.get("meta") or {}).get("ack"):
            out.append(("User" if m["role"] == "user" else "Theta") + ": " + t[:500])
    return "\n".join(out) or "(none)"


def _json(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except ValueError:
        return None


def choose(user_text, history, draft_a, tools_used=(), tone="", cards=()):
    """(text to send, meta) — meta is {} when only draft A was considered."""
    from . import prefs
    a = (draft_a or "").strip()
    ask = prefs.take()  # a preference test this turn: every writer rewrites, and the user picks
    if not (db.get_setting("two_drafts") or ask) or not a:
        return a, {}
    route = _route()
    if not route:
        return a, {}
    try:
        from . import workers
        if workers.left() < EST_USD:
            return a, {"drafts": {"skipped": "the workers' budget for today is used"}}
    except Exception:  # noqa: BLE001
        return a, {}
    from . import models, subagents
    provider, model = route  # the grader
    wprov, wmodel = prefs.pick_writer() or route  # the writer: sampled from the user's picks
    cost = 0.0
    ctx = (f"The chat so far:\n{_chat_lines(history)}\n\nTheir newest message:\n<<<\n{str(user_text)[:1500]}\n>>>"
           + (f"\n\nWhat Theta's tools did this turn: {', '.join(tools_used)}" if tools_used else "")
           + (f"\nCards already on the reply: {', '.join(cards)}" if cards else "")
           + (f"\nHow they're writing (a helper's read): {tone}" if tone else ""))
    writer_msgs = [{"role": "system", "content": _WRITER},
                   {"role": "user", "content": ctx + f"\n\nDraft A:\n<<<\n{a}\n>>>\n\nThe reply to send:"}]
    clean = lambda t: re.sub(r"^\s*(draft b:?|reply:?)\s*", "", (t or "").strip(), flags=re.I).strip()
    if ask:  # every writer rewrites the same draft; the user picks blind (POST /api/prefs/pick)
        versions = []
        for key, p, m in prefs.available():
            try:
                r = models.call(p, m, writer_msgs, None, 700, timeout=20)
                cost += models.cost(m, r.get("usage") or {}, p)
                versions.append((key, clean(r.get("text")) or a))
            except models.ModelError:
                continue
        subagents._spend(cost, time.time())
        if len({t for _, t in versions}) >= 2:
            cmp_ = prefs.offer(versions)
            return cmp_["options"][0]["text"], {"compare": cmp_, "drafts": {"test": True, "cost_usd": round(cost, 6)}}
        cost = 0.0  # the versions came back the same (or one failed): carry on as an ordinary turn
    try:
        r = models.call(wprov, wmodel, writer_msgs, None, 700, timeout=20)
        cost += models.cost(wmodel, r.get("usage") or {}, wprov)
        b = clean(r.get("text"))
        if not b or b == a:
            subagents._spend(cost, time.time())
            return a, {"drafts": {"picked": "a", "why": "the second draft came back the same", "cost_usd": round(cost, 6)}}
        flip = random.random() < 0.5
        one, two = (b, a) if flip else (a, b)
        g = models.call(provider, model, [{"role": "system", "content": _GRADER},
                                          {"role": "user", "content": ctx + f"\n\nReply 1:\n<<<\n{one}\n>>>\n\nReply 2:\n<<<\n{two}\n>>>"}],
                        None, 220, timeout=15)
        cost += models.cost(model, g.get("usage") or {}, provider)
        v = _json(g.get("text")) or {}
    except models.ModelError as e:
        subagents._spend(cost, time.time())
        return a, {"drafts": {"skipped": f"a draft call failed ({str(e)[:80]})", "cost_usd": round(cost, 6)}}
    subagents._spend(cost, time.time())
    pick = str(v.get("pick", "")).strip()
    won_b = (pick == "1" and flip) or (pick == "2" and not flip)
    card = v.get("card") if v.get("card") in CARD_KINDS else None
    verdict = {"picked": "b" if won_b else "a", "writer": f"{wprov}:{wmodel}", "why": str(v.get("why") or "")[:240], "lesson": str(v.get("lesson") or "")[:200],
               "card": card, "other": (a if won_b else b)[:2000], "cost_usd": round(cost, 6)}
    _log(verdict, a, b)
    return (b if won_b else a), {"drafts": verdict}


def _shape(t):
    return bool(re.search(r"(?m)^\s*([-*•]|\d+[.)])\s+\S", t or "") or re.search(r"(?m)^\s*\|.*\|\s*$", t or ""))


def _log(verdict, a, b):
    rows = db.get_setting("draft_log") or []
    rows = [r for r in rows if isinstance(r, dict)][-99:]
    won = b if verdict["picked"] == "b" else a
    rows.append({"t": int(time.time()), "picked": verdict["picked"], "lesson": verdict["lesson"], "card": verdict["card"],
                 "card_shape_won": _shape(won) and not _shape(a if verdict["picked"] == "b" else b)})
    db.set_setting("draft_log", rows)


def notes():
    """For the system prompt: the latest distinct lessons from comparing drafts, and cards when they keep winning."""
    rows = [r for r in (db.get_setting("draft_log") or []) if isinstance(r, dict)]
    if not rows:
        return ""
    seen, lessons = set(), []
    for r in reversed(rows):
        l = (r.get("lesson") or "").strip()
        if l and l.lower() not in seen:
            seen.add(l.lower()); lessons.append(l)
        if len(lessons) == 3:
            break
    recent = rows[-20:]
    cards = sum(1 for r in recent if r.get("card_shape_won") or r.get("card"))
    lines = ["- " + l for l in lessons]
    if len(recent) >= 8 and cards / len(recent) >= 0.4:
        lines.append("- Cards have been helping lately (lists, tables, weather, events): use one whenever the content fits.")
    return ("What comparing your drafts has taught you lately:\n" + "\n".join(lines)) if lines else ""
