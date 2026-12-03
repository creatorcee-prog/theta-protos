"""Possible interactions between the user's medications, and each one's pregnancy and breastfeeding warnings, read from
FDA drug labels through openFDA (owner, Dec 3). NLM's free interaction API was retired in Jan 2024, so labels are the
public source left: each prescription label's Drug Interactions section names the drugs and classes it worries about,
and an OTC label's Drug Facts say what to ask a pharmacist about.

A flag means one label's text names the other drug, or a class it belongs to. That's a prompt to ask a pharmacist, not a
verdict: a label can miss a pairing, and a supplement usually has no label at all. So "no flag" is never "safe", and a
med with no label says "unknown". openFDA's own terms say the same: don't rely on it for medical decisions.

Labels are cached in setting "meds_labels" {name: {...}} for TTL. Label text is outside text, so the tool that returns it
is marked untrusted.
"""
import json
import re
import time
import urllib.parse
import urllib.request

from . import db

API = "https://api.fda.gov/drug/label.json"
TTL = 30 * 86400
SECTION_MAX = 20000   # long enough for a whole Drug Interactions section (warfarin's runs past 6,000 characters)
SALTS = r"\b(hydrochloride|hcl|sodium|potassium|calcium|magnesium|sulfate|succinate|tartrate|citrate|maleate|besylate|mesylate|" \
        r"fumarate|acetate|phosphate|bromide|monohydrate|dihydrate|er|xr|sr|dr|extended[- ]release|delayed[- ]release)\b"
ALIASES = {"selective serotonin reuptake inhibitor": ["ssri", "ssris", "serotonergic"],
           "serotonin and norepinephrine reuptake inhibitor": ["snri", "snris", "serotonergic"],
           "nonsteroidal anti-inflammatory drug": ["nsaid", "nsaids"],
           "monoamine oxidase inhibitor": ["maoi", "maois"],
           "vitamin k antagonist": ["anticoagulant", "anticoagulants"], "anticoagulant": ["anticoagulants"],
           "factor xa inhibitor": ["anticoagulant", "anticoagulants"],
           "platelet aggregation inhibitor": ["antiplatelet", "antiplatelets"],
           "opioid agonist": ["opioid", "opioids", "cns depressant", "cns depressants"],
           "benzodiazepine": ["benzodiazepines", "cns depressant", "cns depressants"],
           "triptan": ["triptans", "serotonergic"], "serotonin-1b and serotonin-1d receptor agonist": ["triptan", "triptans", "serotonergic"],
           "angiotensin converting enzyme inhibitor": ["ace inhibitor", "ace inhibitors"],
           "angiotensin 2 receptor blocker": ["arb", "arbs", "angiotensin receptor blocker"],
           "potassium-sparing diuretic": ["potassium-sparing"], "thiazide diuretic": ["thiazide", "thiazides", "diuretic", "diuretics"],
           "hmg-coa reductase inhibitor": ["statin", "statins"], "corticosteroid": ["corticosteroids"]}


def base(name):
    """'Sertraline HCl 50 mg' -> 'sertraline'; 'Vitamin D3 2000 IU' -> 'vitamin d3'. The whole name, so a multivitamin's label
    isn't taken for one vitamin."""
    n = re.sub(r"\b\d[\d.,]*\s*(mg|mcg|g|ml|iu|units?|%)\b", " ", (name or "").lower())
    words = re.sub(r"[^a-z0-9\- ]", " ", re.sub(SALTS, " ", n)).split() or re.sub(r"[^a-z0-9\- ]", " ", n).split()  # "Magnesium" is its own name
    return " ".join(words)


def _names(r):
    o = r.get("openfda") or {}
    return [x.lower() for x in (o.get("generic_name") or []) + (o.get("brand_name") or [])]


def _get(search, limit=20):
    """One openFDA query; [] for none found (openFDA answers 404 then)."""
    q = urllib.parse.urlencode({"search": search, "limit": limit, "sort": "effective_time:desc"})
    req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": "theta-protos/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=12) as r:
            return json.load(r).get("results") or []
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return []
        raise


def _txt(r, *keys, cap=SECTION_MAX):
    return " ".join(" ".join(r.get(k) or []) for k in keys).strip()[:cap]


def _part(text, start, stops):
    m = re.search(start + r"(.*?)(?=" + stops + r"|$)", text or "", re.S | re.I)
    return m.group(1).strip()[:SECTION_MAX] if m else ""


def fetch(name):
    """The newest label for `name` (generic, then brand), boiled down; None when openFDA has none."""
    b = base(name)
    if not b:
        return None
    res = []
    for field in ("openfda.generic_name", "openfda.brand_name"):  # only a label that is this drug alone, by name
        res = [r for r in _get(f'{field}:"{b}"') if any(base(x) == b for x in _names(r))]
        if res:
            break
    if not res:
        return None
    main = next((r for r in res if r.get("drug_interactions") or r.get("ask_doctor_or_pharmacist")), res[0])
    classes = set()
    for r in res:
        for c in (r.get("openfda") or {}).get("pharm_class_epc", []) + (r.get("openfda") or {}).get("pharm_class_moa", []):
            classes.add(re.sub(r"\s*\[(EPC|MoA)\]$", "", c).strip().lower())
    o = main.get("openfda") or {}
    usp = _txt(main, "use_in_specific_populations", cap=None)
    return {"name": b, "generic": (o.get("generic_name") or [b])[0].lower(), "brand": (o.get("brand_name") or [""])[0],
            "set_id": main.get("set_id"), "effective": main.get("effective_time"), "classes": sorted(classes),
            "otc": bool(main.get("ask_doctor_or_pharmacist") or main.get("do_not_use")),
            "boxed": _txt(main, "boxed_warning"), "contra": _txt(main, "contraindications"),
            "interactions": _txt(main, "drug_interactions", "drug_interactions_table"),
            "ask": _txt(main, "ask_doctor_or_pharmacist", "ask_doctor", "do_not_use"),
            "pregnancy": _txt(main, "pregnancy") or _part(usp, r"8\.1\s*Pregnancy", r"8\.[2-9]\s") or _txt(main, "pregnancy_or_breast_feeding"),
            "lactation": _txt(main, "lactation", "nursing_mothers") or _part(usp, r"8\.[23]\s*(?:Lactation|Nursing Mothers)", r"8\.[3-9]\s")
            or _txt(main, "pregnancy_or_breast_feeding")}


def label(name, now=None, fetch_new=True):
    """Cached label for a med name: the dict, or {"name", "missing": True}. With fetch_new=False (the per-turn context,
    which mustn't wait on the network), an uncached name is {"name", "pending": True}."""
    now = now or time.time()
    key = base(name)
    cache = db.get_setting("meds_labels") or {}
    hit = cache.get(key)
    if hit and (now - hit.get("at", 0) < TTL or not fetch_new):
        return hit
    if not fetch_new:
        return {"name": key, "pending": True}
    try:
        got = fetch(name) or {"name": key, "missing": True}
    except Exception:  # noqa: BLE001  openFDA down: an old copy beats nothing, and nothing is "unknown"
        return hit or {"name": key, "missing": True, "error": True}
    got["at"] = int(now)
    cache[key] = got
    db.set_setting("meds_labels", cache)
    return got


def link(lb):
    return f"https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid={lb['set_id']}" if lb.get("set_id") else None


def terms(lb):
    """Words that name this drug in another label: its name, its generic, its classes and their usual short forms."""
    t = {lb["name"], base(lb.get("generic") or "")}
    if lb.get("brand"):
        t.add(lb["brand"].lower())
    for c in lb.get("classes") or []:
        t.add(c)
        t.update(ALIASES.get(c, []))
    return {x for x in t if x and len(x) > 2}


def _sentence(text, term):
    """The words around the first mention: enough to see why it's flagged."""
    m = re.search(r"\b" + re.escape(term) + r"s?\b", text, re.I)
    if not m:
        return ""
    a, z = max(0, m.start() - 140), min(len(text), m.end() + 200)
    a = text.rfind(" ", 0, a) + 1 if a else 0
    z = text.find(" ", z) if text.find(" ", z) > 0 else len(text)
    return ("…" if a else "") + text[a:z].strip() + ("…" if z < len(text) else "")


def check(names, now=None, fetch_new=True):
    """{labels: {name: label}, flags: [{a, b, term, where, text, source}], unknown: [names]} for the med names given."""
    labels = {n: label(n, now, fetch_new) for n in names}
    flags, seen = [], set()
    for a, la in labels.items():
        if la.get("missing") or la.get("pending"):
            continue
        for b, lb in labels.items():
            if lb.get("pending"):
                continue
            if a == b or base(a) == base(b):
                continue
            if not lb.get("missing") and la.get("generic") and la["generic"] == lb.get("generic"):
                if (b, a) not in seen:  # one flag for the pair
                    seen.add((a, b))
                    flags.append({"a": a, "b": b, "term": la["generic"], "where": "Same medicine",
                                  "text": f"Both are {la['generic']}: taking both doubles the dose.", "source": link(la)})
                continue
            for where, text in (("Drug interactions", la.get("interactions")), ("Ask a doctor or pharmacist", la.get("ask")),
                                ("Contraindications", la.get("contra")), ("Boxed warning", la.get("boxed"))):
                if not text:
                    continue
                hit = next((t for t in sorted(terms(lb) if not lb.get("missing") else
                                                {x for x in (b.lower().strip(), base(b)) if len(x) > 2}, key=len, reverse=True)
                            if re.search(r"\b" + re.escape(t) + r"s?\b", text, re.I)), None)
                if hit and (a, b) not in seen:
                    seen.add((a, b))
                    flags.append({"a": a, "b": b, "term": hit, "where": where, "text": _sentence(text, hit), "source": link(la)})
                    break
    return {"labels": labels, "flags": flags, "unknown": [n for n, lb in labels.items() if lb.get("missing")]}


def pairs(flags):
    """Flags merged per pair of meds (A's label about B and B's about A are one concern): [{meds: [a, b], items}]."""
    out = {}
    for f in flags:
        k = tuple(sorted((f["a"], f["b"]), key=str.lower))
        out.setdefault(k, {"meds": list(k), "items": []})["items"].append(f)
    return list(out.values())


def report(names, profile=None, now=None):
    """What the Health page and the tool show: the pairs, the meds with no label, and each med's pregnancy and
    breastfeeding text (trimmed), with where it came from."""
    c = check(names, now)
    notes = []
    for n, lb in c["labels"].items():
        if lb.get("missing"):
            continue
        notes.append({"name": n, "generic": lb.get("generic"), "source": link(lb), "otc": lb.get("otc"), "effective": lb.get("effective"),
                      "boxed": (lb.get("boxed") or "")[:600], "pregnancy": (lb.get("pregnancy") or "")[:1500],
                      "lactation": (lb.get("lactation") or "")[:1500]})
    return {"pairs": pairs(c["flags"]), "unknown": c["unknown"], "notes": notes, "profile": profile or {},
            "error": any(lb.get("error") for lb in c["labels"].values())}


def text(r):
    """report() for the model: each flag with the label's words and its source, then what isn't known."""
    out = []
    for p in r["pairs"]:
        out.append(f"FLAG {' + '.join(p['meds'])}:")
        out += [f"  {f['a']}'s label ({f['where']}) names {f['term']}: \"{f['text']}\" Source: {f['source']}" for f in p["items"]]
    if not r["pairs"]:
        out.append("No label flags between these meds. That isn't proof they're safe together: labels can miss pairings.")
    if r["unknown"]:
        out.append("No FDA label found (interactions unknown, not none): " + ", ".join(r["unknown"]))
    pr = r["profile"]
    for n in r["notes"]:
        if pr.get("pregnant") and n["pregnancy"]:
            out.append(f"{n['name']}, pregnancy (label): {n['pregnancy'][:700]} Source: {n['source']}")
        if pr.get("breastfeeding") and n["lactation"]:
            out.append(f"{n['name']}, breastfeeding (label): {n['lactation'][:700]} Source: {n['source']}")
        if n["boxed"]:
            out.append(f"{n['name']} has a boxed warning: {n['boxed'][:300]}")
    if r["error"]:
        out.append("openFDA didn't answer for some meds; those may be out of date or unknown.")
    out.append("This is label text matched by name, not medical advice: point the user to their pharmacist or doctor.")
    return "\n".join(out)
