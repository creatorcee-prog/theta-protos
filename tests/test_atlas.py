"""Atlas (server/atlas.py, atlas_sources.py, settlement.py): US places side by side and the map by one number.

No network: the Census API, the population estimates, FEMA and NOAA are faked. The Census rows are the real ACS
2020-2024 5-year values for St. George, Cedar City, Las Vegas and the US (tests/fixtures/atlas_acs.json, from the
Census Bureau's public summary files), so the settlement types are checked on the owner's own examples: St. George and
Las Vegas are resort cities, Cedar City a college town."""
import json, os, sys, tempfile, urllib.parse
sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), CENSUS_API_KEY="test-key")
from server import atlas, atlas_sources as src, db, settlement


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
ACS = json.load(open(os.path.join(HERE, "fixtures", "atlas_acs.json")))
GEO = {("49", "65330"): "1600000US4965330", ("49", "11320"): "1600000US4911320", ("32", "40000"): "1600000US3240000"}
CALLS = []


def fake_http(url, timeout=25):
    CALLS.append(url)
    u = urllib.parse.urlsplit(url)
    q = dict(urllib.parse.parse_qsl(u.query))
    if u.netloc == "api.census.gov":
        if q.get("key") != "test-key":
            return b"<html>missing key</html>", "https://api.census.gov/data/missing_key.html"
        if "/2025/" in u.path:
            raise src.SourceError("HTTP 404 from api.census.gov")
        vs = q["get"].split(",")
        if q["for"] == "us:1":
            rows = [[ACS["0100000US"].get(v, "NAME" if v == "NAME" else None) for v in vs] + ["1"]]
            return json.dumps([vs + ["us"]] + rows).encode(), url
        if q["for"].startswith("place:"):
            g = GEO[(q["in"].split(":")[1], q["for"].split(":")[1])]
            return json.dumps([vs + ["state", "place"], [ACS[g].get(v) for v in vs] + [q["in"][6:], q["for"][6:]]]).encode(), url
        if q["for"] == "county:*":   # three counties, valued from the three cities, to exercise the lens math
            rows = [[ACS[g].get(v) for v in vs] + [st, co] for g, st, co in
                    (("1600000US4965330", "49", "053"), ("1600000US4911320", "49", "021"), ("1600000US3240000", "32", "003"))]
            return json.dumps([vs + ["state", "county"]] + rows).encode(), url
    if "sub-est2024" in url:
        lines = ["SUMLEV,STATE,COUNTY,PLACE,NAME,POPESTIMATE2020,POPESTIMATE2024"]
        lines += ["162,49,000,65330,St. George city,96050,106288", "162,49,000,11320,Cedar City city,35473,40885",
                  "162,32,000,40000,Las Vegas city,647763,678922", "162,35,000,39940,Las Vegas city,13000,12900"]
        lines += ["162,01,000,%05d,Filler,%d,%d" % (i, 100, 101) for i in range(10000)]
        return "\n".join(lines).encode(), url
    if "National_Risk_Index" in url:
        feats = [{"attributes": dict({"STCOFIPS": "%05d" % i, "RISK_SCORE": i / 40.0, "RISK_RATNG": "Relatively Low",
                                       "RESL_RATNG": "Relatively Moderate"}, **{c + "_RISKR": "Very Low" for _n, c in src.HAZARDS})}
                 for i in range(3100)]
        feats += [{"attributes": dict({"STCOFIPS": f, "RISK_SCORE": s, "RISK_RATNG": r, "RESL_RATNG": "Relatively High"},
                                      **{c + "_RISKR": "Relatively Low" for _n, c in src.HAZARDS})}
                  for f, s, r in (("49053", 80.1, "Relatively Moderate"), ("49021", 40.2, "Relatively Low"))]
        feats += [{"attributes": dict({"STCOFIPS": "32003", "RISK_SCORE": 99.55, "RISK_RATNG": "Very High", "RESL_RATNG": "Very Low"},
                                      **{c + "_RISKR": "Very High" if c == "HWAV" else "Relatively Low" for _n, c in src.HAZARDS})}]
        return json.dumps({"features": feats}).encode(), url
    if "normals-annualseasonal" in url:
        sid = url.rsplit("/", 1)[1][:-4]
        return ('"STATION","NAME","ELEVATION","ANN-TAVG-NORMAL","ANN-PRCP-NORMAL","ANN-SNOW-NORMAL","ANN-TMAX-AVGNDS-GRTH100","ANN-TMAX-AVGNDS-GRTH090","ANN-TMIN-AVGNDS-LSTH032"\n'
                '"%s","TEST STATION","870.8"," 62.7"," 9.31"," -9999"," 63.1","127.9"," 62.5"\n' % sid).encode(), url
    if "normals-monthly" in url:
        return ('"STATION","month","MLY-TMAX-NORMAL","MLY-TMIN-NORMAL"\n"X","01"," 55.0"," 28.4"\n"X","07","101.9"," 70.0"\n').encode(), url
    raise src.SourceError("no fake for " + u.netloc)


src.http = fake_http

# ---- the reference files ----
ref = src.places_ref()
check("every Census place is in the reference file, with its county", len(ref["places"]) > 30000 and ref["places"]["4965330"]["county"] == "49053")
check("counties and NOAA stations are there too", len(ref["counties"]) > 3000 and len(ref["stations"]) > 10000)
check("search ignores periods and 'Saint'", atlas.search("saint george, ut")[0]["id"] == "4965330" and atlas.search("st geo, u")[0]["id"] == "4965330")
check("resolve takes a name or an id", atlas.resolve("Cedar City, UT") == "4911320" and atlas.resolve("3240000") == "3240000")
check("a name that matches nothing resolves to None", atlas.resolve("Qqqzzz") is None)

# ---- settlement types, on the owner's own examples ----
us = ACS["0100000US"]
t = {g: [x["type"] for x in settlement.classify(ACS[g], us)] for g in GEO.values()}
check("St. George is a resort city", t["1600000US4965330"][0] == "Resort city", t["1600000US4965330"])
check("Las Vegas is a resort city", t["1600000US3240000"][0] == "Resort city", t["1600000US3240000"])
check("Cedar City is a college town", t["1600000US4911320"][0] == "College town", t["1600000US4911320"])
why = settlement.classify(ACS["1600000US4965330"], us)[0]["why"]
check("a type says why, with the US to compare", "vacation homes" in why and "US:" in why, why)
check("size classes", [settlement.size_class(p) for p in (2_000_000, 660_000, 100_000, 38_000, 5_000, 900)] ==
      ["Major city", "Large city", "City", "Small city", "Town", "Village"])
blank = settlement.classify({}, us)
check("a place with no numbers is 'Mixed economy', not a crash", blank[0]["type"] == "Mixed economy")

# ---- a profile ----
p = atlas.profile("4965330")
check("the newest year the Census API has is used (2025 isn't out, so 2024)", p["acs_year"] == 2024)
check("income with its margin of error, straight from the Census", p["acs"]["income"] == [76508.0, 4339.0], p["acs"]["income"])
check("a share with its approximate margin", abs(p["acs"]["poverty"][0] - 0.1137) < 0.001 and 0.005 < p["acs"]["poverty"][1] < 0.03, p["acs"]["poverty"])
check("commute is minutes, worked out from total travel time", 15 < p["acs"]["commute"][0] < 30, p["acs"]["commute"])
check("growth since 2020 from the population estimates", p["growth"] == {"from": 96050, "to": 106288, "year": 2024})
check("its county and FEMA's ratings", p["county"]["fips"] == "49053" and p["risk"] is not None)
check("climate from the nearest NOAA station, with the distance", p["climate"]["jul_hi"] == 101.9 and p["climate"]["snow"] is None and p["climate"]["miles"] < 10, p["climate"])
check("type and size", p["types"][0]["type"] == "Resort city" and p["size"] == "City")
check("no home set: no distance", p["miles_from_you"] is None)
db.set_setting("places", [{"id": "h", "kind": "home", "label": "Home", "lat": 37.1752, "lon": -113.2899}])
c = atlas.compare(["4965330", "4911320", "3240000", "4965330"])
check("compare: each place once, in order", [x["id"] for x in c["places"]] == ["4965330", "4911320", "3240000"])
check("compare: the US for reference and where you live", c["us"]["income"][0] == 80734.0 and c["you"]["lat"] == 37.1752)
check("compare: miles from home", 10 < c["places"][0]["miles_from_you"] < 25 and c["places"][2]["miles_from_you"] > 100, [x["miles_from_you"] for x in c["places"]])
lv = next(x for x in c["places"] if x["id"] == "3240000")
check("Las Vegas: Clark County's very high hazard rating", lv["risk"]["rating"] == "Very High")
n = len(CALLS)
atlas.profile("4965330")
check("a second look costs no calls (cached a month)", len(CALLS) == n, CALLS[n:])
check("the key is never in an error", "test-key" not in json.dumps(c))

# ---- lenses ----
L = atlas.lens("income")
check("a lens has a value per county", L["values"]["49053"] == 76508 and L["values"]["32003"] == 73877, L["values"])
check("a lens says its source and colors", "ACS 2024" in L["source"] and len(L["ramp"]) >= 3)
D = atlas.lens("density")
land = ref["counties"]["49053"]["land_km2"]
check("density is people per km2 of land", abs(D["values"]["49053"] - 101995 / land) < 0.01, (D["values"], land))
R = atlas.lens("risk")
check("hazard risk comes from FEMA, every county", R["values"]["32003"] == 99.55 and R["counties"] > 3000)
# (veterans: table B21001 isn't in the fixture, so that lens is empty here)
empty = [x["id"] for x in atlas.lens_list() if x["id"] != "veterans" and not atlas.lens(x["id"])["counties"]]
check("every lens in the list can be read", empty == [], empty)

# ---- the tool ----
out = atlas._t_compare({"places": ["St. George, UT", "Saint George", "Cedar City", "Nowhere Qqq"]}, {})
check("the tool: places, types, numbers and sources, in words", "St. George, UT: City, Resort city" in out and "College town" in out
      and "$76,508" in out and "Not found: Nowhere Qqq" in out and "margins of error" in out, out)
check("the tool is a read", atlas.TOOLS[0]["risk"] == "read")

# ---- no key: a plain message, not a crash ----
os.environ["CENSUS_API_KEY"] = ""
db.set_setting("atlas:acs_year", None)
try:
    src.acs_year()
    ok = False
except src.SourceError as e:
    ok = "isn't set up" in str(e)
check("no Census key: says so plainly", ok)
print("ok")
