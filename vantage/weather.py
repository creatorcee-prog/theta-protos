"""Weather: the patterns (a global wind and pressure grid) and the hazards (cyclones, floods,
volcanoes, storm-force wind), each with what it is dangerous to.

Two feeds, both keyless:
  Open-Meteo   current wind, gusts, rain and pressure on a 15-degree grid (240 points, one request).
               Free for non-commercial use, CC BY 4.0. https://open-meteo.com/
  GDACS        the UN/EU Global Disaster Alert and Coordination System: tropical cyclones, floods,
               volcanoes. https://www.gdacs.org/

Two different questions get two different answers, on purpose:
  - GDACS's own Green/Orange/Red is about expected HUMANITARIAN impact. A 176 km/h typhoon over open
    ocean is "Green" there, because nobody lives under it.
  - `danger` here is PHYSICAL: how bad it is to be inside it, for a ship or an aircraft. That typhoon
    is "high". Both are shown.

Exposure is a radius check against what Vantage is tracking (broadcasting military aircraft, reported
naval groups, your own receiver's ships, shipping chokepoints). It is a coarse flag, not a forecast of
harm: the grid is 15 degrees wide, and a jet at 35,000 ft is above most of this weather.
"""
from datetime import date, timedelta

from core import cached, get_json, haversine_km, now, ts

GRID_LATS = list(range(-60, 76, 15))
GRID_LONS = list(range(-180, 180, 15))
GALE, STORM, HURRICANE = 34, 48, 64   # knots (Beaufort 8, 10, 12)

# Where a storm disrupts more than the ships that are in it.
CHOKEPOINTS = [("Strait of Hormuz", 26.6, 56.3), ("Suez Canal", 30.5, 32.3), ("Bab-el-Mandeb", 12.6, 43.3),
               ("Taiwan Strait", 24.5, 119.5), ("Strait of Malacca", 2.5, 101.5), ("Panama Canal", 9.1, -79.7),
               ("Bosporus", 41.1, 29.1), ("Strait of Gibraltar", 35.95, -5.6), ("English Channel", 50.2, -0.5),
               ("Luzon Strait", 20.5, 121.5), ("Danish Straits", 55.5, 11.0), ("Cape of Good Hope", -34.8, 19.0)]

WMO = {0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Freezing fog",
       51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
       66: "Freezing rain", 67: "Heavy freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow",
       77: "Snow grains", 80: "Showers", 81: "Heavy showers", 82: "Violent showers", 85: "Snow showers",
       86: "Heavy snow showers", 95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with heavy hail"}


def _grid():
    pts = [(la, lo) for la in GRID_LATS for lo in GRID_LONS]
    d = get_json("https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s&current=wind_speed_10m,"
                 "wind_direction_10m,wind_gusts_10m,precipitation,weather_code,pressure_msl&wind_speed_unit=kn"
                 % (",".join(str(p[0]) for p in pts), ",".join(str(p[1]) for p in pts)), timeout=30)
    if not isinstance(d, list) or len(d) != len(pts):
        raise ValueError("unexpected grid reply")
    out = []
    for (la, lo), cell in zip(pts, d):
        c = cell.get("current") or {}
        if c.get("wind_speed_10m") is None:
            continue
        out.append({"lat": la, "lon": lo, "kt": c["wind_speed_10m"], "dir": c.get("wind_direction_10m"),
                    "gust": c.get("wind_gusts_10m") or c["wind_speed_10m"], "rain": c.get("precipitation") or 0,
                    "code": c.get("weather_code"), "hpa": c.get("pressure_msl"), "t": ts(c.get("time"))})
    return out


def grid():
    # Open-Meteo counts each grid point as a call (free tier: 10,000 a day). 240 points an hour is 5,760.
    return cached("wx_grid", 3600, _grid) or []


_GDACS_KIND = {"TC": "Tropical cyclone", "FL": "Flood", "VO": "Volcano"}


def _gdacs():
    d = get_json("https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC,FL,VO"
                 "&alertlevel=Green;Orange;Red&fromDate=%s&toDate=%s"
                 % ((date.today() - timedelta(days=5)).isoformat(), date.today().isoformat()), timeout=25)
    out = []
    for f in d.get("features", []):
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        if g.get("type") != "Point" or str(p.get("iscurrent")).lower() != "true":
            continue
        sev = p.get("severitydata") or {}
        out.append({"type": p.get("eventtype"), "id": p.get("eventid"), "name": p.get("name"),
                    "alert": (p.get("alertlevel") or "Green").lower(), "lon": g["coordinates"][0], "lat": g["coordinates"][1],
                    "severity": sev.get("severity") or 0, "severity_text": (sev.get("severitytext") or "").strip(),
                    "t": ts(p.get("todate")) or now(), "url": (p.get("url") or {}).get("report"),
                    "country": p.get("country")})
    return out


def gdacs():
    return cached("gdacs", 1800, _gdacs) or []


def _hazard(kind, name, lat, lon, radius, danger, detail, src, **kw):
    return dict({"kind": "weather", "hazard": kind, "title": name, "lat": lat, "lon": lon, "radius_km": radius,
                 "danger": danger, "detail": detail, "src": src, "conf": "confirmed", "t": now()}, **kw)


def hazards(events=None, cells=None):
    """Everything worth a ring on the globe, most dangerous first."""
    events = gdacs() if events is None else events
    cells = grid() if cells is None else cells
    out = []
    for e in events:
        k = e["type"]
        if k == "TC":
            kmh = e["severity"]
            danger = "high" if kmh >= 118 else "moderate" if kmh >= 63 else "low"
            radius = 350 if kmh >= 118 else 250
            to = "Ships must route around it. Aircraft below about 25,000 ft too; airliners overfly or divert."
        elif k == "FL":
            danger = {"red": "high", "orange": "moderate"}.get(e["alert"], "low")
            radius, to = 120, "People, roads and supply on the ground. Not a danger to aircraft in flight or ships at sea."
        elif k == "VO":
            danger = {"red": "high", "orange": "high"}.get(e["alert"], "moderate")
            radius, to = 150, "Aircraft: volcanic ash stops jet engines, so airspace downwind may close. People nearby."
        else:
            continue
        out.append(_hazard(k, e["name"], e["lat"], e["lon"], radius, danger,
                           (e["severity_text"] if e["severity"] else "") or "%s, GDACS alert %s" % (_GDACS_KIND[k], e["alert"]), "GDACS", id="wx:%s%s" % (k, e["id"]),
                           gdacs_alert=e["alert"], dangerous_to=to, url=e.get("url"), t=e["t"], label=_GDACS_KIND[k]))
    near_tc = [h for h in out if h["hazard"] == "TC"]
    for c in cells:
        if c["gust"] < STORM:
            continue
        if any(haversine_km(c["lat"], c["lon"], h["lat"], h["lon"]) < 800 for h in near_tc):
            continue   # the cyclone already has its own ring
        hur = c["gust"] >= HURRICANE
        out.append(_hazard("WIND", ("Hurricane-force" if hur else "Storm-force") + " wind", c["lat"], c["lon"], 500,
                           "high" if hur else "moderate",
                           "Gusts %d kt, wind %d kt from %d°, %s, %s hPa" % (c["gust"], c["kt"], c.get("dir") or 0,
                                                                              WMO.get(c.get("code"), "weather unknown").lower(),
                                                                              "%d" % c["hpa"] if c.get("hpa") else "?"),
                           "Open-Meteo", id="wx:W%d_%d" % (c["lat"], c["lon"]), label="Wind",
                           dangerous_to="Ships and small craft; helicopters and low-flying aircraft. "
                                        "High-altitude jets are above it.",
                           approx=True))
    order = {"high": 0, "moderate": 1, "low": 2}
    out.sort(key=lambda h: (order[h["danger"]], -h["radius_km"]))
    return out


def exposure(h, aircraft=(), naval=(), ships=()):
    """What Vantage is tracking that sits inside this hazard's radius."""
    def inside(lat, lon):
        return haversine_km(h["lat"], h["lon"], lat, lon) <= h["radius_km"]
    exp = []
    if h["hazard"] in ("TC", "WIND", "VO"):
        ceiling = 25000 if h["hazard"] == "TC" else 60000 if h["hazard"] == "VO" else 10000
        ac = [a for a in aircraft if inside(a["lat"], a["lon"])]
        low = [a for a in ac if a.get("alt_ft") is not None and a["alt_ft"] <= ceiling]
        if low:
            exp.append({"what": "aircraft", "n": len(low), "at_risk": True,
                        "text": "%d military aircraft inside it at or below %s ft (%s)"
                                % (len(low), "{:,}".format(ceiling),
                                   ", ".join(sorted({a.get("type") or "unknown type" for a in low}))[:80])})
        if len(ac) > len(low):
            exp.append({"what": "aircraft", "n": len(ac) - len(low), "at_risk": False,
                        "text": "%d more above it or with no altitude reported" % (len(ac) - len(low))})
    if h["hazard"] in ("TC", "WIND"):
        for s in naval:
            if inside(s["lat"], s["lon"]):
                exp.append({"what": "naval", "n": 1, "at_risk": True,
                            "text": "%s, reported in %s (region-level, may be days old)" % (s["name"], s["where"])})
        n = sum(1 for s in ships if inside(s["lat"], s["lon"]))
        if n:
            exp.append({"what": "ships", "n": n, "at_risk": True, "text": "%d ships heard by your receiver" % n})
        for name, la, lo in CHOKEPOINTS:
            if inside(la, lo):
                exp.append({"what": "chokepoint", "n": 1, "at_risk": True, "text": name + " shipping lane"})
    return exp


def picture(aircraft=(), naval=(), ships=()):
    cells = grid()
    hz = hazards(cells=cells)
    for h in hz:
        h["exposed"] = exposure(h, aircraft, naval, ships)
        h["at_risk"] = sum(e["n"] for e in h["exposed"] if e["at_risk"])
    return {"grid": cells, "hazards": hz,
            "legend": {"gale_kt": GALE, "storm_kt": STORM, "hurricane_kt": HURRICANE}}
