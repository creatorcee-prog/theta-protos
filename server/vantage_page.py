"""The Vantage page in the app (owner, Dec 2): the picture, trimmed for a phone, and the level for the drawer's dot.

Vantage itself runs through server/vantage.py (the bundled copy on Railway, or VANTAGE_DIR / VANTAGE_URL). This reads
its whole picture and its briefing, keeps what the page shows (the biggest quakes, the flagged GPS cells...), and caches
it 4 minutes in setting "vantage_page". The level the drawer shows is whatever the last picture said, kept in setting
"vantage_level" with its time, so the drawer never waits on Vantage.

    GET /api/vantage/page     {configured, level, state..., brief} or {configured: false, reason}
    GET /api/vantage/level    {configured, level, t, fresh}: no outside call
"""
import json
import os
import time
import urllib.request

from . import db
from . import vantage as bridge

TTL = 240
FRESH = 3 * 3600          # a level older than this shows greyed: Vantage hasn't looked lately


def _raw():
    """(state, briefing, source cards) straight from Vantage, local or over HTTP. Raises on failure."""
    if bridge._vdir():
        mods = bridge._local_mods()
        app = mods["app"]
        s = app.safe_state()
        try:
            b = app.briefing(s)
        except Exception:  # noqa: BLE001
            b = {"items": []}
        try:
            import sources
            cards = sources.cards()
        except Exception:  # noqa: BLE001
            cards = []
        return s, b, cards
    base = bridge._base()
    if not base:
        raise RuntimeError("Vantage isn't running on this server.")

    def get(path):
        req = urllib.request.Request(base + path, headers={"x-dashboard-key": os.environ.get("VANTAGE_KEY", ""),
                                                           "Accept": "application/json", "User-Agent": bridge.USER_AGENT})
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    s = get("/api/state")
    try:
        b = get("/api/briefing")
    except Exception:  # noqa: BLE001
        b = {"items": []}
    try:
        cards = (get("/api/sources") or {}).get("cards") or []
    except Exception:  # noqa: BLE001
        cards = []
    return s, b, cards


def _pick(o, keys):
    return {k: o.get(k) for k in keys if k in o}


def trim(s, b, cards):
    """What the page draws, kept small: a few hundred marks, not thousands."""
    g = s.get("gpsjam") or {}
    nav = s.get("naval") or {}
    return {
        "t": s.get("t"), "world": s.get("world") or {}, "levels": s.get("levels") or [], "feeds": s.get("feeds") or {},
        "degraded": s.get("degraded"),
        "tiles": [_pick(x, ("id", "label", "state", "value", "note")) for x in s.get("tiles") or []],
        "brief": [_pick(x, ("conf", "kind", "t", "title", "detail", "src", "so_what", "url", "lat", "lon"))
                  for x in (b.get("items") or [])[:14]],
        "quakes": [_pick(q, ("lat", "lon", "mag", "title", "t", "depth_km", "url"))
                   for q in sorted(s.get("quakes") or [], key=lambda q: -(q.get("mag") or 0))[:80]],
        "disasters": [_pick(x, ("lat", "lon", "title", "cat", "t", "url")) for x in s.get("disasters") or []],
        "naval": [_pick(x, ("lat", "lon", "name", "hull", "where", "t")) for x in nav.get("ships") or []],
        "naval_title": nav.get("title"),
        "bases": [_pick(x, ("lat", "lon", "name", "who", "type")) for x in s.get("bases") or []],
        "buoys": [_pick(x, ("lat", "lon", "name")) for x in s.get("buoys") or []],
        "ships": [_pick(x, ("lat", "lon", "name")) for x in (s.get("ships") or [])[:200]], "ship_note": s.get("ship_note"),
        "milair": [_pick(x, ("lat", "lon", "flight", "type", "country", "role", "alt_ft")) for x in ((s.get("milair") or {}).get("ac") or [])[:200]],
        "gpsjam": [_pick(c, ("lat", "lon", "share", "bad", "aircraft")) for c in (g.get("cells") or [])[:450]], "gpsjam_day": g.get("day"),
        "launches": [_pick(x, ("lat", "lon", "title", "t", "status", "provider", "where", "orbit")) for x in s.get("launches") or []],
        "chokepoints": [_pick(x, ("lat", "lon", "title", "date", "ships", "normal", "state", "note")) for x in s.get("chokepoints") or []],
        "advisories": [_pick(x, ("lat", "lon", "country", "level", "raised")) for x in s.get("advisories") or [] if x.get("lat") is not None],
        "theaters": [_pick(x, ("id", "name", "hours", "need", "state", "lat", "lon", "z", "forecast")) for x in s.get("theaters") or []],
        "fear": s.get("fear") or [], "markets": [_pick(x, ("q", "p", "d1", "vol24", "url")) for x in (s.get("markets") or [])[:8]],
        "movers": sorted(s.get("movers") or [], key=lambda m: -abs(m.get("d1") or 0))[:8],
        "bubble": s.get("bubble") or {}, "attention": s.get("attention") or {},
        "sources": [_pick(c, ("name", "owner", "funding", "country", "followed")) for c in cards[:30]],
        "limits": s.get("limits") or [],
        # for the lenses (web/features/vantagelens.js): the raw points, small
        "lens": {"wx": [[g.get("lat"), g.get("lon"), g.get("kt"), g.get("rain"), g.get("hpa")] for g in ((s.get("weather") or {}).get("grid") or [])],
                 "quakes": [[q.get("lat"), q.get("lon"), q.get("mag")] for q in s.get("quakes") or [] if q.get("mag") is not None],
                 "gps": [[c.get("lat"), c.get("lon"), c.get("share")] for c in (g.get("cells") or [])[:900]],
                 "advisory": s.get("advisory_levels") or {},
                 "news": {a.get("name"): a.get("now") for a in ((s.get("attention") or {}).get("top") or []) if a.get("name")}},
    }


def page(now=None):
    now = now or time.time()
    if not bridge.configured():
        return {"configured": False, "reason": "Vantage isn't running on this server."}
    hit = db.get_setting("vantage_page") or {}
    if hit.get("at", 0) > now - TTL and hit.get("p"):
        return dict(hit["p"], configured=True, cached=True)
    try:
        p = trim(*_raw())
    except Exception as e:  # noqa: BLE001  Vantage down: the last picture, marked old, beats nothing
        if hit.get("p"):
            return dict(hit["p"], configured=True, stale=f"{type(e).__name__}: {str(e)[:100]}")
        return {"configured": True, "error": f"Vantage didn't answer: {type(e).__name__}: {str(e)[:100]}"}
    db.set_setting("vantage_page", {"at": now, "p": p})
    remember_level((p.get("world") or {}).get("level"), now)
    return dict(p, configured=True)


def remember_level(level, now=None):
    if level:
        db.set_setting("vantage_level", {"level": level, "t": now or time.time()})


def level(now=None):
    """The last level Vantage reported (from the page or from the alerts' picture), without asking it again."""
    now = now or time.time()
    best = db.get_setting("vantage_level") or {}
    st = db.get_setting("vantage_state") or {}
    lv = ((st.get("s") or {}).get("world") or {}).get("level")
    if lv and st.get("at", 0) > best.get("t", 0):
        best = {"level": lv, "t": st["at"]}
    t = best.get("t")
    return {"configured": bridge.configured(), "level": best.get("level"), "t": t,
            "fresh": bool(t and now - t < FRESH)}


def _route(req, start):
    from .app import HTTPError, respond_json
    if req.path == "/api/vantage/page":
        return respond_json(start, page())
    if req.path == "/api/vantage/level":
        return respond_json(start, level())
    raise HTTPError(404, "not found")


ROUTES = {"/api/vantage/page": _route, "/api/vantage/level": _route}
