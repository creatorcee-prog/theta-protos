"""What kind of place a town is (owner, Dec 2): a resort city, a college town, a military town, a factory town...
read off Census numbers, with the reason shown, so "St. George is a resort city" comes with "1 in 5 jobs are in hotels,
food and recreation (US: 1 in 11) and 23% of people are 65 or older".

The rules compare a place with the whole US, on the American Community Survey 5-year tables below. A place gets every
type it clears (most clear one or two); the first is its main type. Nothing here is a judgement of the place, only
what its people do and who they are. A place that clears none is "Mixed economy".

Called with one row of Census API values: {"C24030_003E": "123", ...}. US shares are measured from the same survey
(the US row), not typed in, so the rules move with the data.
"""

# the Census variables the rules read (C24030: jobs by industry, by sex; female lines are male + 27)
_IND = {"ag": 4, "mining": 5, "construction": 6, "manufacturing": 7, "retail": 9, "transport": 10, "information": 13,
        "finance": 14, "professional": 18, "education": 22, "health": 23, "arts": 25, "hotels_food": 26, "public_admin": 28}
VARS = (["C24030_001E"] + ["C24030_%03dE" % n for n in _IND.values()] + ["C24030_%03dE" % (n + 27) for n in _IND.values()]
        + ["B01003_001E", "B01001_001E"] + ["B01001_%03dE" % n for n in list(range(20, 26)) + list(range(44, 50))]
        + ["B14001_008E", "B14001_009E", "B25004_001E", "B25004_006E", "B25001_001E", "B23025_002E", "B23025_006E",
           "B08303_001E", "B08303_012E", "B08303_013E", "B15003_001E", "B15003_022E", "B15003_023E", "B15003_024E",
           "B15003_025E"])


def _f(row, k):
    try:
        v = float(row.get(k))
    except (TypeError, ValueError):
        return 0.0
    return v if v > -1 else 0.0   # Census codes like -666666666 mean "no estimate"


def measures(row):
    """Shares that the rules read, from one Census row."""
    jobs = _f(row, "C24030_001E") or 1.0
    ind = {k: (_f(row, "C24030_%03dE" % n) + _f(row, "C24030_%03dE" % (n + 27))) / jobs for k, n in _IND.items()}
    pop = _f(row, "B01003_001E") or _f(row, "B01001_001E") or 1.0
    old = sum(_f(row, "B01001_%03dE" % n) for n in list(range(20, 26)) + list(range(44, 50)))
    workers = _f(row, "B08303_001E") or 1.0
    adults = _f(row, "B15003_001E") or 1.0
    labor = _f(row, "B23025_002E") or 1.0
    homes = _f(row, "B25001_001E") or 1.0
    return {"pop": _f(row, "B01003_001E"), "jobs": _f(row, "C24030_001E"), "ind": ind,
            "age65": old / pop,
            "college": (_f(row, "B14001_008E") + _f(row, "B14001_009E")) / pop,
            "seasonal": _f(row, "B25004_006E") / homes,
            "military": _f(row, "B23025_006E") / labor,
            "long_commute": (_f(row, "B08303_012E") + _f(row, "B08303_013E")) / workers,   # 45 minutes or more
            "degree": sum(_f(row, "B15003_%03dE" % n) for n in (22, 23, 24, 25)) / adults}


def _one_in(x):
    return "1 in %d" % max(1, round(1 / x)) if x > 0 else "none"


def _pct(x):
    return "%d%%" % round(100 * x)


def classify(row, us_row):
    """[{type, why}], main type first. `row` and `us_row` are Census API rows with VARS."""
    m, us = measures(row), measures(us_row)
    i, ui = m["ind"], us["ind"]
    out = []

    def add(kind, score, why):
        out.append((score, kind, why))

    tourism = i["arts"] + i["hotels_food"]
    us_tourism = ui["arts"] + ui["hotels_food"]
    college = m["college"] >= 0.15 and m["college"] >= 2.0 * us["college"]
    military = m["military"] >= 0.03
    # A resort: far more hotel, food and recreation work than the US, or more of it plus many vacation homes. Student
    # and base towns have lots of restaurant jobs too, so for them it takes the vacation homes as well.
    resort = (tourism >= 1.45 * us_tourism and (not (college or military) or m["seasonal"] >= 0.05)) or \
             (m["seasonal"] >= 0.08 and tourism >= 1.1 * us_tourism)
    if resort:
        why = "%s jobs are in hotels, food and recreation (US: %s)" % (_one_in(tourism), _one_in(us_tourism))
        if m["seasonal"] >= 0.05:
            why += "; %s of homes are vacation homes (US: %s)" % (_pct(m["seasonal"]), _pct(us["seasonal"]))
        if m["age65"] >= 1.25 * us["age65"]:
            why += "; %s of people are 65 or older (US: %s)" % (_pct(m["age65"]), _pct(us["age65"]))
        add("Resort city", tourism / us_tourism + m["seasonal"] / max(us["seasonal"], 0.01) / 4, why)
    if m["age65"] >= 1.8 * us["age65"]:
        add("Retirement town", m["age65"] / us["age65"] - 0.3,
            "%s of people are 65 or older (US: %s)" % (_pct(m["age65"]), _pct(us["age65"])))
    if college:
        add("College town", m["college"] / us["college"] / 1.5,
            "%s of residents are in college or graduate school (US: %s)" % (_pct(m["college"]), _pct(us["college"])))
    if military:
        add("Military town", m["military"] / max(us["military"], 0.002) / 3,
            "%s of the labor force is in the armed forces (US: %s)" % (_pct(m["military"]), "%.1f%%" % (100 * us["military"])))
    if i["manufacturing"] >= 1.8 * ui["manufacturing"]:
        add("Factory town", i["manufacturing"] / ui["manufacturing"],
            "%s jobs are in manufacturing (US: %s)" % (_one_in(i["manufacturing"]), _one_in(ui["manufacturing"])))
    if i["mining"] >= 0.04 and i["mining"] >= 5 * ui["mining"]:
        add("Energy and mining town", i["mining"] / ui["mining"] / 3,
            "%s of jobs are in mining, oil and gas (US: %s)" % (_pct(i["mining"]), "%.1f%%" % (100 * ui["mining"])))
    if i["ag"] >= 0.08 and i["ag"] >= 4 * ui["ag"]:
        add("Farm town", i["ag"] / ui["ag"] / 2,
            "%s of jobs are in farming, ranching and forestry (US: %s)" % (_pct(i["ag"]), "%.1f%%" % (100 * ui["ag"])))
    tech = i["professional"] + i["information"]
    us_tech = ui["professional"] + ui["information"]
    if tech >= 1.5 * us_tech and m["degree"] >= 0.5:
        add("Tech and professional hub", tech / us_tech,
            "%s jobs are professional, scientific or tech (US: %s); %s of adults have a degree"
            % (_one_in(tech), _one_in(us_tech), _pct(m["degree"])))
    if i["public_admin"] >= 2.0 * ui["public_admin"]:
        add("Government town", i["public_admin"] / ui["public_admin"],
            "%s jobs are in government (US: %s)" % (_one_in(i["public_admin"]), _one_in(ui["public_admin"])))
    if i["health"] >= 1.5 * ui["health"]:
        add("Medical center", i["health"] / ui["health"],
            "%s jobs are in health care (US: %s)" % (_one_in(i["health"]), _one_in(ui["health"])))
    if m["long_commute"] >= 0.30 and m["long_commute"] >= 2.0 * us["long_commute"]:
        add("Commuter town", m["long_commute"] / us["long_commute"] / 2,
            "%s of workers commute 45 minutes or more (US: %s)" % (_pct(m["long_commute"]), _pct(us["long_commute"])))
    out.sort(key=lambda x: -x[0])
    types = [{"type": k, "why": w} for _s, k, w in out]
    return types or [{"type": "Mixed economy", "why": "No single kind of work or kind of resident stands out against the US."}]


def size_class(pop):
    """A plain size word, from the Census population."""
    if not pop:
        return None
    return ("Major city" if pop >= 1_000_000 else "Large city" if pop >= 250_000 else "City" if pop >= 50_000
            else "Small city" if pop >= 10_000 else "Town" if pop >= 2_500 else "Village")
