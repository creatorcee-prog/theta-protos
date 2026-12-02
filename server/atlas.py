"""Atlas (owner, Dec 2): look up any US city or town, compare a few side by side, and color the map by one number at a
time (a "lens", after karpathy.ai/usaciv), to help decide where to live.

A place's profile: Census survey numbers with their 90% margins of error, growth since 2020, what kind of place it is
(server/settlement.py, with the reason), its county's natural-hazard ratings (FEMA) and the climate at the nearest
long-record weather station (NOAA). Sources and caching: server/atlas_sources.py.

    GET  /api/atlas/search?q=st geo          places by name: [{id, name, state, lat, lon}]
    GET  /api/atlas/place?id=4965330         one place's profile
    GET  /api/atlas/compare?ids=a,b,c        up to 6 profiles, the US for reference, and where you live
    GET  /api/atlas/list   POST {ids}        the places on the Atlas page (kept in setting "atlas_list")
    GET  /api/atlas/lenses                   what the map can be colored by
    GET  /api/atlas/lens?id=income           one lens: a value for every county (the page's dots carry their county)

What it can't say, on the page and in the tool: survey numbers for small towns have wide margins; a county's hazard
rating covers the whole county; the numbers describe a place, not whether someone would like living there.
"""
import math
import re

from . import atlas_sources as src
from . import db, settlement

MAX_COMPARE = 6
# key: (label, format, numerator lines, denominator line or None, lines taken off the denominator, higher is ...)
METRICS = {
    "pop": ("Population", "int", ["B01003_001"], None, [], "neutral"),
    "age": ("Median age", "years", ["B01002_001"], None, [], "neutral"),
    "income": ("Median household income", "usd", ["B19013_001"], None, [], "better"),
    "poverty": ("Below the poverty line", "pct", ["B17001_002"], "B17001_001", [], "worse"),
    "unemp": ("Unemployed", "pct", ["B23025_005"], "B23025_003", [], "worse"),
    "rent": ("Median rent, a month", "usd", ["B25064_001"], None, [], "neutral"),
    "home": ("Median home value", "usd", ["B25077_001"], None, [], "neutral"),
    "rent_burden": ("Renters paying 30%+ of income", "pct", ["B25070_007", "B25070_008", "B25070_009", "B25070_010"], "B25070_001", ["B25070_011"], "worse"),
    "own": ("Homes owned", "pct", ["B25003_002"], "B25003_001", [], "neutral"),
    "vacant": ("Homes empty", "pct", ["B25002_003"], "B25002_001", [], "neutral"),
    "commute": ("Average commute", "min", ["B08013_001"], "B08303_001", [], "worse"),
    "wfh": ("Work from home", "pct", ["B08301_021"], "B08301_001", [], "neutral"),
    "bachelors": ("Bachelor's degree or more", "pct", ["B15003_022", "B15003_023", "B15003_024", "B15003_025"], "B15003_001", [], "better"),
    "broadband": ("Home broadband", "pct", ["B28002_004"], "B28002_001", [], "better"),
    "uninsured": ("No health insurance", "pct", ["B27010_017", "B27010_033", "B27010_050", "B27010_066"], "B27010_001", [], "worse"),
    "white": ("White, not Hispanic", "pct", ["B03002_003"], "B03002_001", [], "neutral"),
    "hispanic": ("Hispanic or Latino", "pct", ["B03002_012"], "B03002_001", [], "neutral"),
    "black": ("Black", "pct", ["B03002_004"], "B03002_001", [], "neutral"),
    "asian": ("Asian", "pct", ["B03002_006"], "B03002_001", [], "neutral"),
    "foreign": ("Born in another country", "pct", ["B05002_013"], "B05002_001", [], "neutral"),
    "veterans": ("Veterans", "pct", ["B21001_002"], "B21001_001", [], "neutral"),
}
GROUPS = [("People", ["pop", "age", "foreign", "veterans"]), ("Money", ["income", "poverty", "unemp"]),
          ("Housing", ["rent", "home", "rent_burden", "own", "vacant"]),
          ("Daily life", ["commute", "wfh", "bachelors", "broadband", "uninsured"]),
          ("Who lives there", ["white", "hispanic", "black", "asian"])]


def _lines():
    out = []
    for _l, _f, num, den, minus, _h in METRICS.values():
        out += num + ([den] if den else []) + minus
    return list(dict.fromkeys(out))


def acs_vars():
    """Every Census variable a profile reads: each line's estimate and margin, and the settlement rules' lines."""
    out = []
    for ln in _lines():
        out += [ln + "E", ln + "M"]
    return list(dict.fromkeys(out + settlement.VARS))


def _v(row, k):
    try:
        f = float(row.get(k))
    except (TypeError, ValueError):
        return None
    return f if f > -1 else None   # Census codes like -666666666: no estimate / not applicable


def metric(row, key, moe=True):
    """[value, margin] for one metric (margin None when Census gives none). Ratios use Census's own approximation."""
    _l, fmt, num, den, minus, _h = METRICS[key]
    n = [_v(row, x + "E") for x in num]
    if any(x is None for x in n):
        return [None, None]
    if den is None:
        if fmt == "min":
            return [None, None]
        m = _v(row, num[0] + "M") if moe else None
        return [n[0], m if m and m > 0 else None]
    d = _v(row, den + "E")
    sub = [_v(row, x + "E") or 0 for x in minus]
    if not d or d - sum(sub) <= 0:
        return [None, None]
    d -= sum(sub)
    p = sum(n) / d
    if fmt == "min":
        return [round(p, 1), None]
    if not moe:
        return [p, None]
    mn = [_v(row, x + "M") for x in num]
    md = [_v(row, x + "M") for x in [den] + minus]
    if any(x is None for x in mn + md):
        return [p, None]
    a, b = sum(x * x for x in mn), (p * p) * sum(x * x for x in md)
    return [p, math.sqrt(a - b if a > b else a + b) / d]


# ---- finding places ----
def _norm(s):
    s = re.sub(r"[.'\u2019]", "", (s or "").lower())
    return re.sub(r"\bsaint\b", "st", re.sub(r"\s+", " ", s)).strip()


def search(q, limit=8):
    name, _, st = (q or "").partition(",")
    name, st = _norm(name), st.strip().lower()
    if len(name) < 2:
        return []
    out = []
    for p in src.places_ref()["places"].values():
        n = _norm(p["name"])
        if (n.startswith(name) or (len(name) >= 4 and name in n)) and (not st or p["state"].lower().startswith(st)):
            out.append(p)
    got = db.get_setting("atlas:growth")   # populations, if they've been read: the biggest of a name first
    pops = got.get("v") if isinstance(got, dict) else {}
    out.sort(key=lambda p: (not _norm(p["name"]).startswith(name), -(pops.get(p["id"]) or [0, 0])[1], len(p["name"]), p["name"]))
    return [{k: p[k] for k in ("id", "name", "state", "lat", "lon")} for p in out[:limit]]


def resolve(text):
    """A place id from "St. George, UT", "Las Vegas" or an id; None when nothing matches."""
    t = (text or "").strip()
    if re.fullmatch(r"\d{7}", t) and t in src.places_ref()["places"]:
        return t
    hits = search(t, limit=20)
    exact = [h for h in hits if _norm(h["name"]) == _norm(t.split(",")[0])]
    pick = exact or hits
    if not pick:
        return None
    pops = src.growth() if len(pick) > 1 else {}
    pick.sort(key=lambda h: -(pops.get(h["id"]) or [0, 0])[1])   # the biggest of the same name
    return pick[0]["id"]


def you():
    """Where the user lives, from Settings > Places (home), or None."""
    try:
        from . import places
        home = next((p for p in places.places() if p.get("kind") == "home" and p.get("lat") is not None), None)
    except Exception:  # noqa: BLE001  the Atlas works without it
        return None
    return {"name": home.get("label") or "Home", "lat": home["lat"], "lon": home["lon"]} if home else None


# ---- a place ----
def us_row():
    return src.census(acs_vars(), "us:1")[0]


def profile(pid):
    ref = src.places_ref()["places"].get(pid)
    if not ref:
        raise src.SourceError("There's no Census place with that id.")
    out = {"id": pid, "name": ref["name"], "state": ref["state"], "lat": ref["lat"], "lon": ref["lon"],
           "land_km2": ref["land_km2"], "notes": []}
    rows = src.census(acs_vars(), "place:" + pid[2:], "state:" + pid[:2])
    row = rows[0] if rows else {}
    out["acs"] = {k: metric(row, k) for k in METRICS}
    out["acs_year"] = src.acs_year()
    try:
        out["types"] = settlement.classify(row, us_row())
    except src.SourceError:
        out["types"] = []
    out["size"] = settlement.size_class(out["acs"]["pop"][0])
    try:
        g = src.growth().get(pid)
        out["growth"] = {"from": g[0], "to": g[1], "year": g[2]} if g else None
    except src.SourceError as e:
        out["growth"] = None
        out["notes"].append("Growth: " + str(e))
    county = src.places_ref()["counties"].get(ref["county"] or "")
    out["county"] = {"fips": county["fips"], "name": county["name"] + ", " + county["state"]} if county else None
    try:
        out["risk"] = src.risk().get(ref["county"]) if ref["county"] else None
    except src.SourceError as e:
        out["risk"] = None
        out["notes"].append("Hazards: " + str(e))
    try:
        out["climate"] = src.climate(ref["lat"], ref["lon"])
    except src.SourceError as e:
        out["climate"] = None
        out["notes"].append("Climate: " + str(e))
    me = you()
    out["miles_from_you"] = round(src.miles(me["lat"], me["lon"], ref["lat"], ref["lon"])) if me else None
    return out


def compare(ids):
    ids = [i for i in dict.fromkeys(ids) if i][:MAX_COMPARE]
    places, errors = [], []
    for i in ids:
        try:
            places.append(profile(i))
        except src.SourceError as e:
            errors.append({"id": i, "error": str(e)})
    us = us_row() if places else {}
    return {"places": places, "errors": errors, "you": you(),
            "us": {k: metric(us, k, moe=False) for k in METRICS} if us else None,
            "metrics": {k: {"label": v[0], "format": v[1], "higher": v[5]} for k, v in METRICS.items()},
            "groups": GROUPS, "acs_year": src.acs_year() if places else None}


# ---- lenses: one value per county ----
LENSES = {   # id: (label, group, metric key or special, colors low -> high)
    "density": ("Population density", "People", "density", ["#1b1035", "#5b2a86", "#c2477a", "#f59b54", "#fff1a8"]),
    "age": ("Median age", "People", "age", ["#0f2a3d", "#1f6f8b", "#59c3c3", "#e8f6ef"]),
    "foreign": ("Born abroad", "People", "foreign", ["#14213d", "#2f5d8c", "#4fd3ff", "#e6f9ff"]),
    "veterans": ("Veterans", "People", "veterans", ["#1d2b1f", "#3f6b3a", "#9bc53d", "#f2f7c4"]),
    "income": ("Income", "Money", "income", ["#2a1a05", "#8a5a12", "#e0a93b", "#fff4c2"]),
    "poverty": ("Poverty", "Money", "poverty", ["#1a0b12", "#6b1d3a", "#d1495b", "#ffd3c4"]),
    "home": ("Home value", "Housing", "home", ["#0b2420", "#1d6b5f", "#4cd07d", "#e3ffe9"]),
    "rent": ("Rent", "Housing", "rent", ["#0b2420", "#1d6b5f", "#4cd07d", "#e3ffe9"]),
    "own": ("Homeowners", "Housing", "own", ["#2a2205", "#7a6a12", "#d8c23b", "#fffbd2"]),
    "bachelors": ("Degrees", "Knowledge", "bachelors", ["#0a1630", "#1f4e9c", "#4fd3ff", "#e6f9ff"]),
    "broadband": ("Broadband", "Knowledge", "broadband", ["#160d2b", "#4b2a8a", "#9d7cf2", "#efe6ff"]),
    "commute": ("Commute", "Daily life", "commute", ["#1a0b12", "#6b1d3a", "#ff6a5c", "#ffe0d6"]),
    "wfh": ("Work from home", "Daily life", "wfh", ["#0f2a3d", "#1f6f8b", "#59c3c3", "#e8f6ef"]),
    "uninsured": ("Uninsured", "Daily life", "uninsured", ["#1a0b12", "#6b1d3a", "#d1495b", "#ffd3c4"]),
    "risk": ("Hazard risk", "Hazards", "risk", ["#0b2420", "#4cd07d", "#ffd54a", "#ff6a5c"]),
}


def lens_list():
    out = []
    for k, (label, group, m, ramp) in LENSES.items():
        if m in METRICS:
            fmt, higher, unit = METRICS[m][1], METRICS[m][5], METRICS[m][0]
        elif m == "density":
            fmt, higher, unit = "density", "neutral", "people per km²"
        else:
            fmt, higher, unit = "score", "worse", "FEMA National Risk Index score, 0-100"
        out.append({"id": k, "label": label, "group": group, "format": fmt, "higher": higher, "unit": unit, "ramp": ramp,
                    "scale": "log" if k in ("density",) else "linear"})
    return out


def lens(lid):
    if lid not in LENSES:
        raise src.SourceError("No such lens.")
    m = LENSES[lid][2]
    meta = next(x for x in lens_list() if x["id"] == lid)
    if m == "risk":
        values = {f: r["score"] for f, r in src.risk().items() if r.get("score") is not None}
        source = "FEMA National Risk Index"
    else:
        need = ["B01003_001E"] if m == "density" else [x + "E" for x in METRICS[m][2] + ([METRICS[m][3]] if METRICS[m][3] else []) + METRICS[m][4]]
        rows = src.census(need, "county:*")
        counties = src.places_ref()["counties"]
        values = {}
        for r in rows:
            f = r.get("state", "") + r.get("county", "")
            if m == "density":
                pop, c = _v(r, "B01003_001E"), counties.get(f)
                v = pop / c["land_km2"] if pop is not None and c and c["land_km2"] > 0 else None
            else:
                v = metric(r, m, moe=False)[0]
            if v is not None:
                values[f] = round(v, 4) if v < 100 else round(v)
        source = "US Census Bureau, ACS %d 5-year" % src.acs_year()
    return dict(meta, values=values, source=source, counties=len(values))


# ---- routes and the tool ----
def _route(req, start):
    from .app import HTTPError, respond_json
    q, p = req.query, req.path

    def arg(k):
        v = q.get(k)
        return (v[0] if isinstance(v, list) else v) or ""
    try:
        if p == "/api/atlas/search":
            return respond_json(start, {"places": search(arg("q"))})
        if p == "/api/atlas/place":
            return respond_json(start, profile(arg("id")))
        if p == "/api/atlas/compare":
            return respond_json(start, compare([x.strip() for x in arg("ids").split(",")]))
        if p == "/api/atlas/list":
            if req.method == "POST":
                ids = [i for i in ((req.json() or {}).get("ids") or []) if isinstance(i, str) and i in src.places_ref()["places"]]
                db.set_setting("atlas_list", ids[:MAX_COMPARE])
            return respond_json(start, {"ids": db.get_setting("atlas_list") or []})
        if p == "/api/atlas/lenses":
            return respond_json(start, {"lenses": lens_list(), "you": you()})
        if p == "/api/atlas/lens":
            return respond_json(start, lens(arg("id")))
    except src.SourceError as e:
        raise HTTPError(502, str(e))
    raise HTTPError(404, "not found")


def _fmt(key, v):
    if v is None:
        return "unknown"
    f = METRICS[key][1]
    return ("$%s" % format(round(v), ",") if f == "usd" else "%.0f%%" % (v * 100) if f == "pct" else
            "%s min" % v if f == "min" else "%.1f" % v if f == "years" else format(round(v), ","))


def _t_compare(args, ctx):
    names = args.get("places") or []
    ids, missing = [], []
    for n in names[:MAX_COMPARE]:
        i = resolve(n)
        (ids.append(i) if i else missing.append(n))
    if not ids:
        return "No US place matched: " + ", ".join(missing)
    c = compare(ids)
    lines = []
    for p in c["places"]:
        a = p["acs"]
        types = "; ".join("%s (%s)" % (t["type"], t["why"]) for t in p["types"][:2]) or "type unknown"
        g = p["growth"]
        lines.append("%s, %s: %s, %s. Population %s%s. Median household income %s, rent %s/month, home value %s. "
                     "Poverty %s, unemployed %s, bachelor's+ %s, median age %s, commute %s. "
                     % (p["name"], p["state"], p["size"] or "", types, _fmt("pop", a["pop"][0]),
                        " (%+.1f%% since 2020)" % (100 * (g["to"] / g["from"] - 1)) if g else "",
                        _fmt("income", a["income"][0]), _fmt("rent", a["rent"][0]), _fmt("home", a["home"][0]),
                        _fmt("poverty", a["poverty"][0]), _fmt("unemp", a["unemp"][0]), _fmt("bachelors", a["bachelors"][0]),
                        _fmt("age", a["age"][0]), _fmt("commute", a["commute"][0]))
                     + ("Climate (%s, 1991-2020): July high %s F, January low %s F, %s days a year at 100 F+. "
                        % (p["climate"]["name"], p["climate"]["jul_hi"], p["climate"]["jan_lo"], p["climate"]["days100"]) if p["climate"] else "")
                     + ("County hazard risk (FEMA): %s. " % p["risk"]["rating"] if p["risk"] else "")
                     + ("%s miles from the user's home. " % p["miles_from_you"] if p["miles_from_you"] is not None else ""))
    if missing:
        lines.append("Not found: " + ", ".join(missing))
    lines.append("Source: Census ACS %s 5-year (small places have wide margins of error), Census population estimates, "
                 "NOAA normals, FEMA National Risk Index. The Atlas page shows these side by side." % c["acs_year"])
    return "\n".join(lines)


TOOLS = [{"name": "atlas_compare", "risk": "read", "run": _t_compare,
          "description": ("Facts about US cities and towns, side by side, for questions like 'should I move to X', 'compare X and Y' "
                          "or 'what's X like': population and growth, income, rent, home values, poverty, jobs, education, "
                          "what kind of place it is (resort, college town, military town...), climate and natural hazards, "
                          "and distance from the user's home. Example: {\"places\": [\"St. George, UT\", \"Las Vegas, NV\"]}."),
          "params": {"type": "object", "properties": {"places": {"type": "array", "items": {"type": "string"}}}, "required": ["places"]}}]
RELEVANT = r"\b(move to|moving to|relocat\w*|live in|cost of living|median (income|rent|home)|demographic\w*|population of|compare (cities|towns)|what'?s .+ like)\b"
ROUTES = {"/api/atlas/": _route}
