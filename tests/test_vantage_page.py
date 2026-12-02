"""The Vantage page (server/vantage_page.py): the picture trimmed for a phone, cached; the drawer's level dot from the
last picture without asking Vantage again, grey when it isn't running or is old. No network: Vantage is faked."""
import os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
for k in ("VANTAGE_URL", "VANTAGE_DIR", "VANTAGE_BUNDLED", "RAILWAY_ENVIRONMENT"):
    os.environ.pop(k, None)
from server import db, vantage_page as vp, vantage as bridge


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
check("not running: the page says so", vp.page() == {"configured": False, "reason": "Vantage isn't running on this server."})
check("not running: the dot is grey", vp.level()["configured"] is False and not vp.level()["fresh"])
NOW = time.time()
S = {"t": NOW, "world": {"level": "yellow"}, "levels": [{"id": "yellow", "name": "Yellow"}], "feeds": {"ok": 20, "total": 29, "down": []},
     "quakes": [{"lat": 1, "lon": 2, "mag": m, "title": "M%s" % m, "t": NOW, "url": "https://x"} for m in [3.0] * 100 + [7.1]],
     "gpsjam": {"day": "2026-12-01", "cells": [{"lat": 55, "lon": 20, "share": 0.4, "bad": 40, "aircraft": 100}] * 600},
     "naval": {"title": "USNI", "ships": [{"lat": 1, "lon": 1, "name": "USS X", "hull": "DDG-1", "where": "Sea", "t": NOW, "note": "long"}]},
     "milair": {"ac": [{"lat": 37, "lon": -113, "flight": "RCH1", "type": "C17", "country": "United States", "secret": 1}]},
     "advisories": [{"lat": None, "lon": None, "country": "Gaza", "level": 4}, {"lat": 33, "lon": 65, "country": "Afghanistan", "level": 4}],
     "movers": [{"name": "a", "d1": 1}, {"name": "b", "d1": -9}],
     "weather": {"grid": [{"lat": 40, "lon": -110, "kt": 12.5, "rain": 0.2, "hpa": 1012, "code": 3}]},
     "advisory_levels": {"Canada": 1, "Iran": 4}, "attention": {"top": [{"name": "Russia", "now": 57}]}}
CALLS = []
bridge._vdir = lambda: "/fake"
vp._raw = lambda: (CALLS.append(1), S, {"items": [{"conf": "confirmed", "title": "News", "so_what": "Far away."}]}, [{"name": "BBC", "funding": "public"}])[1:]
p = vp.page(NOW)
check("the page: the level, the brief, the sources", p["configured"] and p["world"]["level"] == "yellow" and p["brief"][0]["title"] == "News" and p["sources"][0]["name"] == "BBC")
check("the biggest quakes first, at most 80", len(p["quakes"]) == 80 and p["quakes"][0]["mag"] == 7.1)
check("GPS cells capped at 450", len(p["gpsjam"]) == 450 and p["gpsjam_day"] == "2026-12-01")
check("only the fields the page draws", "note" not in p["naval"][0] and "secret" not in p["milair"][0])
check("advisories without a place are left off the map", [a["country"] for a in p["advisories"]] == ["Afghanistan"])
check("biggest market moves first", p["movers"][0]["name"] == "b")
L = p["lens"]
check("the lenses get the raw points: weather grid, every quake, GPS cells, each country's advisory and coverage",
      L["wx"] == [[40, -110, 12.5, 0.2, 1012]] and len(L["quakes"]) == 101 and len(L["gps"]) == 600 and L["advisory"] == {"Canada": 1, "Iran": 4}
      and L["news"] == {"Russia": 57}, {k: (v if not isinstance(v, list) else len(v)) for k, v in L.items()})
vp.page(NOW + 60)
check("cached 4 minutes: no second read", len(CALLS) == 1)
L = vp.level(NOW + 60)
check("the dot: the last level, fresh", L == {"configured": True, "level": "yellow", "t": NOW, "fresh": True}, L)
check("the dot greys after 3 hours without a look", vp.level(NOW + 4 * 3600)["fresh"] is False)
db.set_setting("vantage_state", {"at": NOW + 100, "src": "local", "s": {"world": {"level": "orange"}}})
check("the alerts' newer picture wins", vp.level(NOW + 120)["level"] == "orange")


def boom():
    raise RuntimeError("feeds down")


vp._raw = boom
p = vp.page(NOW + 1000)
check("Vantage down: the last picture, marked", p["world"]["level"] == "yellow" and "feeds down" in p["stale"])
print("all vantage page tests passed")
