"""How you use the app (owner, Dec 2): which pages you open, how often you take Theta's suggestions, and how many
replies you dislike, so the next redesign starts from what you actually use instead of a guess.

Counts only: a page's id ("workers", "settings:memory"), a suggestion shown or tapped. Never what you typed, a
message, a name, a URL or anything a page shows. Kept on this server in the setting "app_use" as {day: {key: n}}
for KEEP_DAYS days, never sent to a model or anywhere else. On unless turned off (setting "track_use", Settings >
Data and storage > How you use Theta).

    POST /api/appuse            {events: [{k: "open"|"shown"|"tap", w: "<what>"}]}   counted, if it's on
    GET  /api/appuse            the last 7 days: pages opened (most first), suggestions shown and taken, replies
                                disliked (with their reasons, counted), and the days counted
    POST /api/appuse/settings   {on: true|false}; off also forgets what was counted
"""
import re
import time

from . import db

KEEP_DAYS = 60
KINDS = ("open", "shown", "tap")
_WHAT = re.compile(r"^[a-z0-9][a-z0-9:-]{0,39}$")  # ids only: nothing a person typed can get in


def on():
    return db.get_setting("track_use") is not False


def _day(t):
    return time.strftime("%Y-%m-%d", time.localtime(t))


def record(events, now=None):
    """Count these events (bad ones are skipped). Returns how many were counted."""
    if not on():
        return 0
    now = time.time() if now is None else now
    use = db.get_setting("app_use") or {}
    if not isinstance(use, dict):
        use = {}
    day = use.setdefault(_day(now), {})
    n = 0
    for e in (events or [])[:200]:
        k, w = str((e or {}).get("k") or ""), str((e or {}).get("w") or "").lower()
        if k not in KINDS or not _WHAT.match(w):
            continue
        key = f"{k}:{w}"
        day[key] = int(day.get(key, 0)) + 1
        n += 1
    cut = _day(time.time() - KEEP_DAYS * 86400)  # from today, not from the event's own date
    use = {d: v for d, v in use.items() if d >= cut}
    db.set_setting("app_use", use)
    return n


def week(now=None):
    """The last 7 days, summed."""
    now = time.time() if now is None else now
    days = {_day(now - i * 86400) for i in range(7)}
    use = db.get_setting("app_use") or {}
    tot = {}
    for d, v in (use.items() if isinstance(use, dict) else ()):
        if d in days and isinstance(v, dict):
            for key, n in v.items():
                tot[key] = tot.get(key, 0) + int(n)
    opens = sorted(((k[5:], n) for k, n in tot.items() if k.startswith("open:")), key=lambda x: (-x[1], x[0]))
    shown = sum(n for k, n in tot.items() if k.startswith("shown:"))
    tapped = sum(n for k, n in tot.items() if k.startswith("tap:"))
    cut = now - 7 * 86400
    bad = [f for f in db.feedback(limit=500, include_dismissed=True, vote=-1) if f.get("t", 0) >= cut]
    reasons = {}
    for f in bad:
        r = (f.get("reason") or "").strip().lower()[:40] or "no reason given"
        reasons[r] = reasons.get(r, 0) + 1
    return {"on": on(), "days": sum(1 for d in days if d in (use or {})), "opens": opens,
            "suggestions": {"shown": shown, "tapped": tapped,
                            "taps": sorted(((k[4:], n) for k, n in tot.items() if k.startswith("tap:")), key=lambda x: -x[1])},
            "dislikes": {"n": len(bad), "reasons": sorted(reasons.items(), key=lambda x: -x[1])}}


def _route(req, start_resp):
    from .app import HTTPError, respond_json
    if req.path == "/api/appuse/settings":
        if req.method != "POST":
            raise HTTPError(405, "method not allowed")
        v = bool((req.json() or {}).get("on"))
        db.set_setting("track_use", v)
        if not v:
            db.set_setting("app_use", {})  # off forgets what was counted
        return respond_json(start_resp, week())
    if req.method == "POST":
        n = record((req.json() or {}).get("events"))
        return respond_json(start_resp, {"ok": True, "counted": n})
    if req.method == "GET":
        return respond_json(start_resp, week())
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/appuse": _route, "/api/appuse/settings": _route}
