"""Forecasting military air activity, by theater, from public ADS-B data. Probabilities, not prophecy.

What it does
  1. Baseline: every sample of the military feed is counted per theater into hourly buckets
     (store key `series`). The "enabler index" is tankers + surveillance/command + bombers +
     half the transports: the aircraft that make long-range operations possible.
  2. Anomaly: now vs. that theater's own normal (median and a robust spread), as a z-score.
  3. Forecast: P(the index is elevated over the next 24 h / 72 h / 7 days). "Elevated" is defined
     up front as "at least a quarter of the sampled hours at or above the threshold T", so each
     forecast can be graded by the data alone once its date passes.
  4. Scorecard: every forecast is logged and graded (Brier score against a base-rate reference).
  5. ACH: for a theater that is elevated, four competing explanations scored against evidence.

What it cannot do (shown in the app too)
  - It sees only aircraft that broadcast and are heard by a volunteer receiver. Most combat
    aircraft and all warships are invisible to it. Absence of signal is not absence of activity.
  - The coefficients below are hand-set priors, not a trained model. Until a few dozen forecasts
    have been graded, treat the numbers as a structured guess. The scorecard is how you find out.
  - It forecasts activity levels by region. It does not predict where a unit will go.
"""
import math
import time
from collections import defaultdict

import feeds
from core import REGION_NAME, REGIONS, now, place, region_center, store

HOUR = 3600
KEEP_HOURS = 21 * 24
MIN_BASE = 8            # hours of history before a theater has a baseline
HORIZONS = (24, 72, 168)
DECAY = {24: 1.0, 72: 0.6, 168: 0.35}   # how much today's reading says about each horizon
ELEVATED_SHARE = 0.25   # share of sampled hours at or above T that makes a window "elevated"
# row layout: [hour, samples, index, total, tanker, isr, bomber, transport]
_ROLES = ("tanker", "isr", "bomber", "transport")


def record_sample(snap):
    """Called each time the military feed is fetched fresh."""
    t = snap.get("t") or now()
    if t - (store().get("series_t") or 0) < 120:
        return
    counts = defaultdict(lambda: defaultdict(float))
    by_c = defaultdict(lambda: defaultdict(float))        # theater -> country of registration -> enabler index
    for a in snap["ac"]:
        if a.get("region"):
            counts[a["region"]][a["role"]] += 1
            if a.get("country"):
                by_c[a["region"]][a["country"]] += feeds.INDEX_W.get(a["role"], 0)
    ser = store().get("series", {})
    h = int(t // HOUR) * HOUR
    for rid, _n, _b, _k in REGIONS:
        c = counts.get(rid, {})
        vals = [sum(feeds.INDEX_W.get(r, 0) * n for r, n in c.items()), sum(c.values())] + [c.get(r, 0) for r in _ROLES]
        rows = ser.setdefault(rid, [])
        if rows and rows[-1][0] == h:
            rows[-1][1] += 1
            for i, v in enumerate(vals):
                rows[-1][2 + i] += v
        else:
            rows.append([h, 1] + vals)
        while rows and rows[0][0] < h - KEEP_HOURS * HOUR:
            rows.pop(0)
    store().set("series", ser)
    store().set("series_t", t)
    sc = store().get("series_c", {})                      # rows: [hour, samples, {country: index sum}]
    for rid, _n, _b, _k in REGIONS:
        rows = sc.setdefault(rid, [])
        if rows and rows[-1][0] == h:
            rows[-1][1] += 1
            for c, v in by_c.get(rid, {}).items():
                rows[-1][2][c] = rows[-1][2].get(c, 0) + v
        else:
            rows.append([h, 1, dict(by_c.get(rid, {}))])
        while rows and rows[0][0] < h - KEEP_HOURS * HOUR:
            rows.pop(0)
    store().set("series_c", sc)


def _median(v):
    v = sorted(v)
    n = len(v)
    return (v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2.0) if n else 0.0


def stats(rid, at=None):
    """A theater's normal, and where it stands now."""
    at = at or now()
    rows = (store().get("series", {}) or {}).get(rid, [])
    h_now = int(at // HOUR) * HOUR
    past = [r for r in rows if r[0] < h_now]
    cur = [r for r in rows if h_now - HOUR <= r[0] <= h_now]
    out = {"id": rid, "name": REGION_NAME[rid], "hours": len(past), "need": MIN_BASE, "state": "learning"}
    out["lat"], out["lon"] = region_center(rid)
    if cur:
        r = cur[-1]
        out["now"] = r[2] / r[1]
        out["roles"] = {k: round(r[4 + i] / r[1], 1) for i, k in enumerate(_ROLES)}
        out["total"] = round(r[3] / r[1], 1)
    if len(past) < MIN_BASE:
        return out
    hod = (h_now // HOUR) % 24
    same = [r for r in past if min((r[0] // HOUR - hod) % 24, (hod - r[0] // HOUR) % 24) <= 3]
    base = same if len(same) >= MIN_BASE else past   # compare like hours once there are enough
    vals = [r[2] / r[1] for r in base]
    med = _median(vals)
    mad = _median([abs(v - med) for v in vals])
    # floor the spread: small counts are Poisson-noisy, so one extra tanker is never an "anomaly"
    sd = max(1.4826 * mad, 0.75 * math.sqrt(med + 0.5), 0.6)
    thr = med + 2 * sd
    out.update(median=round(med, 2), sd=round(sd, 2), T=round(thr, 2), n_base=len(vals),
               exceed=sum(1 for v in vals if v >= thr) / float(len(vals)), like_hours=base is same)
    if "now" in out:
        z = (out["now"] - med) / sd
        last3 = [r[2] / r[1] for r in rows if r[0] >= h_now - 3 * HOUR]
        prev6 = [r[2] / r[1] for r in rows if h_now - 9 * HOUR <= r[0] < h_now - 3 * HOUR]
        out["z"] = round(z, 2)
        out["trend"] = round(max(-2, min(2, (sum(last3) / len(last3) - sum(prev6) / len(prev6)) / sd)), 2) \
            if last3 and prev6 else 0.0
        day = [r for r in rows if r[0] >= h_now - 24 * HOUR]
        out["hours_above_24h"] = sum(1 for r in day if r[2] / r[1] >= thr)
        out["state"] = "high" if z >= 3.5 else "elevated" if z >= 2 else "normal"
    else:
        out["state"] = "no_data"
    return out


def by_country(rid, at=None):
    """The same baseline, anomaly and 24-hour forecast, split by the country the aircraft are registered in.
    A country that has never been heard in this theater simply does not appear: that is silence from the
    receivers, not proof of absence."""
    at = at or now()
    rows = (store().get("series_c", {}) or {}).get(rid, [])
    h_now = int(at // HOUR) * HOUR
    past = [r for r in rows if r[0] < h_now]
    cur = [r for r in rows if h_now - HOUR <= r[0] <= h_now]
    names = set()
    for r in rows[-48:]:
        names.update(r[2])
    out = []
    for c in sorted(names):
        o = {"country": c, "now": (cur[-1][2].get(c, 0) / cur[-1][1]) if cur else None, "hours": len(past)}
        if len(past) >= MIN_BASE:
            vals = [r[2].get(c, 0) / r[1] for r in past]
            med = _median(vals)
            sd = max(1.4826 * _median([abs(v - med) for v in vals]), 0.75 * math.sqrt(med + 0.5), 0.6)
            thr = med + 2 * sd
            o.update(median=round(med, 2), sd=round(sd, 2), T=round(thr, 2), exceed=sum(1 for v in vals if v >= thr) / float(len(vals)))
            if o["now"] is not None:
                o["z"] = round((o["now"] - med) / sd, 2)
                o["state"] = "high" if o["z"] >= 3.5 else "elevated" if o["z"] >= 2 else "normal"
                o["p24"] = round(probability(o, 24)[0], 3)
        out.append(o)
    out.sort(key=lambda o: -(o.get("z") if o.get("z") is not None else -9))
    return out


def theaters():
    return [stats(rid) for rid, _n, _b, _k in REGIONS]


def _logit(p):
    return math.log(p / (1 - p))


def probability(st, horizon, news_z=0.0, social_z=0.0, naval=False):
    """P(elevated over the horizon). Hand-set, auditable; every term is returned with its weight."""
    p0 = max(0.03, min(0.40, st.get("exceed", 0) * 1.2 + 0.03))   # this theater's own base rate
    z = max(-2.0, min(6.0, st.get("z", 0.0)))
    terms = [("Base rate for this theater", _logit(p0)),
             ("Level now (z %.1f), fading with the horizon" % z, 0.9 * z * DECAY[horizon]),
             ("Trend, last 3 h vs the 6 h before", 0.5 * st.get("trend", 0.0) * DECAY[horizon]),
             ("News volume vs normal", 0.35 * max(-1.0, min(3.0, news_z))),
             ("Social chatter vs normal (weak, noisy)", 0.2 * max(-1.0, min(3.0, social_z))),
             ("Carrier or amphibious group reported in theater", 0.4 if naval else 0.0)]
    x = sum(w for _n, w in terms)
    p = max(0.01, min(0.97, 1 / (1 + math.exp(-x))))
    return p, [{"name": n, "w": round(w, 2)} for n, w in terms]


# ---- chatter (news and social mentions per theater), with its own baseline ----
def record_chatter(clusters, posts):
    ch = store().get("chatter", {})
    h = int(now() // HOUR) * HOUR
    day = now() - 24 * HOUR
    for rid, _n, _b, _k in REGIONS:
        n = sum(1 for c in clusters if c.get("region") == rid and c.get("mil") and c["t"] >= day and c["independent"])
        s = sum(1 for p in posts if p.get("region") == rid and p["t"] >= day)
        rows = ch.setdefault(rid, [])
        if rows and rows[-1][0] == h:
            rows[-1][1:] = [n, s]
        else:
            rows.append([h, n, s])
        del rows[:-KEEP_HOURS]
    store().set("chatter", ch)


def chatter_z(rid):
    rows = (store().get("chatter", {}) or {}).get(rid, [])
    if not rows:
        return {"news": 0, "social": 0, "news_z": 0.0, "social_z": 0.0}
    out = {"news": rows[-1][1], "social": rows[-1][2]}
    for i, k in ((1, "news_z"), (2, "social_z")):
        vals = [r[i] for r in rows[:-1]]
        if len(vals) < MIN_BASE:
            out[k] = 0.0
            continue
        med = _median(vals)
        sd = max(1.4826 * _median([abs(v - med) for v in vals]), math.sqrt(med + 0.5), 1.0)
        out[k] = round((rows[-1][i] - med) / sd, 2)
    return out


# ---- the forecast log and its scorecard ----
def log_forecasts(naval_regions=()):
    """One forecast per theater, horizon and UTC day. Never rewritten once logged."""
    log = store().get("forecasts", [])
    have = {f["id"] for f in log}
    day = time.strftime("%Y-%m-%d", time.gmtime(now()))
    added = False
    for st in theaters():
        if "T" not in st or "z" not in st:
            continue
        cz = chatter_z(st["id"])
        for h in HORIZONS:
            fid = "%s:%d:%s" % (st["id"], h, day)
            if fid in have:
                continue
            p, terms = probability(st, h, cz["news_z"], cz["social_z"], st["id"] in naval_regions)
            log.append({"id": fid, "region": st["id"], "name": st["name"], "h": h, "made": now(),
                        "due": now() + h * HOUR, "p": round(p, 3), "T": st["T"], "z": st["z"], "terms": terms,
                        "claim": "Enabler index at or above %.1f in at least %d%% of sampled hours"
                                 % (st["T"], ELEVATED_SHARE * 100)})
            added = True
    if added:
        store().set("forecasts", log[-3000:])
    return log


def grade():
    log = store().get("forecasts", [])
    ser = store().get("series", {}) or {}
    changed = False
    for f in log:
        if "outcome" in f or f["due"] > now():
            continue
        rows = [r for r in ser.get(f["region"], []) if f["made"] <= r[0] < f["due"]]
        if len(rows) < max(4, int(f["h"] * 0.15)):
            f["outcome"], f["why"] = None, "Too few sampled hours to grade (%d)" % len(rows)
        else:
            share = sum(1 for r in rows if r[2] / r[1] >= f["T"]) / float(len(rows))
            f["outcome"], f["share"], f["hours"] = share >= ELEVATED_SHARE, round(share, 2), len(rows)
        changed = True
    if changed:
        store().set("forecasts", log)
    return log


def scorecard(log=None):
    log = grade() if log is None else log
    done = [f for f in log if f.get("outcome") in (True, False)]
    out = {"graded": len(done), "pending": sum(1 for f in log if "outcome" not in f),
           "ungradeable": sum(1 for f in log if "outcome" in f and f["outcome"] is None)}
    if done:
        o = [1.0 if f["outcome"] else 0.0 for f in done]
        base = sum(o) / len(o)
        brier = sum((f["p"] - y) ** 2 for f, y in zip(done, o)) / len(o)
        ref = sum((base - y) ** 2 for y in o) / len(o)
        out.update(brier=round(brier, 4), base_rate=round(base, 3), ref_brier=round(ref, 4),
                   skill=round(1 - brier / ref, 3) if ref > 0 else None, bins=[])
        for lo, hi in ((0, .1), (.1, .25), (.25, .5), (.5, .75), (.75, 1.01)):
            b = [(f["p"], y) for f, y in zip(done, o) if lo <= f["p"] < hi]
            if b:
                out["bins"].append({"range": "%d-%d%%" % (lo * 100, min(hi, 1) * 100), "n": len(b),
                                    "said": round(sum(p for p, _y in b) / len(b), 2),
                                    "happened": round(sum(y for _p, y in b) / len(b), 2)})
    out["trust"] = ("No graded forecasts yet. The numbers are a structured guess." if not done else
                    "Only %d graded: too few to judge. Wait for about 30." % len(done) if len(done) < 30 else
                    "Better than always guessing the base rate." if (out.get("skill") or 0) > 0.05 else
                    "No better than guessing the base rate so far. Discount the forecasts.")
    out["recent"] = [{k: f.get(k) for k in ("id", "name", "h", "p", "outcome", "due", "made", "claim", "why", "share")}
                     for f in sorted(log, key=lambda f: f["made"], reverse=True)[:40]]
    return out


def current_forecasts(naval_regions=()):
    """Today's forecast for each theater that has a baseline (logged on first sight)."""
    log = log_forecasts(naval_regions)
    day = time.strftime("%Y-%m-%d", time.gmtime(now()))
    by = defaultdict(dict)
    for f in log:
        if f["id"].endswith(day):
            by[f["region"]][f["h"]] = f
    return by


# ---- Analysis of Competing Hypotheses ----
HYPOTHESES = [("exercise", "Scheduled exercise or training", 0.50),
              ("support", "Supporting operations elsewhere (transit, logistics)", 0.27),
              ("deterrence", "Deterrence signal", 0.17),
              ("strikes", "Prelude to strikes", 0.06)]
# Each piece of evidence: how much more (or less) likely we'd see it under each hypothesis.
# Order matches HYPOTHESES. 1.0 = says nothing. These are judgement calls, written down so they
# can be argued with; they are not measured frequencies.
EVIDENCE = [
    ("big_surge", "Surge is large (z of 4 or more)", (0.8, 1.0, 1.2, 1.5)),
    ("tanker_heavy", "Mostly tankers", (1.0, 1.3, 1.0, 1.3)),
    ("isr_orbit", "Surveillance aircraft holding orbits", (0.9, 0.8, 1.3, 1.5)),
    ("bombers", "Bombers broadcasting in theater", (1.0, 0.7, 1.6, 1.4)),
    ("news_exercise", "Outlets report an exercise or drill here", (2.5, 0.9, 0.8, 0.5)),
    ("news_crisis", "Outlets report strikes, evacuations or airspace closures here", (0.5, 1.0, 1.3, 2.5)),
    ("naval", "Carrier or amphibious group reported in theater", (1.0, 1.1, 1.5, 1.3)),
    ("social_spike", "Social chatter well above normal", (0.9, 1.0, 1.1, 1.3)),
    ("sustained", "Elevated for 8 or more of the last 24 hours", (1.2, 0.8, 1.2, 1.0)),
    ("short_lived", "Elevated for under 3 hours so far", (1.0, 1.4, 0.9, 0.9)),
]
NO_FEED = ["Airspace closures (NOTAMs): no keyless feed wired", "GPS jamming: needs the Sensor Kit sentinel"]
WATCH = ["Airspace closures (NOTAMs) over the region", "A GPS-jamming spike", "Embassy staff drawdowns or travel advisories",
         "Naval groups arriving, or going quiet", "Independent outlets confirming strikes"]

import re  # noqa: E402
_EXERCISE = re.compile(r"\b(exercise|drills?|training|war ?games?|manoeuvres|maneuvers)\b", re.I)
_CRISIS = re.compile(r"\b(air ?strikes?|strikes? on|attack(?:s|ed)?|evacuat\w+|air ?space (?:closed|closure)|"
                     r"missiles? (?:launch|fired|attack)|retaliat\w+|embassy)\b", re.I)


def assess(rid, clusters=(), ships=(), aircraft=()):
    st = stats(rid)
    cz = chatter_z(rid)
    here = [c for c in clusters if c.get("region") == rid and c["t"] >= now() - 48 * HOUR]
    text = " ".join(c["title"] + " " + c.get("summary", "") for c in here if c["independent"])
    roles = st.get("roles", {})
    idx = st.get("now", 0) or 0
    seen = {
        "big_surge": st.get("z", 0) >= 4,
        "tanker_heavy": idx > 0 and roles.get("tanker", 0) >= 0.5 * idx,
        "isr_orbit": any(a.get("role") == "isr" and a.get("pattern") == "orbit" and a.get("region") == rid
                         for a in aircraft),
        "bombers": roles.get("bomber", 0) >= 1,
        "news_exercise": bool(_EXERCISE.search(text)),
        "news_crisis": bool(_CRISIS.search(text)),
        "naval": any(s.get("region") == rid for s in ships),
        "social_spike": cz["social_z"] >= 2,
        "sustained": st.get("hours_above_24h", 0) >= 8,
        "short_lived": st.get("state") in ("elevated", "high") and st.get("hours_above_24h", 0) < 3,
    }
    post = [p for _i, _n, p in HYPOTHESES]
    rows = []
    for key, label, lr in EVIDENCE:
        present = seen[key]
        if present:
            post = [p * w for p, w in zip(post, lr)]
        rows.append({"key": key, "label": label, "present": present,
                     "effect": ["+" if w > 1.05 else "-" if w < 0.95 else "0" for w in lr]})
    tot = sum(post)
    post = [p / tot for p in post]
    fc = current_forecasts({s.get("region") for s in ships}).get(rid, {})
    worst = post[3]
    return {
        "region": rid, "name": REGION_NAME[rid], "stats": st, "chatter": cz,
        "question": ("Why is military air activity up over %s?" if st.get("state") in ("elevated", "high")
                     else "Is anything unusual over %s?") % place(rid),
        "hypotheses": [{"id": i, "name": n, "prior": pr, "p": round(p, 3)}
                       for (i, n, pr), p in zip(HYPOTHESES, post)],
        "evidence": rows, "n_evidence": sum(1 for r in rows if r["present"]), "unknown": NO_FEED, "watch": WATCH,
        "forecast": [{"h": h, "p": f["p"], "claim": f["claim"], "due": f["due"], "terms": f["terms"]}
                     for h, f in sorted(fc.items())],
        "stories": [{"title": c["title"], "conf": c["conf"], "id": c["id"], "outlets": c["outlets"][:3]} for c in here[:6]],
        "so_what": ("Far from certain, but worth a look at the briefing tonight. No action."
                    if worst >= 0.25 else "No action. This reads as routine."),
        "countries": by_country(rid),
        "method": "Priors times likelihood ratios, written out in vantage/forecast.py. Judgement calls, not measurements.",
    }


# ---- levels ----
LEVELS = [
    ("green", "Green", "Normal background noise", "Nothing. Live your life."),
    ("blue", "Blue", "Something notable, far away", "Read the daily briefing."),
    ("yellow", "Yellow", "Elevated risk in your region or to supply chains", "Top off gas, water and meds; charge devices."),
    ("orange", "Orange", "Credible near-term threat", "Review your family plan, check go-bags, keep cash on hand."),
    ("red", "Red", "Active emergency near you", "Follow official alerts (FEMA, NWS, local authorities)."),
]


def world_level(theater_stats, quakes, kp, clusters):
    """The world can only reach Blue. Yellow and above need the threat to touch YOUR area, and
    that is worked out on the phone, where your location stays."""
    why = []
    for st in theater_stats:
        if st["state"] in ("elevated", "high"):
            why.append("Military air activity over %s is above its normal (z %.1f)" % (place(st["id"]), st["z"]))
    for q in quakes:
        if q["mag"] >= 6.5 and now() - q["t"] < 24 * HOUR:
            why.append(q["title"])
    if kp and kp.get("max24", 0) >= 7:
        why.append("Strong geomagnetic storm (Kp %.0f)" % kp["max24"])
    for c in clusters:
        if c.get("mil") and c["independent"] >= 4 and now() - c["t"] < 24 * HOUR:
            why.append("Widely confirmed: " + c["title"])
            break
    return {"level": "blue" if why else "green", "why": why[:4]}
