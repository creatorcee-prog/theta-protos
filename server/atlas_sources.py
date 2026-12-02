"""Where the Atlas's numbers come from (server/atlas.py). All public, all US government, all cached.

    census()      the American Community Survey 5-year tables, through the Census API with CENSUS_API_KEY (free:
                  https://api.census.gov/data/key_signup.html). The newest year that answers is used.
    growth()      the Census population estimates for every place, 2020 and the latest year (a public CSV, no key)
    risk()        FEMA's National Risk Index for every county (FEMA's public map service, no key)
    climate()     NOAA's 1991-2020 normals at the nearest station that has them (public CSVs, no key)
    places_ref()  every Census place, county and normals station, from the files tools/build_atlas.py made

Cached in settings "atlas:<what>" with the time read, so a page or a lens costs one Census call a month at most.
The key is sent in the query string, as the Census API requires, and never logged or put in an error.
"""
import csv
import gzip
import io
import json
import math
import os
import time
import urllib.error
import urllib.parse
import urllib.request

from . import db

UA = "theta-protos atlas (personal assistant; public data)"
YEARS = (2025, 2024)            # the newest ACS 5-year release first; 2025 arrives in December 2026
MONTH = 30 * 86400
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "atlas_data")


class SourceError(Exception):
    """A source didn't answer, or answered nonsense. The message is safe to show (no key in it)."""


def http(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            if body[:2] == b"\x1f\x8b":
                body = gzip.decompress(body)
            return body, r.geturl()
    except urllib.error.HTTPError as e:
        raise SourceError("HTTP %s from %s" % (e.code, urllib.parse.urlsplit(url).netloc)) from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise SourceError("%s didn't answer (%s)" % (urllib.parse.urlsplit(url).netloc, type(e).__name__)) from None


def cached(key, ttl, fn):
    """fn() at most once per ttl; a failure keeps the last good answer when there is one."""
    got = db.get_setting("atlas:" + key)
    if isinstance(got, dict) and time.time() - got.get("t", 0) < ttl:
        return got["v"]
    try:
        v = fn()
    except SourceError:
        if isinstance(got, dict) and "v" in got:
            return got["v"]
        raise
    db.set_setting("atlas:" + key, {"t": time.time(), "v": v})
    return v


# ---- the Census API ----
def census_key():
    return os.environ.get("CENSUS_API_KEY", "").strip()


def _census_get(year, variables, geo_for, geo_in=None):
    key = census_key()
    if not key:
        raise SourceError("Census data isn't set up on this server (CENSUS_API_KEY).")
    q = {"get": ",".join(variables), "for": geo_for, "key": key}
    if geo_in:
        q["in"] = geo_in
    body, final = http("https://api.census.gov/data/%d/acs/acs5?%s" % (year, urllib.parse.urlencode(q, safe=":,*")), timeout=40)
    if "missing_key" in final or "invalid_key" in final or body.lstrip()[:1] == b"<":
        raise SourceError("The Census API turned the key down.")
    rows = json.loads(body.decode("utf-8"))
    head = rows[0]
    return [dict(zip(head, r)) for r in rows[1:]]


def acs_year():
    """The newest ACS 5-year release the API has (checked once a day)."""
    def find():
        for y in YEARS:
            try:
                _census_get(y, ["NAME"], "us:1")
                return y
            except SourceError as e:
                if "key" in str(e) or "set up" in str(e):
                    raise
        raise SourceError("The Census API has none of the years Theta knows (%s)." % ", ".join(map(str, YEARS)))
    return cached("acs_year", 86400, find)


def census(variables, geo_for, geo_in=None, ttl=MONTH):
    """Rows of the newest ACS 5-year for these variables (split into calls of 48, joined back on geography)."""
    year = acs_year()
    variables = list(dict.fromkeys(variables))
    key = "acs:%d:%s:%s:%s" % (year, geo_for, geo_in or "", ",".join(sorted(variables)))
    if len(key) > 180:
        import hashlib
        key = "acs:%d:%s:%s:%s" % (year, geo_for, geo_in or "", hashlib.sha1(key.encode()).hexdigest()[:16])

    def fetch():
        out = {}
        for i in range(0, len(variables), 48):
            for r in _census_get(year, variables[i:i + 48], geo_for, geo_in):
                geo = tuple(r[k] for k in ("state", "county", "place", "us") if k in r)
                out.setdefault(geo, {}).update(r)
        return list(out.values())
    return cached(key, ttl, fetch)


# ---- population growth (Census population estimates; one CSV for every place) ----
def growth():
    """{place geoid: [estimate 2020, latest, latest year]}"""
    def fetch():
        body, _ = http("https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024.csv", timeout=90)
        out = {}
        for r in csv.DictReader(io.StringIO(body.decode("latin-1"))):
            if r.get("SUMLEV") == "162":
                try:
                    out[r["STATE"] + r["PLACE"]] = [int(r["POPESTIMATE2020"]), int(r["POPESTIMATE2024"]), 2024]
                except (KeyError, ValueError):
                    pass
        if len(out) < 10000:
            raise SourceError("The population estimates file looked wrong.")
        return out
    return cached("growth", MONTH, fetch)


# ---- natural hazards (FEMA National Risk Index, by county) ----
_NRI = "https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Counties/FeatureServer/0/query?"
HAZARDS = (("Heat wave", "HWAV"), ("Wildfire", "WFIR"), ("Earthquake", "ERQK"), ("Flooding", "IFLD"), ("Coastal flooding", "CFLD"),
           ("Hurricane", "HRCN"), ("Tornado", "TRND"), ("Drought", "DRGT"), ("Hail", "HAIL"), ("Strong wind", "SWND"),
           ("Winter weather", "WNTW"), ("Cold wave", "CWAV"), ("Lightning", "LTNG"), ("Landslide", "LNDS"))


def risk():
    """{county fips: {score, rating, resilience, hazards: [[name, rating], ...]}} for every county."""
    fields = ["STCOFIPS", "RISK_SCORE", "RISK_RATNG", "RESL_RATNG"] + [c + "_RISKR" for _n, c in HAZARDS]

    def fetch():
        out, offset = {}, 0
        while True:
            q = urllib.parse.urlencode({"where": "1=1", "outFields": ",".join(fields), "returnGeometry": "false",
                                        "resultOffset": offset, "resultRecordCount": 2000, "f": "json"})
            d = json.loads(http(_NRI + q, timeout=60)[0].decode("utf-8"))
            feats = d.get("features") or []
            for f in feats:
                a = f.get("attributes") or {}
                if a.get("STCOFIPS"):
                    out[a["STCOFIPS"]] = {"score": a.get("RISK_SCORE"), "rating": a.get("RISK_RATNG"),
                                          "resilience": a.get("RESL_RATNG"),
                                          "hazards": [[n, a.get(c + "_RISKR")] for n, c in HAZARDS]}
            if not feats or not d.get("exceededTransferLimit"):
                break
            offset += len(feats)
        if len(out) < 3000:
            raise SourceError("FEMA's risk index came back short (%d counties)." % len(out))
        return out
    return cached("risk", MONTH, fetch)


# ---- climate (NOAA 1991-2020 normals) ----
def _num(row, k):
    v = (row.get(k) or "").strip()
    try:
        f = float(v)
    except ValueError:
        return None
    return None if f <= -6666 else f


def _station_normals(sid):
    def fetch():
        a = list(csv.DictReader(io.StringIO(http("https://www.ncei.noaa.gov/data/normals-annualseasonal/1991-2020/access/%s.csv" % sid)[0].decode("utf-8", "replace"))))
        m = list(csv.DictReader(io.StringIO(http("https://www.ncei.noaa.gov/data/normals-monthly/1991-2020/access/%s.csv" % sid)[0].decode("utf-8", "replace"))))
        if not a:
            return None
        a = a[0]
        mon = {int(r["month"]): r for r in m if (r.get("month") or "").strip().isdigit()}
        out = {"station": sid, "name": a.get("NAME"), "elev_ft": round(float(a.get("ELEVATION") or 0) * 3.281),
               "tavg": _num(a, "ANN-TAVG-NORMAL"), "prcp": _num(a, "ANN-PRCP-NORMAL"), "snow": _num(a, "ANN-SNOW-NORMAL"),
               "days100": _num(a, "ANN-TMAX-AVGNDS-GRTH100"), "days90": _num(a, "ANN-TMAX-AVGNDS-GRTH090"),
               "days32": _num(a, "ANN-TMIN-AVGNDS-LSTH032"),
               "jul_hi": _num(mon.get(7, {}), "MLY-TMAX-NORMAL"), "jan_lo": _num(mon.get(1, {}), "MLY-TMIN-NORMAL")}
        return out if out["tavg"] is not None else None
    return cached("noaa:" + sid, 365 * 86400, fetch)


def climate(lat, lon):
    """Normals at the nearest station with temperatures (tries the 4 nearest), with its distance in miles."""
    near = sorted(places_ref()["stations"], key=lambda s: miles(lat, lon, s[1], s[2]))[:4]
    for s in near:
        try:
            c = _station_normals(s[0])
        except SourceError:
            continue
        if c:
            return dict(c, miles=round(miles(lat, lon, s[1], s[2]), 1))
    return None


# ---- reference files ----
_REF = {}


def places_ref():
    if not _REF:
        def rows(name):
            with gzip.open(os.path.join(HERE, name), "rt", encoding="utf-8") as f:
                return [ln.rstrip("\n").split("\t") for ln in f]
        _REF["places"] = {r[0]: {"id": r[0], "name": r[1], "state": r[2], "lat": float(r[3]), "lon": float(r[4]),
                                 "land_km2": float(r[5]), "county": r[6] or None} for r in rows("places.tsv.gz")}
        _REF["counties"] = {r[0]: {"fips": r[0], "name": r[1], "state": r[2], "land_km2": float(r[3])} for r in rows("counties.tsv.gz")}
        _REF["stations"] = [(r[0], float(r[1]), float(r[2])) for r in rows("stations.tsv.gz")]
    return _REF


def miles(a_lat, a_lon, b_lat, b_lon):
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b_lon - a_lon) / 2) ** 2
    return 3958.8 * 2 * math.asin(min(1.0, math.sqrt(h)))
