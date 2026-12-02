"""Vantage layers added Dec 2, 2026, after a look at Sentinel (sentinel.axonia.us): free feeds it uses that Vantage
didn't read yet. Each returns plain dicts with lat/lon, like feeds.py, and is cached (core.cached) so a feed that is
down keeps its last good answer and shows up as down on the Sources tab.

    gpsjam()       GPS interference: aircraft reporting poor navigation accuracy, per H3 cell (gpsjam.org, daily)
    launches()     upcoming and just-flown rocket launches (Launch Library 2, The Space Devs)
    cables()       undersea cable routes (TeleGeography's Submarine Cable Map), simplified for the globe
    chokepoints()  ships through the canals and straits each day against their own recent normal (IMF PortWatch)
    advisories()   US State Department travel advisories at Level 3 and 4, and which ones were just raised
    fires()        satellite fire detections (NASA FIRMS), only with the owner's free NASA_FIRMS_KEY

What these can't say, in each item's note: jamming is inferred from what aircraft report (no aircraft, no reading);
PortWatch counts are AIS-based and run days behind; a cable route is where it was laid, not whether it works.
"""
import csv
import gzip
import io
import os
import re
import time
import xml.etree.ElementTree as ET

import h3lite
import world
from core import cached, get_json, get_text, http_get, now, region_of, store
from core import ts as _ts

UA_JSON = {"Accept": "application/json"}


def _maybe_gunzip(body):
    return gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body


# ---- GPS interference (gpsjam.org) ----
JAM_MIN_AIRCRAFT = 5      # fewer aircraft than this in a cell says nothing either way
JAM_BAD_SHARE = 0.10      # gpsjam.org's own red line: over 10% of aircraft with poor navigation accuracy


def parse_gpsjam(text, day_ts=None):
    """gpsjam.org's daily CSV (hex,count_good_aircraft,count_bad_aircraft) -> the cells over the red line."""
    out = []
    for row in csv.DictReader(io.StringIO(text)):
        try:
            good, bad = int(row["count_good_aircraft"]), int(row["count_bad_aircraft"])
        except (KeyError, ValueError):
            continue
        n = good + bad
        if n < JAM_MIN_AIRCRAFT or bad / n <= JAM_BAD_SHARE:
            continue
        p = h3lite.center(row.get("hex") or "")
        if not p:
            continue
        share = bad / n
        out.append({"id": "gps:" + row["hex"], "kind": "gpsjam", "lat": round(p[0], 3), "lon": round(p[1], 3),
                    "share": round(share, 3), "bad": bad, "aircraft": n, "t": day_ts, "region": region_of(p[0], p[1]),
                    "conf": "inferred", "src": "gpsjam.org", "url": "https://gpsjam.org/",
                    "title": "GPS interference: %d of %d aircraft (%d%%)" % (bad, n, round(100 * share)),
                    "note": "Inferred from aircraft that report poor navigation accuracy over a whole day. It can be "
                            "jamming or spoofing; it can't say who, or whether it is still going on."})
    out.sort(key=lambda c: (-c["bad"], -c["share"]))
    return out[:900]


def _gpsjam():
    manifest = get_text("https://gpsjam.org/data/manifest.csv")
    days = [ln.split(",")[0] for ln in manifest.strip().splitlines()[1:] if re.match(r"\d{4}-\d\d-\d\d,", ln)]
    if not days:
        raise ValueError("gpsjam manifest had no days")
    day = max(days)
    body = _maybe_gunzip(http_get("https://gpsjam.org/data/%s-h3_4.csv" % day, timeout=40))
    cells = parse_gpsjam(body.decode("utf-8", "replace"), _ts(day + "T12:00:00Z"))
    by_region = {}
    for c in cells:
        if c["region"]:
            by_region[c["region"]] = by_region.get(c["region"], 0) + 1
    return {"day": day, "cells": cells, "by_region": by_region}


def gpsjam():
    return cached("gpsjam", 6 * 3600, _gpsjam) or {"day": None, "cells": [], "by_region": {}}


# ---- rocket launches (Launch Library 2; the free tier allows 15 calls an hour, so once an hour) ----
def parse_launches(d):
    out = []
    for r in d.get("results") or []:
        pad = r.get("pad") or {}
        try:
            lat, lon = float(pad.get("latitude")), float(pad.get("longitude"))
        except (TypeError, ValueError):
            continue
        mission = r.get("mission") or {}
        status = r.get("status") or {}
        out.append({"id": "launch:" + str(r.get("id")), "kind": "launch", "lat": lat, "lon": lon,
                    "t": _ts(r.get("net") or ""), "title": r.get("name") or "Launch",
                    "status": status.get("abbrev") or status.get("name"), "status_note": status.get("description"),
                    "provider": (r.get("launch_service_provider") or {}).get("name"),
                    "mission": mission.get("type"), "orbit": (mission.get("orbit") or {}).get("abbrev"),
                    "pad": pad.get("name"), "where": (pad.get("location") or {}).get("name"),
                    "conf": "confirmed" if status.get("abbrev") in ("Success", "Failure", "Partial Failure") else "reported",
                    "src": "Launch Library 2", "url": "https://thespacedevs.com/llapi"})
    return out


def _launches():
    up = parse_launches(get_json("https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=12", headers=UA_JSON, timeout=30))
    return sorted(up, key=lambda x: x["t"] or 0)


def launches():
    return cached("launches", 3600, _launches) or []


# ---- undersea cables (TeleGeography): routes change rarely, so once a day, simplified ----
def simplify_cables(geo, step=0.1):
    out = []
    for f in geo.get("features") or []:
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        lines = g.get("coordinates") or []
        if g.get("type") == "LineString":
            lines = [lines]
        segs = []
        for line in lines:
            pts, last = [], None
            for pt in line:
                q = (round(pt[1] / step) * step, round(pt[0] / step) * step)
                if q != last:
                    pts.append([round(q[0], 1), round(q[1], 1)])
                    last = q
            if len(pts) >= 2:
                segs.append(pts)
        if segs:
            out.append({"id": p.get("id"), "name": p.get("name"), "color": p.get("color"), "segs": segs})
    return out


def _cables():
    return {"t": now(), "src": "TeleGeography Submarine Cable Map", "url": "https://www.submarinecablemap.com/",
            "note": "Where each cable was laid, not whether it is working today.",
            "cables": simplify_cables(get_json("https://www.submarinecablemap.com/api/v3/cable/cable-geo.json", timeout=40))}


def cables():
    return cached("cables", 86400, _cables) or {"cables": []}


# ---- canals and straits (IMF PortWatch): today's transits against the 30 days before ----
_PW = "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/%s/FeatureServer/0/query?"
CHOKE_LOW, CHOKE_HIGH = 0.6, 1.5   # a day under 60% or over 150% of its own normal is worth a look
CHOKE_MIN_NORMAL = 5               # a strait with fewer ships than this on a normal day swings too much to judge


def chokepoint_status(rows, places):
    """rows: PortWatch daily rows; places: {portid: (name, lat, lon)} -> one item per chokepoint."""
    by = {}
    for a in rows:
        if a.get("portid") in places and a.get("n_total") is not None and a.get("date"):
            by.setdefault(a["portid"], []).append(a)
    out = []
    for pid, rs in by.items():
        rs.sort(key=lambda a: a["date"])
        last, prior = rs[-1], [a["n_total"] for a in rs[-31:-1]]
        normal = sum(prior) / len(prior) if len(prior) >= 7 else None
        ratio = (last["n_total"] / normal) if normal else None
        name, lat, lon = places[pid]
        if ratio is None or normal < CHOKE_MIN_NORMAL:
            state = "unknown"
        else:
            state = "low" if ratio < CHOKE_LOW else "high" if ratio > CHOKE_HIGH else "normal"
        out.append({"id": "choke:" + pid, "kind": "chokepoint", "lat": lat, "lon": lon, "title": name,
                    "date": last["date"], "ships": last["n_total"], "tankers": last.get("n_tanker"),
                    "normal": round(normal, 1) if normal else None, "ratio": round(ratio, 2) if ratio else None,
                    "state": state, "conf": "confirmed", "src": "IMF PortWatch", "url": "https://portwatch.imf.org/",
                    "note": ("Ships counted from AIS on %s, against the %d days before. PortWatch runs a few days behind."
                             % (last["date"], len(prior))) +
                            (" A sudden drop can be a real closure or a gap in AIS reception; the count alone can't tell which."
                             if state == "low" else "")})
    out.sort(key=lambda c: (c["state"] == "normal", c["state"] == "unknown", c["title"]))
    return out


def _choke_places():
    d = get_json(_PW % "PortWatch_chokepoints_database" + "where=1%3D1&outFields=portid,portname,lat,lon&returnGeometry=false&f=json", timeout=30)
    return {f["attributes"]["portid"]: (f["attributes"]["portname"], f["attributes"]["lat"], f["attributes"]["lon"])
            for f in d.get("features") or [] if f.get("attributes", {}).get("lat") is not None}


def _chokepoints():
    places = cached("choke_places", 7 * 86400, _choke_places) or {}
    since = time.strftime("%Y-%m-%d", time.gmtime(now() - 45 * 86400))
    d = get_json(_PW % "Daily_Chokepoints_Data" + "where=date%%3E%%3D'%s'&outFields=date,portid,n_total,n_tanker"
                 "&resultRecordCount=2000&f=json" % since, timeout=30)
    return chokepoint_status([f.get("attributes") or {} for f in d.get("features") or []], places)


def chokepoints():
    return cached("chokepoints", 6 * 3600, _chokepoints) or []


# ---- travel advisories (US State Department) ----
def parse_advisories(xml_text, before=None):
    """The RSS -> Level 3 and 4 countries, each marked `raised` if its level went up since `before` ({name: level})."""
    before = before or {}
    out, levels = [], {}
    for it in ET.fromstring(xml_text.encode("utf-8")).iter("item"):
        title = (it.findtext("title") or "").strip()
        m = re.match(r"(.+?) - Level (\d)", title)
        if not m:
            continue
        name, level = m.group(1).strip(), int(m.group(2))
        levels[name] = level
        if level < 3:
            continue
        ll = world.CENTROID.get(name) or world.CENTROID.get({"Burma": "Myanmar", "Gaza": "Palestine"}.get(name, ""))
        out.append({"id": "adv:" + name, "kind": "advisory", "country": name, "level": level,
                    "lat": ll[0] if ll else None, "lon": ll[1] if ll else None,
                    "title": title, "t": _ts(it.findtext("pubDate") or ""), "url": it.findtext("link"),
                    "raised": bool(before.get(name) and level > before[name]),
                    "conf": "confirmed", "src": "US State Department",
                    "note": "The US government's advice to its own citizens. It reflects US relations as well as risk."})
    out.sort(key=lambda a: (-a["raised"], -a["level"], a["country"]))
    return out, levels


def _advisories():
    before = store().get("adv_levels") or {}
    items, levels = parse_advisories(get_text("https://travel.state.gov/_res/rss/TAsTWs.xml", timeout=30), before)
    store().set("adv_levels", levels)
    return items


def advisories():
    return cached("advisories", 6 * 3600, _advisories) or []


# ---- fires (NASA FIRMS; needs the owner's free MAP_KEY in NASA_FIRMS_KEY) ----
def parse_firms(text, limit=400):
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        try:
            lat, lon, frp = float(r["latitude"]), float(r["longitude"]), float(r.get("frp") or 0)
        except (KeyError, ValueError):
            continue
        if (r.get("confidence") or "").lower() in ("l", "low"):
            continue
        out.append({"id": "fire:%.3f,%.3f" % (lat, lon), "kind": "fire", "lat": lat, "lon": lon, "frp": frp,
                    "t": _ts("%sT%s:%sZ" % (r.get("acq_date", ""), (r.get("acq_time") or "0000").zfill(4)[:2],
                                            (r.get("acq_time") or "0000").zfill(4)[2:])),
                    "conf": "confirmed", "src": "NASA FIRMS", "url": "https://firms.modaps.eosdis.nasa.gov/map/",
                    "note": "A heat source seen from orbit: wildfire, farm burning, a flare stack or an explosion alike."})
    out.sort(key=lambda f: -f["frp"])
    return out[:limit]


def _fires():
    key = os.environ.get("NASA_FIRMS_KEY")
    if not key:
        return None
    return parse_firms(get_text("https://firms.modaps.eosdis.nasa.gov/api/area/csv/%s/VIIRS_SNPP_NRT/world/1" % key, timeout=60))


def fires():
    """None when there's no key (the layer says so instead of looking empty).
    NOT TESTED against the live API: written from NASA's documentation and checked only with a made-up reply."""
    if not os.environ.get("NASA_FIRMS_KEY"):
        return None
    return cached("fires", 3 * 3600, _fires) or []
