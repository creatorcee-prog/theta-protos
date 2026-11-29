"""Habits: where the money goes and where the user goes, logged so they can see it (Home > Spending & travel).

Spending comes from the bank connection (server/bank.py, SimpleFIN: read-only, about 90 days at a time). Each day
the tick files this month's totals by category into setting "habits_months" (kept two years), so the log grows past
the bank's window. Categories are from the merchant's words (CATS); a merchant charged in two or more months for
about the same amount counts as a subscription.

Travel comes from the location log (server/places.py): trips (runs of points more than TRIP_KM from home, with the
farthest place named on OpenStreetMap, cached), days away, and, with the iPhone Shortcut's exact points, how often
they were at each saved place. The app's own points are rounded to about 10 km, so without the Shortcut only trips
show, never commutes.

    GET /api/habits     {spending, travel}
Tool: habits_summary (read).
"""
import json
import re
import threading
import time
import urllib.parse
import urllib.request

from . import db

TRIP_KM = 50
CATS = [  # (category, words in the merchant's name)
    ("Groceries", r"grocer|market|kroger|safeway|smith'?s|walmart|costco|aldi|trader joe|whole foods|albertsons|winco|sprouts|instacart|h-?e-?b|publix"),
    ("Eating out", r"restaurant|cafe|coffee|starbucks|dutch bros|mcdonald|chick-?fil|taco|pizza|burger|grill|doordash|uber ?eats|grubhub|chipotle|subway|wendy|kitchen|diner|bar\b"),
    ("Gas & transport", r"shell|chevron|exxon|maverik|sinclair|conoco|7-?eleven|gas|fuel|uber|lyft|parking|toll|transit"),
    ("Travel", r"airline|delta|united|southwest|american air|frontier|alaska air|hotel|marriott|hilton|hyatt|airbnb|expedia|booking\.com"),
    ("Subscriptions", r"netflix|spotify|hulu|disney|apple\.com|icloud|youtube|prime|patreon|openai|anthropic|adobe|microsoft|google \*|xbox|playstation"),
    ("Shopping", r"amazon|target|best buy|ebay|etsy|shein|temu|ikea|home depot|lowe'?s|nike|apple store"),
    ("Bills & utilities", r"electric|power|energy|water|sewer|internet|comcast|xfinity|verizon|t-?mobile|at&t|insurance|rent|mortgage"),
    ("Health", r"pharmacy|walgreens|cvs|dental|clinic|hospital|doctor|medical|fitness|gym"),
]
_geo_lock = threading.Lock()


def category(desc):
    d = desc.lower()
    for name, pat in CATS:
        if re.search(pat, d):
            return name
    return "Other"


def merchant(desc):
    d = re.sub(r"(?i)\b(pos|debit|purchase|card|recurring|payment|ach|online|web|sq \*|tst\*|pp\*)\b", " ", desc)
    d = re.sub(r"[#*]\s*\d+|\d{4,}|\s{2,}", " ", d).strip(" -*#")
    return (d[:32] or desc[:32]).title()


def _txns(days=90):
    from . import bank
    if not bank.connected():
        return None
    d = bank.data(days)
    out = []
    for a in d["accounts"]:
        for t in a.get("transactions") or []:
            amt = bank._num(t.get("amount"))
            if amt >= 0:
                continue  # money in, or a refund: not spending
            desc = " ".join(str(t.get(k) or "") for k in ("payee", "description", "memo") if t.get(k)).strip()
            when = int(t.get("transacted_at") or t.get("posted") or 0)
            out.append({"t": when, "amt": -amt, "desc": desc, "cat": category(desc), "who": merchant(desc)})
    return out


def _month(t):
    return time.strftime("%Y-%m", time.localtime(t))


def spending(now=None):
    now = time.time() if now is None else now
    tx = _txns()
    if tx is None:
        return {"connected": False, "months": _months_kept(), "top": [], "subs": []}
    by_m = {}
    for x in tx:
        m = by_m.setdefault(_month(x["t"]), {"total": 0.0, "cats": {}})
        m["total"] += x["amt"]
        m["cats"][x["cat"]] = m["cats"].get(x["cat"], 0) + x["amt"]
    kept = {m["month"]: m for m in _months_kept()}
    for k, v in by_m.items():
        kept[k] = {"month": k, "total": round(v["total"], 2), "cats": {c: round(a, 2) for c, a in sorted(v["cats"].items(), key=lambda kv: -kv[1])}}
    months = sorted(kept.values(), key=lambda m: m["month"], reverse=True)
    recent = [x for x in tx if now - x["t"] < 30 * 86400]
    tops = {}
    for x in recent:
        tops[x["who"]] = tops.get(x["who"], 0) + x["amt"]
    seen = {}
    for x in tx:
        seen.setdefault(x["who"], []).append(x)
    subs = []
    for who, xs in seen.items():
        ms = {_month(x["t"]) for x in xs}
        amts = [x["amt"] for x in xs]
        if len(ms) >= 2 and max(amts) - min(amts) <= max(1.0, 0.1 * max(amts)):
            subs.append({"who": who, "amt": round(sum(amts) / len(amts), 2), "last": max(x["t"] for x in xs)})
    return {"connected": True, "months": months[:24], "top": [{"who": k, "amt": round(v, 2)} for k, v in sorted(tops.items(), key=lambda kv: -kv[1])[:8]],
            "subs": sorted(subs, key=lambda s: -s["amt"])[:12]}


def _months_kept():
    v = db.get_setting("habits_months")
    return v if isinstance(v, list) else []


def file_month(now=None):
    """Keeps this month's (and last month's) totals, so the log outlasts the bank's 90-day window."""
    s = spending(now)
    if not s["connected"]:
        return
    db.set_setting("habits_months", s["months"][:24])


# ---------------------------------------------------------------- travel

def name_of(lat, lon):
    """A town or city for a spot (OpenStreetMap's reverse geocoder), cached by 0.1 degree."""
    key = f"{round(lat, 1)},{round(lon, 1)}"
    cache = db.get_setting("geo_names")
    cache = cache if isinstance(cache, dict) else {}
    if key in cache:
        return cache[key]
    q = urllib.parse.urlencode({"lat": lat, "lon": lon, "format": "json", "zoom": 10})
    name = ""
    with _geo_lock:
        try:
            from .places import UA
            req = urllib.request.Request("https://nominatim.openstreetmap.org/reverse?" + q, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=8) as r:
                a = (json.loads(r.read(200_000).decode("utf-8", "replace")).get("address") or {})
            name = ", ".join(x for x in (a.get("city") or a.get("town") or a.get("village") or a.get("county"), a.get("state")) if x)
        except Exception:  # noqa: BLE001
            return ""
    cache[key] = name
    db.set_setting("geo_names", dict(list(cache.items())[-500:]))
    return name


def _home(lg):
    from . import places
    h = next((p for p in places.places() if p["kind"] == "home" and p.get("lat") is not None), None)
    if h:
        return h["lat"], h["lon"]
    if not lg:
        return None
    cells = {}
    for p in lg:  # the spot seen most often
        k = (round(p["lat"], 1), round(p["lon"], 1))
        cells[k] = cells.get(k, 0) + 1
    return max(cells, key=cells.get)


def travel(now=None, names=True):
    from . import places
    now = time.time() if now is None else now
    lg = [p for p in places.log() if now - p["t"] < 365 * 86400]
    home = _home(lg)
    if not lg or not home:
        return {"points": len(lg), "trips": [], "places": [], "away_days": 0, "km": 0, "precise": any(p["src"] == "shortcut" for p in lg)}
    trips, cur = [], None
    for p in lg:
        d = places.km(home[0], home[1], p["lat"], p["lon"])
        if d > TRIP_KM:
            if not cur:
                cur = {"start": p["t"], "end": p["t"], "far": p, "km": d}
            cur["end"] = p["t"]
            if d > cur["km"]:
                cur["far"], cur["km"] = p, d
        elif cur:
            trips.append(cur)
            cur = None
    if cur:
        trips.append(cur)
    out_trips = []
    for t in trips[-20:]:
        out_trips.append({"start": t["start"], "end": t["end"], "km": round(t["km"]), "to": name_of(t["far"]["lat"], t["far"]["lon"]) if names else "",
                          "days": max(1, round((t["end"] - t["start"]) / 86400) + 1)})
    dist = sum(places.km(a["lat"], a["lon"], b["lat"], b["lon"]) for a, b in zip(lg, lg[1:]) if b["t"] - a["t"] < 3 * 86400)
    away = {time.strftime("%Y-%m-%d", time.localtime(p["t"])) for p in lg if now - p["t"] < 90 * 86400 and places.km(home[0], home[1], p["lat"], p["lon"]) > TRIP_KM}
    visits = {}
    prev = None
    for p in lg:  # arrivals at saved places, from the Shortcut's exact points only
        if p["src"] != "shortcut":
            continue
        at = places.where(p["lat"], p["lon"])
        if at and (not prev or prev["id"] != at["id"]) and now - p["t"] < 30 * 86400:
            visits[at["label"]] = visits.get(at["label"], 0) + 1
        prev = at
    return {"points": len(lg), "trips": list(reversed(out_trips)), "places": [{"label": k, "visits": v} for k, v in sorted(visits.items(), key=lambda kv: -kv[1])],
            "away_days": len(away), "km": round(dist), "precise": any(p["src"] == "shortcut" for p in lg)}


# ---------------------------------------------------------------- tool, route, tick

def _t_summary(args, ctx):
    s, t = spending(), travel()
    lines = []
    if s["connected"] and s["months"]:
        m = s["months"][0]
        lines.append(f"Spending in {m['month']}: ${m['total']:,.2f} — " + ", ".join(f"{c} ${a:,.0f}" for c, a in list(m["cats"].items())[:5]))
        if len(s["months"]) > 1:
            lines.append(f"Last month ({s['months'][1]['month']}): ${s['months'][1]['total']:,.2f}.")
        if s["subs"]:
            lines.append("Looks like subscriptions: " + ", ".join(f"{x['who']} ${x['amt']:,.2f}" for x in s["subs"][:8]))
    else:
        lines.append("No bank connected (Settings > Apps > Bank accounts), so no spending log.")
    if t["trips"]:
        lines.append("Recent trips: " + "; ".join(f"{x['to'] or 'away'} ({x['km']} km, {x['days']} day{'s' if x['days'] != 1 else ''}, {time.strftime('%b %-d', time.localtime(x['start']))})" for x in t["trips"][:5]))
    lines.append(f"Days away from home in the last 90: {t['away_days']}.")
    if t["places"]:
        lines.append("Visits this month: " + ", ".join(f"{p['label']} {p['visits']}x" for p in t["places"]))
    elif not t["precise"]:
        lines.append("Only rounded locations so far (about 10 km): trips show, not visits to places.")
    return "\n".join(lines)


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    try:
        s = spending()
    except Exception as e:  # noqa: BLE001  the bank being down shouldn't hide travel
        s = {"connected": True, "error": str(e)[:160], "months": _months_kept(), "top": [], "subs": []}
    return respond_json(start, {"spending": s, "travel": travel()})


_last = {"day": ""}


def tick(now):
    day = time.strftime("%Y-%m-%d", time.localtime(now))
    if _last["day"] == day:
        return []
    _last["day"] = day
    threading.Thread(target=lambda: _safe(file_month, now), name="habits", daemon=True).start()
    return []


def _safe(fn, *a):
    try:
        fn(*a)
    except Exception:  # noqa: BLE001
        pass


TOOLS = [{"name": "habits_summary", "risk": "read", "run": _t_summary,
          "description": "The user's spending (by month and category, subscriptions) and travel habits (trips, days away, visits to their places).",
          "params": {"type": "object", "properties": {}}}]
RELEVANT = r"\b(spend|spent|spending|budget|subscriptions?|habits?|travel|trips?|where have i been|how often)\b"
ROUTES = {"/api/habits": route}
