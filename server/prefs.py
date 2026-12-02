"""Which model writes the final reply: a preference test (owner, Dec 2).

In two drafts (server/drafts.py) a writer rewrites Theta's draft before the grader picks. The writer is one of
WRITERS: DeepSeek, and Claude Haiku 5.5 (more models later). Each has a count of wins and losses from the user's own
picks (setting "writer_prefs"), and each rewrite samples the writer from those counts (Thompson sampling: a draw
from Beta(wins + 1, losses + 1) for each, the highest draw writes). So the model the user prefers writes more often,
and the other still gets an occasional turn, which keeps learning.

Every so often (ASK_CHANCE of replies, at most once every ASK_GAP_S, setting "pref_test", on unless turned off) the
turn is a preference test instead: every available writer rewrites the same draft, the reply shows the versions
unlabeled and in random order with "Which answer do you like more?", and the one the user taps becomes the reply
(POST /api/prefs/pick) and wins a point; the others lose one. Which option is which model stays on the server
(setting "pref_pending") until the pick, so the choice is blind.

A writer whose provider has no key is left out (Haiku needs ANTHROPIC_API_KEY on the server). With only one writer
there is nothing to compare: no test, and that writer writes every time.
"""
import random
import time

from . import db

ASK_CHANCE = 0.125      # about one reply in eight
ASK_GAP_S = 6 * 3600    # and not more than once every six hours
ARM_S = 180             # an armed test is for this turn: it lapses if the turn never reaches the writer
WRITERS = (("deepseek", None), ("anthropic", "claude-haiku-5-5"))  # None: the provider's default model


def _key(provider, model):
    return f"{provider}:{model}"


def available():
    """The writers this server can call: [(key, provider, model)]."""
    from . import models
    have = models.available()
    out = []
    for provider, model in WRITERS:
        if provider in have:
            m = model or models.default_model(provider)
            out.append((_key(provider, m), provider, m))
    return out


def counts():
    v = db.get_setting("writer_prefs")
    return v if isinstance(v, dict) else {}


def pick_writer(rng=random):
    """(provider, model) for this rewrite, sampled from the user's picks; None when no writer is available."""
    ws = available()
    if not ws:
        return None
    c = counts()
    best, top = None, -1.0
    for key, provider, model in ws:
        w = c.get(key) or {}
        draw = rng.betavariate(int(w.get("wins", 0)) + 1, int(w.get("losses", 0)) + 1)
        if draw > top:
            best, top = (provider, model), draw
    return best


def on():
    """The test runs unless turned off in settings. It also stays off where the background ticker is off
    (PROTOS_TICK=0, the test suites), so a random test turn never lands in the middle of another test."""
    import os
    return db.get_setting("pref_test") is not False and os.environ.get("PROTOS_TICK", "1") != "0"


def armed(now=None, rng=random):
    """Whether this turn is a preference test. Rolls once per turn (the decision is kept ARM_S), so the two places
    that ask (whether to stream, then the rewrite) agree."""
    now = time.time() if now is None else now
    arm = db.get_setting("pref_arm") or {}
    if isinstance(arm, dict) and now - float(arm.get("t", 0)) < ARM_S:
        return bool(arm.get("on"))
    if not on() or len(available()) < 2 or now - float(db.get_setting("pref_last_ask") or 0) < ASK_GAP_S:
        return False  # can't be a test: nothing to remember
    hit = rng.random() < ASK_CHANCE
    db.set_setting("pref_arm", {"t": now, "on": hit})
    return hit


def take(now=None):
    """Use up this turn's decision: True if it's a preference test."""
    now = time.time() if now is None else now
    arm = db.get_setting("pref_arm") or {}
    db.set_setting("pref_arm", {})
    return isinstance(arm, dict) and bool(arm.get("on")) and now - float(arm.get("t", 0)) < ARM_S


def offer(versions, now=None):
    """versions: [(key, text)] from different writers. Returns the meta for the reply: {"id", "options": [{"k", "text"}]},
    in random order, with the model of each option kept on the server."""
    now = time.time() if now is None else now
    vs = [(k, t) for k, t in versions if (t or "").strip()]
    random.shuffle(vs)
    cid = f"c{int(now * 1000)}"
    pend = {k: v for k, v in (db.get_setting("pref_pending") or {}).items() if now - float(v.get("t", 0)) < 14 * 86400}
    pend[cid] = {"t": now, "keys": {str(i + 1): k for i, (k, _) in enumerate(vs)}}
    db.set_setting("pref_pending", dict(list(pend.items())[-50:]))
    db.set_setting("pref_last_ask", now)
    return {"id": cid, "options": [{"k": str(i + 1), "text": t} for i, (_, t) in enumerate(vs)]}


def record(cid, k):
    """The user picked option k of test cid: that writer wins a point, the others lose one. Returns the winner's key."""
    pend = db.get_setting("pref_pending") or {}
    p = pend.get(cid)
    if not p or k not in p.get("keys", {}):
        return None
    win = p["keys"][k]
    c = counts()
    for opt, key in p["keys"].items():
        w = dict(c.get(key) or {"wins": 0, "losses": 0})
        w["wins" if opt == k else "losses"] = int(w.get("wins" if opt == k else "losses", 0)) + 1
        c[key] = w
    db.set_setting("writer_prefs", c)
    pend.pop(cid, None)
    db.set_setting("pref_pending", pend)
    return win


def _route_pick(req, start_resp):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    body = req.json() or {}
    mid, cid, k = body.get("msg_id"), str(body.get("id") or ""), str(body.get("k") or "")
    m = db.get_message(mid) if mid is not None else None
    cmp_ = ((m or {}).get("meta") or {}).get("compare") or {}
    if not m or cmp_.get("id") != cid or cmp_.get("picked"):
        raise HTTPError(404, "no such question")
    opt = next((o for o in cmp_.get("options") or [] if o.get("k") == k), None)
    if not opt or not record(cid, k):
        raise HTTPError(400, "pick one of the answers")
    m = db.update_message(m["id"], text=opt["text"], meta={"compare": dict(cmp_, picked=k)})
    return respond_json(start_resp, {"ok": True, "message": m})


def _route_get(req, start_resp):
    from .app import respond_json
    c = counts()
    return respond_json(start_resp, {"on": on(), "writers": [{"key": k, "wins": int((c.get(k) or {}).get("wins", 0)),
                                                              "losses": int((c.get(k) or {}).get("losses", 0))} for k, _, _ in available()]})


ROUTES = {"/api/prefs/pick": _route_pick, "/api/prefs": _route_get}
