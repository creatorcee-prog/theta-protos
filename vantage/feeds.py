"""Vantage feeds: every outside signal, normalized. Each fetcher returns plain dicts and lists.

All of these are public, keyless feeds, read at a polite rate and cached (core.cached). Which
ones answered, and when, is shown on the Sources tab. Nothing here transmits anything.
"""
import json
import os
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
import zlib
from urllib.parse import quote

import sources
import world
from core import (MIL_WORDS, REGION_NAME, cached, get_json, get_text, haversine_km, now, region_center,
                  region_of, regions_in_text, store, strip_html, tokens)
from core import ts as _ts


# ---- earthquakes (USGS) ----
def _quakes():
    d = get_json("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson")
    out = []
    for f in d.get("features", []):
        p, g = f.get("properties", {}), (f.get("geometry") or {}).get("coordinates") or []
        if len(g) < 3 or p.get("mag") is None:
            continue
        t = (p.get("time") or 0) / 1000.0
        if now() - t > 72 * 3600 and p["mag"] < 5.5:
            continue  # the map shows 72 hours; bigger ones stay the week
        depth = g[2]
        typ = p.get("type") or "earthquake"
        out.append({
            "id": "q:" + str(f.get("id")), "kind": "quake", "lat": g[1], "lon": g[0], "t": t,
            "mag": p["mag"], "depth_km": depth, "title": f"M{p['mag']:.1f} {p.get('place') or ''}".strip(),
            "conf": "confirmed", "src": "USGS", "url": p.get("url"),
            "tsunami": bool(p.get("tsunami")),
            # USGS labels non-earthquakes itself (explosion, quarry blast, nuclear explosion...)
            "note": ("USGS classifies this as: " + typ) if typ != "earthquake" else
                    ("Very shallow (%.0f km). Shallow events are usually ordinary quakes; USGS has not "
                     "flagged it as anything else." % depth if depth is not None and depth < 3 and p["mag"] >= 4
                     else "Natural earthquake per USGS."),
            "odd": typ != "earthquake",
        })
    return out


def quakes():
    return cached("quakes", 300, _quakes) or []


# ---- natural events (NASA EONET): so a fire or eruption isn't mistaken for an attack ----
def _eonet():
    d = get_json("https://eonet.gsfc.nasa.gov/api/v3/events?status=open&days=7&limit=120")
    out = []
    for e in d.get("events", []):
        geo = [g for g in e.get("geometry", []) if g.get("type") == "Point"]
        if not geo:
            continue
        g = geo[-1]
        cat = (e.get("categories") or [{}])[0].get("id", "event")
        out.append({"id": "n:" + e["id"], "kind": "disaster", "cat": cat, "lat": g["coordinates"][1],
                    "lon": g["coordinates"][0], "t": _ts(g.get("date")) or now(), "title": e.get("title"),
                    "conf": "confirmed", "src": "NASA EONET",
                    "url": (e.get("sources") or [{}])[0].get("url"),
                    "note": "Natural event (" + cat + ")."})
    return out


def disasters():
    return cached("eonet", 1800, _eonet) or []


# ---- military aircraft (adsb.lol, volunteer receivers, open data) ----
ROLE = {}
for _role, _codes in {
    "tanker": "K35R K35E K35T KC10 DC10 K46 KC46 B762 A332 IL78 KC30 MRTT KC3",
    "isr": "R135 RC135 E3TF E3CF E3 E6 E8 P8 P3 P1 U2 Q4 Q9 E2 E737 E7 RQ4 MQ9 HRON E11 RC12 IL20 IL38 A50 Y8",
    "transport": "C17 C5M C5 C130 C30J A400 IL76 Y20 C295 CN35 C27J AN12 AN26 AN32 AN72 A124 C160 C2 KC39 C390",
    "bomber": "B52 B1 B2 B21 TU95 T160 TU22 H6",
    "fighter": "F15 F16 F18 F18H F18S F22 F35 EUFI RFAL TOR SU27 SU30 SU35 MG29 MG31 A10 F4 F5 M2K GRIP J10 J11 J20",
    "trainer": "PC7 PC9 PC21 T6 TEX2 T38 HAWK M339 M346 DA40 PC12 TWR T1 L39",
}.items():
    for _c in _codes.split():
        ROLE[_c] = _role
ROLE_LABEL = {"tanker": "Tanker", "isr": "Surveillance / command", "transport": "Transport",
              "bomber": "Bomber", "fighter": "Fighter", "trainer": "Trainer", "helo": "Helicopter",
              "other": "Other military"}
# What an "enabler index" counts: the aircraft that make long-range operations possible.
INDEX_W = {"tanker": 1.0, "isr": 1.0, "bomber": 1.0, "transport": 0.5}


def role_of(type_code, category=None):
    t = (type_code or "").upper()
    if t in ROLE:
        return ROLE[t]
    if t[:1] == "H" and t[1:3].isdigit() or t in ("EC45", "A139", "A169", "UH1", "NH90", "AS32", "EC25", "H53S"):
        return "helo"
    if (category or "") == "A7":
        return "helo"
    return "other"


def _milair():
    d = get_json("https://api.adsb.lol/v2/mil", timeout=20)
    out = []
    for a in d.get("ac", []):
        if a.get("lat") is None or a.get("lon") is None:
            continue
        alt = a.get("alt_baro")
        out.append({"hex": a.get("hex"), "type": a.get("t"), "reg": a.get("r"),
                    "flight": (a.get("flight") or "").strip() or None, "lat": a["lat"], "lon": a["lon"],
                    "alt_ft": alt if isinstance(alt, (int, float)) else (0 if alt == "ground" else None),
                    "gs_kt": a.get("gs"), "track": a.get("track"),
                    "role": role_of(a.get("t"), a.get("category")), "region": region_of(a["lat"], a["lon"]),
                    "country": world.country_of(a.get("hex")), "seen": a.get("seen_pos")})
    snap = {"t": (d.get("now") or now() * 1000) / 1000.0, "total": len(d.get("ac", [])), "ac": out}
    _own_station(snap)
    _update_tracks(snap)
    import forecast
    forecast.record_sample(snap)
    return snap


def _own_station(snap):
    """Sensor Kit, Build 4: your own receiver's aircraft.json (readsb / dump1090 / tar1090).
    Military airframes it flags (dbFlags bit 0) join the layer as 'known' from your own antenna."""
    url = os.environ.get("VANTAGE_READSB_URL")
    if not url:
        return
    try:
        d = get_json(url, timeout=5)
    except Exception:  # noqa: BLE001  the station being off must not break the world feed
        return
    have = {a["hex"] for a in snap["ac"]}
    for a in d.get("aircraft", d.get("ac", [])):
        if a.get("lat") is None or not (int(a.get("dbFlags") or 0) & 1) or a.get("hex") in have:
            continue
        alt = a.get("alt_baro")
        snap["ac"].append({"hex": a.get("hex"), "type": a.get("t"), "reg": a.get("r"),
                           "flight": (a.get("flight") or "").strip() or None, "lat": a["lat"], "lon": a["lon"],
                           "alt_ft": alt if isinstance(alt, (int, float)) else None, "gs_kt": a.get("gs"),
                           "track": a.get("track"), "role": role_of(a.get("t"), a.get("category")),
                           "region": region_of(a["lat"], a["lon"]), "own": True})


def _update_tracks(snap):
    """Remember up to an hour of fixes per airframe, to tell an orbit from a transit."""
    tr = store().get("tracks", {})
    t = snap["t"]
    for a in snap["ac"]:
        pts = tr.setdefault(a["hex"], [])
        if not pts or t - pts[-1][0] >= 240:
            pts.append([round(t), round(a["lat"], 3), round(a["lon"], 3)])
        del pts[:-14]
    for hx in [h for h, pts in tr.items() if t - pts[-1][0] > 3600]:
        del tr[hx]
    store().set("tracks", tr)
    for a in snap["ac"]:
        pts = tr.get(a["hex"], [])
        a["trail"] = [[p[1], p[2]] for p in pts[-8:]]
        a["pattern"] = flight_pattern(pts)


def flight_pattern(pts):
    """'orbit' when an aircraft has flown far but gone nowhere (tankers and surveillance aircraft
    hold racetracks); 'transit' when it is going somewhere; None with too little history."""
    if len(pts) < 4 or pts[-1][0] - pts[0][0] < 15 * 60:
        return None
    path = sum(haversine_km(a[1], a[2], b[1], b[2]) for a, b in zip(pts, pts[1:]))
    net = haversine_km(pts[0][1], pts[0][2], pts[-1][1], pts[-1][2])
    if path < 60:
        return None
    return "orbit" if net / path < 0.35 else "transit"


def milair():
    return cached("milair", 180, _milair) or {"t": None, "total": 0, "ac": []}


# ---- civil aircraft (OpenSky), only for the box being looked at ----
def civil(lamin, lamax, lomin, lomax):
    box = [max(-90, min(90, round(v))) for v in (lamin, lamax)] + \
          [max(-180, min(180, round(v))) for v in (lomin, lomax)]
    if box[1] - box[0] > 30 or box[3] - box[2] > 50 or box[1] <= box[0] or box[3] <= box[2]:
        return {"error": "Zoom in: civil traffic loads for boxes up to 30 by 50 degrees.", "ac": []}

    def fetch():
        d = get_json("https://opensky-network.org/api/states/all?lamin=%d&lamax=%d&lomin=%d&lomax=%d"
                     % (box[0], box[1], box[2], box[3]), timeout=20)
        return [{"hex": s[0], "flight": (s[1] or "").strip() or None, "lon": s[5], "lat": s[6],
                 "alt_ft": round(s[7] * 3.281) if s[7] is not None else None,
                 "gs_kt": round(s[9] * 1.944) if s[9] is not None else None, "track": s[10]}
                for s in (d.get("states") or []) if s[5] is not None and s[6] is not None and not s[8]][:1500]
    return {"ac": cached("civil:%d:%d:%d:%d" % tuple(box), 120, fetch) or [], "box": box}


# ---- the whole sky: every aircraft that broadcasts (OpenSky world feed), like a flight-tracking site ----
def _traffic():
    d = get_json("https://opensky-network.org/api/states/all", timeout=40)
    t = d.get("time") or now()
    rows = []
    for s in d.get("states") or []:
        if s[5] is None or s[6] is None or s[8]:        # no position, or on the ground
            continue
        rows.append([s[0], (s[1] or "").strip(), s[2] or "", round(s[6], 3), round(s[5], 3),
                     round(s[7] * 3.281) if s[7] is not None else None, round(s[9] * 1.944) if s[9] is not None else 0,
                     round(s[10]) if s[10] is not None else None, s[3] or t])
    if not rows:
        raise ValueError("empty world feed")
    return {"t": t, "cols": ["hex", "flight", "country", "lat", "lon", "alt_ft", "gs_kt", "track", "t"], "rows": rows,
            "src": "OpenSky Network"}


def traffic():
    # Anonymous OpenSky allows about 100 world snapshots a day, so one every 15 minutes. Between snapshots the
    # page carries each aircraft along its course; zooming in swaps in fresher positions from adsb.lol.
    return cached("traffic", 900, _traffic) or {"t": None, "rows": [], "cols": [], "src": "OpenSky Network"}


def air_near(lat, lon):
    """Fresh positions within 250 nautical miles of a point (adsb.lol), for the area being looked at."""
    la, lo = max(-88, min(88, round(lat / 2.0) * 2)), ((round(lon / 2.0) * 2 + 180) % 360) - 180

    def fetch():
        d = get_json("https://api.adsb.lol/v2/point/%d/%d/250" % (la, lo), timeout=15)
        t = (d.get("now") or now() * 1000) / 1000.0
        rows = []
        for a in d.get("ac", []):
            if a.get("lat") is None or a.get("alt_baro") == "ground" or (int(a.get("dbFlags") or 0) & 1):
                continue                                  # military airframes are already on their own layer
            alt = a.get("alt_baro")
            rows.append([a.get("hex"), (a.get("flight") or "").strip(), world.country_of(a.get("hex")) or "", round(a["lat"], 3), round(a["lon"], 3),
                         alt if isinstance(alt, (int, float)) else None, round(a.get("gs") or 0), round(a["track"]) if a.get("track") is not None else None,
                         t - (a.get("seen_pos") or 0), a.get("t"), a.get("r")])
        return {"t": t, "rows": rows, "src": "adsb.lol"}
    return cached("air:%d:%d" % (la, lo), 20, fetch) or {"t": None, "rows": [], "src": "adsb.lol"}


# ---- satellites (CelesTrak GP elements; the phone propagates them itself with SGP4) ----
SAT_GROUPS = {"stations": "Space stations", "military": "Military", "resource": "Earth imaging",
              "weather": "Weather", "gps-ops": "GPS", "geo": "Geostationary"}


def sats(group):
    if group not in SAT_GROUPS:
        group = "stations"

    def fetch():
        lines = [ln.rstrip() for ln in get_text("https://celestrak.org/NORAD/elements/gp.php?GROUP=%s&FORMAT=tle"
                                                % group, timeout=25).splitlines() if ln.strip()]
        out = []
        for i in range(0, len(lines) - 2, 3):
            if lines[i + 1].startswith("1 ") and lines[i + 2].startswith("2 "):
                out.append({"name": lines[i].strip(), "l1": lines[i + 1], "l2": lines[i + 2]})
        if not out:
            raise ValueError("no elements in the reply")
        return out[:600]
    # CelesTrak asks for no more than one pull per update (elements change a few times a day)
    return {"group": group, "label": SAT_GROUPS[group], "sats": cached("sats:" + group, 6 * 3600, fetch) or []}


# ---- space weather (NOAA SWPC planetary Kp) ----
def _kp():
    d = get_json("https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json")
    rows = [r for r in d if isinstance(r, dict) and r.get("Kp") is not None]
    if not rows and d and isinstance(d[0], list):  # older array-of-arrays shape
        rows = [{"time_tag": r[0], "Kp": float(r[1])} for r in d[1:]]
    last = rows[-1]
    return {"kp": float(last["Kp"]), "t": _ts(last["time_tag"]),
            "max24": max(float(r["Kp"]) for r in rows[-8:])}


def kp():
    return cached("kp", 900, _kp)


# ---- solar X-rays (GOES): flares are what actually disturb the ionosphere, radio and GPS ----
def flare_class(flux):
    for letter, lo in (("X", 1e-4), ("M", 1e-5), ("C", 1e-6), ("B", 1e-7)):
        if flux >= lo:
            return "%s%.1f" % (letter, flux / lo)
    return "A%.1f" % (flux / 1e-8)


def _xray():
    d = get_json("https://services.swpc.noaa.gov/json/goes/primary/xrays-6-hour.json", timeout=20)
    rows = [r for r in d if r.get("energy") == "0.1-0.8nm" and r.get("flux")]
    peak = max(rows, key=lambda r: r["flux"])
    return {"now": flare_class(rows[-1]["flux"]), "peak": flare_class(peak["flux"]), "peak_flux": peak["flux"],
            "peak_t": _ts(peak["time_tag"]), "t": _ts(rows[-1]["time_tag"])}


def xray():
    return cached("xray", 900, _xray)


# ---- Schumann resonance: the Tomsk State University observatory's daily chart (an image; they publish no numbers) ----
SCHUMANN = {"freq": "https://sosrff.tsu.ru/new/srf.jpg", "spectrum": "https://sosrff.tsu.ru/new/shm.jpg",
            "amp": "https://sosrff.tsu.ru/new/sra.jpg"}
_IMG = {}


def schumann_image(kind="freq"):
    """The chart's bytes, fetched at most every 30 minutes; the last good one is kept if Tomsk is down."""
    kind = kind if kind in SCHUMANN else "freq"
    hit = _IMG.get(kind)
    if hit and now() - hit[0] < 1800:
        return hit[1]
    try:
        from core import http_get
        img = http_get(SCHUMANN[kind], timeout=20)
        if img[:2] != b"\xff\xd8":
            raise ValueError("not a JPEG")
        _IMG[kind] = (now(), img)
        store().set("snap:schumann", {"t": now(), "ok_t": now(), "err": None, "data": True, "ttl": 1800})
        return img
    except Exception as e:  # noqa: BLE001
        old = store().get("snap:schumann") or {}
        store().set("snap:schumann", dict(old, t=now(), err="%s: %s" % (type(e).__name__, str(e)[:120])))
        _IMG[kind] = (now() - 1500, hit[1] if hit else None)   # try again in 5 minutes
        return hit[1] if hit else None


# ---- big services (the "website outage tracker"): each company's own status page ----
STATUS_PAGES = [("Cloudflare", "https://www.cloudflarestatus.com"), ("GitHub", "https://www.githubstatus.com"),
                ("OpenAI", "https://status.openai.com"), ("Discord", "https://discordstatus.com"),
                ("Reddit", "https://www.redditstatus.com")]


def _services():
    def one(p):
        try:
            st = get_json(p[1] + "/api/v2/status.json", timeout=10)["status"]
            return {"name": p[0], "url": p[1], "level": st.get("indicator") or "none", "text": st.get("description")}
        except Exception:  # noqa: BLE001
            return {"name": p[0], "url": p[1], "level": "unknown", "text": "Status page did not answer"}
    with ThreadPoolExecutor(6) as ex:
        out = list(ex.map(one, STATUS_PAGES))
    try:
        inc = get_json("https://status.cloud.google.com/incidents.json", timeout=15)
        live = [i for i in inc if not i.get("end")]
        out.append({"name": "Google Cloud", "url": "https://status.cloud.google.com",
                    "level": "major" if any(i.get("severity") == "high" for i in live) else "minor" if live else "none",
                    "text": "%d open incident%s" % (len(live), "" if len(live) == 1 else "s") if live else "All services available"})
    except Exception:  # noqa: BLE001
        out.append({"name": "Google Cloud", "url": "https://status.cloud.google.com", "level": "unknown",
                    "text": "Status page did not answer"})
    if all(s["level"] == "unknown" for s in out):
        raise ValueError("no status page answered")
    return out


def services():
    return cached("services", 600, _services)


# ---- is it them, or is it us? Three unrelated anchors tell a dead feed from a dead connection. ----
ANCHORS = ["https://www.gstatic.com/generate_204", "https://captive.apple.com/hotspot-detect.html",
           "https://www.cloudflarestatus.com/api/v2/status.json"]


def _connection():
    from core import http_get

    def ok(u):
        try:
            http_get(u, timeout=6)
            return True
        except Exception:  # noqa: BLE001
            return False
    with ThreadPoolExecutor(3) as ex:
        n = sum(ex.map(ok, ANCHORS))
    online = n >= 1
    log = store().get("conn_log", [])
    if not log or log[-1]["online"] != online:
        log.append({"t": now(), "online": online})
        store().set("conn_log", log[-200:])
    return {"online": online, "ok": n, "of": len(ANCHORS), "since": log[-1]["t"]}


def connection():
    snap = store().get("snap:connection") or {}
    # check more often while down, so recovery is noticed quickly
    ttl = 60 if (snap.get("data") or {}).get("online") is False else 240
    return cached("connection", ttl, _connection) or {"online": True, "ok": 0, "of": len(ANCHORS), "since": now()}


# ---- fear gauge (VIX, gold, oil, 10-year yield) ----
FEAR = [("^VIX", "VIX"), ("GC=F", "Gold"), ("CL=F", "Oil (WTI)"), ("^TNX", "10-yr yield")]


def _fear():
    out = []
    for sym, label in FEAR:
        d = get_json("https://query1.finance.yahoo.com/v8/finance/chart/%s?range=1mo&interval=1d" % quote(sym))
        r = d["chart"]["result"][0]
        closes = [c for c in r["indicators"]["quote"][0]["close"] if c is not None]
        px = r["meta"].get("regularMarketPrice") or closes[-1]
        prev = closes[-2] if len(closes) > 1 else px
        wk = closes[-6] if len(closes) > 5 else closes[0]
        out.append({"sym": sym, "label": label, "px": px, "d1": (px / prev - 1) * 100 if prev else 0,
                    "d5": (px / wk - 1) * 100 if wk else 0})
    return out


def fear():
    return cached("fear", 900, _fear)


# ---- country-level internet outages (IODA, Georgia Tech) ----
def _ioda():
    t = int(now())
    d = get_json("https://api.ioda.inetintel.cc.gatech.edu/v2/outages/summary?entityType=country&limit=12"
                 "&from=%d&until=%d" % (t - 86400, t), timeout=20)
    return [{"code": r["entity"]["code"], "name": r["entity"]["name"],
             "score": r.get("scores", {}).get("overall", 0), "events": r.get("event_cnt", 0)}
            for r in d.get("data", [])]


def outages():
    return cached("ioda", 1800, _ioda)


# ---- naval: reported positions only (USNI Fleet and Marine Tracker, weekly) ----
_SHIP = re.compile(r"USS\s+([A-Z][A-Za-z.\s]+?)\s*\((CVN|LHA|LHD)-(\d+)\)")
_PLACES = [  # phrase in the tracker -> (lat, lon, theater id or None)
    ("red sea", 20.0, 38.5, "redsea"), ("gulf of aden", 12.5, 47.0, "redsea"),
    ("arabian sea", 17.0, 63.0, "gulf"), ("gulf of oman", 24.5, 59.0, "gulf"),
    ("persian gulf", 26.5, 51.5, "gulf"), ("5th fleet", 22.0, 60.0, "gulf"),
    ("eastern mediterranean", 34.0, 30.0, "eastmed"), ("mediterranean", 36.0, 18.0, None),
    ("south china sea", 13.0, 114.0, "scs"), ("philippine sea", 18.0, 132.0, "japan"),
    ("east china sea", 28.0, 125.0, "taiwan"), ("sea of japan", 39.0, 134.0, "japan"),
    ("yokosuka", 35.29, 139.67, "japan"), ("sasebo", 33.16, 129.72, "japan"),
    ("okinawa", 26.3, 127.8, "japan"), ("guam", 13.45, 144.65, "japan"),
    ("western pacific", 20.0, 140.0, "japan"), ("caribbean", 15.0, -70.0, "caribbean"),
    ("north sea", 56.0, 3.0, "europe"), ("norwegian sea", 67.0, 3.0, "arctic"),
    ("baltic", 57.5, 19.5, "baltic"), ("western atlantic", 33.0, -72.0, None),
    ("atlantic", 35.0, -45.0, None), ("eastern pacific", 30.0, -122.0, None),
    ("san diego", 32.68, -117.2, None), ("norfolk", 36.95, -76.33, None),
    ("pearl harbor", 21.35, -157.97, None), ("bremerton", 47.56, -122.63, None),
]


def parse_fleet_tracker(text, when=None):
    """Capital ships and the place the tracker reports them in. Approximate by design: the
    tracker gives a sea or a port, so the marker is a region label, not a position fix."""
    out, seen = [], set()
    for sent in re.split(r"(?<=[.!?])\s+|\n+", text):
        m = _SHIP.search(sent)
        if not m:
            continue
        low = sent.lower()
        if "homeported" in low or "composed of" in low or "assigned to" in low:
            continue
        name = re.sub(r"\s+", " ", m.group(1)).strip()
        key = m.group(2) + m.group(3)
        if key in seen:
            continue
        for phrase, lat, lon, rid in _PLACES:
            if phrase in low:
                seen.add(key)
                out.append({"id": "nav:" + key, "kind": "naval", "name": "USS " + name,
                            "hull": "%s-%s" % (m.group(2), m.group(3)), "lat": lat, "lon": lon,
                            "region": rid, "where": phrase.title(), "t": when or now(),
                            "conf": "reported", "src": "USNI News Fleet Tracker",
                            "title": "USS %s (%s-%s) reported: %s" % (name, m.group(2), m.group(3), phrase.title()),
                            "note": "Reported, not tracked: warships do not broadcast position. "
                                    "Region-level, as of the tracker's date. " + sent.strip()[:220]})
                break
    return out


def _naval():
    x = get_text("https://news.usni.org/category/fleet-tracker/feed", timeout=25)
    item = x.split("<item>")[1]
    title = re.search(r"<title>(.*?)</title>", item, re.S).group(1)
    link = re.search(r"<link>(.*?)</link>", item, re.S).group(1).strip()
    when = _ts(re.search(r"<pubDate>(.*?)</pubDate>", item, re.S).group(1))
    body = re.search(r"<content:encoded><!\[CDATA\[(.*?)\]\]>", item, re.S)
    text = strip_html(re.sub(r"</(p|h\d|li)>", ".\n", body.group(1) if body else ""))
    ships = parse_fleet_tracker(text, when)
    for s in ships:
        s["url"] = link
    return {"title": strip_html(title), "url": link, "t": when, "ships": ships}


def naval():
    return cached("naval", 6 * 3600, _naval) or {"ships": []}


# ---- ships: only from your own receiver (Sensor Kit, Build 4). There is no keyless world AIS feed. ----
def parse_ships(d):
    """AIS-catcher's ships.json ({"ships": [...]}) or a GeoJSON FeatureCollection -> ship marks."""
    rows = d.get("ships") if isinstance(d, dict) else d
    if rows is None and isinstance(d, dict) and d.get("features"):
        rows = [dict(f.get("properties") or {}, lon=f["geometry"]["coordinates"][0], lat=f["geometry"]["coordinates"][1])
                for f in d["features"] if (f.get("geometry") or {}).get("type") == "Point"]
    out = []
    for r in rows or []:
        if not isinstance(r, dict) or r.get("lat") is None or r.get("lon") is None:
            continue
        out.append({"id": "ais:%s" % r.get("mmsi"), "kind": "ship", "lat": r["lat"], "lon": r["lon"],
                    "name": (r.get("shipname") or r.get("name") or "").strip() or "MMSI %s" % r.get("mmsi"),
                    "sog_kt": r.get("speed"), "cog": r.get("cog"), "cls": "other", "t": now(), "conf": "confirmed",
                    "src": "Your AIS receiver"})
    return out[:800]


SHIP_CLASS = {3: "special", 6: "passenger", 7: "cargo", 8: "tanker"}


def _digitraffic():
    """Fintraffic's open AIS (CC BY 4.0, keyless): real ships in the Baltic and Finnish waters."""
    hdr = {"Digitraffic-User": "vantage/0.1", "Accept-Encoding": "gzip"}   # this API refuses uncompressed requests (406)
    names = cached("ais_names", 12 * 3600, lambda: {str(v["mmsi"]): [v.get("name") or "", v.get("shipType") or 0, (v.get("destination") or "").strip()]
                                                     for v in get_json("https://meri.digitraffic.fi/api/ais/v1/vessels", timeout=25, headers=hdr)}) or {}
    d = get_json("https://meri.digitraffic.fi/api/ais/v1/locations", timeout=25, headers=hdr)
    out = []
    for ft in d.get("features", []):
        p, g = ft.get("properties") or {}, (ft.get("geometry") or {}).get("coordinates") or []
        if len(g) < 2 or now() - (p.get("timestampExternal") or 0) / 1000.0 > 3600:
            continue
        meta = names.get(str(p.get("mmsi"))) or ["", 0, ""]
        st = int(meta[1] or 0)
        out.append({"id": "ais:%s" % p.get("mmsi"), "kind": "ship", "lat": g[1], "lon": g[0],
                    "name": meta[0].strip() or "MMSI %s" % p.get("mmsi"), "sog_kt": p.get("sog"),
                    "cog": p.get("cog") if (p.get("cog") or 360) < 360 else None,
                    "cls": "military" if st == 35 else SHIP_CLASS.get(st // 10, "other"), "dest": meta[2],
                    "t": (p.get("timestampExternal") or 0) / 1000.0, "conf": "confirmed", "src": "Fintraffic AIS"})
    out.sort(key=lambda s: -(s["sog_kt"] or 0))    # moving ships first, so a cap keeps the interesting ones
    return out[:700]


def ships():
    """Ships that broadcast AIS: Fintraffic's open Baltic feed, plus your own receiver if you have one.
    There is no keyless WORLD feed, so most of the ocean stays empty; the layer says where its data is from."""
    out = list(cached("ships_fi", 180, _digitraffic) or [])
    url = os.environ.get("VANTAGE_AIS_URL")
    if url:
        own = cached("ships", 60, lambda: parse_ships(get_json(url, timeout=5))) or []
        have = {s["id"] for s in own}
        out = own + [s for s in out if s["id"] not in have]
    return out


# ---- companies: daily movers among large listed firms, placed at their headquarters ----
COMPANIES = [  # ticker, name, city, lat, lon
    ("NVDA", "Nvidia", "Santa Clara", 37.37, -121.96), ("AAPL", "Apple", "Cupertino", 37.33, -122.03),
    ("MSFT", "Microsoft", "Redmond", 47.64, -122.13), ("AMZN", "Amazon", "Seattle", 47.62, -122.34),
    ("GOOGL", "Alphabet", "Mountain View", 37.42, -122.08), ("META", "Meta", "Menlo Park", 37.48, -122.15),
    ("TSLA", "Tesla", "Austin", 30.22, -97.62), ("JPM", "JPMorgan Chase", "New York", 40.76, -73.98),
    ("XOM", "ExxonMobil", "Houston", 30.1, -95.45), ("BA", "Boeing", "Arlington", 38.87, -77.06),
    ("LMT", "Lockheed Martin", "Bethesda", 39.02, -77.14), ("RTX", "RTX", "Arlington", 38.89, -77.07),
    ("TSM", "TSMC", "Hsinchu", 24.77, 121.0), ("005930.KS", "Samsung Electronics", "Suwon", 37.26, 127.05),
    ("7203.T", "Toyota", "Toyota City", 35.08, 137.16), ("2222.SR", "Saudi Aramco", "Dhahran", 26.3, 50.13),
    ("ASML", "ASML", "Veldhoven", 51.41, 5.42), ("SHEL", "Shell", "London", 51.5, -0.12),
    ("AIR.PA", "Airbus", "Toulouse", 43.62, 1.37), ("RHM.DE", "Rheinmetall", "Dusseldorf", 51.25, 6.78),
    ("BABA", "Alibaba", "Hangzhou", 30.27, 120.15), ("0700.HK", "Tencent", "Shenzhen", 22.54, 113.93),
    ("MAERSK-B.CO", "Maersk", "Copenhagen", 55.69, 12.59), ("BA.L", "BAE Systems", "London", 51.5, -0.14),
]


def _movers():
    def one(c):
        try:
            r = get_json("https://query1.finance.yahoo.com/v8/finance/chart/%s?range=5d&interval=1d" % quote(c[0]), timeout=10)["chart"]["result"][0]
            closes = [x for x in r["indicators"]["quote"][0]["close"] if x is not None]
            px = r["meta"].get("regularMarketPrice") or closes[-1]
            prev = closes[-2] if len(closes) > 1 else px
            if abs(px - closes[-1]) > 1e-9 and len(closes) > 0:
                prev = closes[-1]      # the market is open: compare with the last full close
            return {"sym": c[0], "name": c[1], "city": c[2], "lat": c[3], "lon": c[4], "px": px,
                    "ccy": r["meta"].get("currency"), "d1": (px / prev - 1) * 100 if prev else 0.0,
                    "t": r["meta"].get("regularMarketTime")}
        except Exception:  # noqa: BLE001
            return None
    with ThreadPoolExecutor(8) as ex:
        out = [m for m in ex.map(one, COMPANIES) if m]
    if not out:
        raise ValueError("no quotes")
    out.sort(key=lambda m: -abs(m["d1"]))
    return out


def movers():
    return cached("movers", 1800, _movers) or []


# ---- prediction markets (Polymarket): the crowd's money-weighted odds ----
_GEO = re.compile(r"\b(war|invade|invasion|strike|ceasefire|military|nuclear|missile|troops|nato|"
                  r"taiwan|iran|israel|ukraine|russia|china|korea|hezbollah|houthi|airspace)\b", re.I)


def _markets():
    d = get_json("https://gamma-api.polymarket.com/markets?closed=false&order=volume24hr&ascending=false&limit=400",
                 timeout=20)
    out = []
    for m in d:
        q = m.get("question") or ""
        if not _GEO.search(q):
            continue
        try:
            names, prices = json.loads(m.get("outcomes") or "[]"), json.loads(m.get("outcomePrices") or "[]")
            yes = float(prices[names.index("Yes")]) if "Yes" in names else None
        except (ValueError, TypeError):
            yes = None
        if yes is None:
            continue
        out.append({"q": q, "p": yes, "d1": m.get("oneDayPriceChange"), "vol24": float(m.get("volume24hr") or 0),
                    "end": m.get("endDate"), "url": "https://polymarket.com/market/" + (m.get("slug") or ""),
                    "regions": regions_in_text(q)})
    return out[:25]


def markets():
    return cached("markets", 1800, _markets) or []


# ---- news: RSS from outlets across ownership types ----
def parse_feed(xml_text, limit=40):
    """RSS 2.0, RDF and Atom -> [{title, url, summary, t}]."""
    xml_text = re.sub(r"<\?xml[^>]*\?>", "", xml_text, count=1).strip()
    root = ET.fromstring(xml_text.encode("utf-8"))
    out = []
    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag not in ("item", "entry"):
            continue
        f = {}
        for c in el:
            ct = c.tag.rsplit("}", 1)[-1]
            if ct == "link":
                f.setdefault("link", (c.text or "").strip() or c.get("href"))
            elif ct in ("title", "description", "summary", "pubDate", "published", "updated", "date", "content"):
                f.setdefault(ct, c.text or "")
        t = _ts(f.get("pubDate") or f.get("published") or f.get("date") or f.get("updated"))
        title = strip_html(f.get("title", ""))
        if not title or not f.get("link"):
            continue
        out.append({"title": title, "url": f["link"],
                    "summary": strip_html(f.get("description") or f.get("summary") or f.get("content") or "")[:400],
                    "t": t or now()})
        if len(out) >= limit:
            break
    return out


_WIRE = re.compile(r"\((Reuters|AP|AFP)\)|\b(Reuters|Associated Press|AFP)\s+report", re.I)


def _news_one(src):
    items = parse_feed(get_text(src["feed"], timeout=15))
    for it in items:
        it["src"] = src["id"]
        w = _WIRE.search(it["title"] + " " + it["summary"])
        if w:  # ten outlets repeating one wire story are one source
            it["wire"] = (w.group(1) or w.group(2)).lower().replace("associated press", "ap")
    return items


def news_items():
    srcs = sources.news_sources()
    with ThreadPoolExecutor(8) as ex:
        got = list(ex.map(lambda s: cached("news:" + s["id"], 900, lambda: _news_one(s)) or [], srcs))
    cutoff = now() - 72 * 3600
    return [it for items in got for it in items if it["t"] >= cutoff]


def is_military(text, regs=None):
    """One military word in passing ("a tanker sank") is not a military story: it takes two
    different ones, or one plus a named theater."""
    hits = {m.lower() for m in MIL_WORDS.findall(text or "")}
    return len(hits) >= 2 or (len(hits) == 1 and bool(regs))


# ---- clustering and confidence ----
def cluster(items, posts=()):
    """One event, many outlets. Greedy: an item joins the first cluster whose title words overlap
    enough. Social posts can join a news cluster but can never lift it to 'confirmed'."""
    by_src = {s["id"]: s for s in sources.news_sources()}
    clusters = []
    for it in sorted(items, key=lambda i: i["t"]):
        tk = tokens(it["title"])
        if len(tk) < 3:
            continue
        best, score = None, 0.0
        for c in clusters:
            if abs(it["t"] - c["t1"]) > 36 * 3600:
                continue
            inter = len(tk & c["tok"])
            j = inter / float(len(tk | c["tok"]))
            if (j >= 0.34 or inter >= 5) and j > score:
                best, score = c, j
        if best is None:
            best = {"tok": set(), "items": [], "posts": [], "t0": it["t"], "t1": it["t"]}
            clusters.append(best)
        best["items"].append(it)
        best["tok"] |= tk
        best["t1"] = max(best["t1"], it["t"])
    for p in posts:
        tk = tokens(p["text"])
        best, score = None, 0
        for c in clusters:
            inter = len(tk & c["tok"])
            if inter >= 4 and inter > score and abs(p["t"] - c["t1"]) < 36 * 3600:
                best, score = c, inter
        if best is None:
            for c in clusters:  # social-only clusters
                if not c["items"] and len(tk & c["tok"]) / float(len(tk | c["tok"]) or 1) >= 0.4:
                    best = c
                    break
        if best is None:
            if len(tk) < 4:
                continue
            best = {"tok": set(tk), "items": [], "posts": [], "t0": p["t"], "t1": p["t"]}
            clusters.append(best)
        best["posts"].append(p)
        best["t1"] = max(best["t1"], p["t"])
    fol = set(sources.followed())
    out = []
    for c in clusters:
        fams, names = set(), []
        for it in c["items"]:
            s = by_src.get(it["src"])
            if not s or not sources.credible(s):
                continue
            fams.add("wire:" + it["wire"] if it.get("wire") else sources.family(s))
            if s["name"] not in names:
                names.append(s["name"])
        accounts = {p["platform"] + ":" + p["handle"] for p in c["posts"] if not p.get("repost")}
        trusted = any(p.get("trusted") for p in c["posts"])
        n = len(fams)
        # one state's outlets alone are still one voice: "reported", like any single source
        conf = "confirmed" if n >= 2 else ("reported" if n == 1 or trusted else "rumored")
        head = (max(c["items"], key=lambda i: len(i["summary"])) if c["items"] else None)
        title = (c["items"][0]["title"] if c["items"] else c["posts"][0]["text"][:140])
        text = " ".join([i["title"] + " " + i["summary"] for i in c["items"]] + [p["text"] for p in c["posts"]])
        regs = regions_in_text(text)
        srcs_in = {i["src"] for i in c["items"]}
        out.append({
            "id": "c:%08x" % zlib.crc32(title.encode("utf-8")), "kind": "story", "title": title,
            "summary": head["summary"] if head else "", "t": c["t1"], "t0": c["t0"], "conf": conf,
            "independent": n, "outlets": names, "accounts": len(accounts),
            "mil": is_military(text, regs), "region": regs[0] if regs else None,
            "in_bubble": bool(srcs_in & fol), "n_bubble": len(srcs_in & fol),
            "links": [{"name": by_src[i["src"]]["name"] if i["src"] in by_src else i["src"], "url": i["url"],
                       "funding": by_src.get(i["src"], {}).get("funding")} for i in c["items"][:8]],
            "posts": [{"platform": p["platform"], "handle": p["handle"], "url": p["url"], "text": p["text"][:240]}
                      for p in c["posts"][:6]],
        })
        if out[-1]["region"]:
            out[-1]["lat"], out[-1]["lon"] = region_center(out[-1]["region"])
            out[-1]["region_name"] = REGION_NAME[out[-1]["region"]]
    out.sort(key=lambda c: (c["mil"], c["independent"], c["accounts"], c["t"]), reverse=True)
    return out


def bubble(clusters):
    """How much of what several independent outlets are covering reaches the feeds you follow."""
    big = [c for c in clusters if c["independent"] >= 2]
    inside = [c for c in big if c["in_bubble"]]
    return {"covered": len(inside), "total": len(big),
            "pct": round(100.0 * len(inside) / len(big)) if big else None,
            "missing": [{"title": c["title"], "outlets": c["outlets"][:4], "id": c["id"]}
                        for c in big if not c["in_bubble"]][:8]}
