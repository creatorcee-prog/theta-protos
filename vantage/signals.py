"""More signals: odd prediction-market trades, the solar wind, tsunami bulletins, cyber sensors, who the
press is covering more or less than usual, and two for fun (the LHC and UFO reports).

Each function says what it measures and, just as carefully, what it does not.
"""
import os
import re
import threading
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

import sources
import world
from core import cached, get_json, get_text, http_get, now, store, strip_html, ts

HOUR = 3600

# ---------------------------------------------------------------------------------------------------------
# Prediction markets: trades that look unusual
# ---------------------------------------------------------------------------------------------------------
# Markets where somebody could plausibly know the answer early. Sports and coin-flip crypto markets are left out.
_NOISE = re.compile(r"\b(vs\.?|spread:|o/u|over/under|up or down|win on \d{4}|handicap|ufc|nba|nfl|nhl|mlb|map \d|game \d|"
                    r"set \d|total (?:points|goals|kills)|moneyline|1h |\d+\.5)\b", re.I)
_SENSITIVE = re.compile(r"\b(announce\w*|resign\w*|indict\w*|arrest\w*|approv\w*|fda|merger|acqui\w+|earnings|rate (?:cut|hike)|"
                        r"fed |strike|invade|ceasefire|sanction\w*|nominat\w+|pardon\w*|ban\w*|launch\w*|verdict|ruling|tariff\w*|"
                        r"cabinet|appoint\w+|veto|treaty|deal|war|attack|nuclear|troops|shutdown|default)\b", re.I)


def score_trade(t, wallet=None):
    """One large trade -> (score, reasons). `wallet` is {"trades": n, "age_days": d} when it was looked up.
    The score is a count of things that are unusual TOGETHER. None of them is evidence of wrongdoing."""
    cash, price, side = t["size"] * t["price"], t["price"], t["side"]
    odds = price if side == "BUY" else 1 - price          # the chance the market gave the side this trader took
    score, why = 0, []
    if odds <= 0.15:
        score += 2
        why.append("$%s on an outcome the market priced at %d%%" % ("{:,.0f}".format(cash), round(odds * 100)))
    elif odds <= 0.3:
        score += 1
        why.append("a large bet against the market (%d%%)" % round(odds * 100))
    if cash >= 50000:
        score += 1
        why.append("very large for this kind of market")
    if _SENSITIVE.search(t.get("title") or ""):
        score += 1
        why.append("the outcome is a decision someone knows before it is public")
    if wallet:
        if wallet["age_days"] <= 7 and wallet["trades"] <= 20:
            score += 2
            why.append("the account is %d day%s old with %d trade%s" % (round(wallet["age_days"]), "" if round(wallet["age_days"]) == 1 else "s",
                                                                      wallet["trades"], "" if wallet["trades"] == 1 else "s"))
        elif wallet["trades"] >= 100:
            score -= 1
            why.append("an established account (100+ trades), which makes this less odd")
    return score, why


def _wallet(addr):
    d = get_json("https://data-api.polymarket.com/v2/trades?user=%s&limit=100" % addr, timeout=15).get("data") or []
    if not d:
        return None
    return {"trades": len(d), "age_days": (now() - min(x["timestamp"] for x in d)) / 86400.0}


def _odd_trades():
    d = get_json("https://data-api.polymarket.com/v2/trades?limit=500&filterType=CASH&filterAmount=5000", timeout=25).get("data") or []
    cand, per = [], {}
    for t in d:
        title = t.get("title") or ""
        if _NOISE.search(title) or not t.get("price") or not t.get("size"):
            continue
        key = (t["proxy_wallet"], t.get("condition_id"), t.get("outcome"))
        per[key] = per.get(key, 0) + 1
        s, why = score_trade(t)
        cand.append([s, why, t, key])
    cand.sort(key=lambda c: -c[0])
    looked = {}
    for c in cand[:10]:                                   # look up only the most unusual wallets, one request each
        w = c[2]["proxy_wallet"]
        if c[0] >= 2 and w not in looked:
            try:
                looked[w] = _wallet(w)
                time.sleep(0.3)
            except Exception:  # noqa: BLE001
                looked[w] = None
    out, seen = [], set()
    for s, why, t, key in cand:
        if key in seen:
            continue
        seen.add(key)
        wl = looked.get(t["proxy_wallet"])
        if wl:
            s, why = score_trade(t, wl)
        if per[key] >= 3:
            s += 1
            why.append("%d large trades the same way by this account" % per[key])
        if s < 3:
            continue
        out.append({"score": s, "why": why, "title": t["title"], "outcome": t.get("outcome"), "side": t["side"],
                    "price": t["price"], "cash": round(t["size"] * t["price"]), "t": t["timestamp"],
                    "wallet": t["proxy_wallet"][:6] + "…" + t["proxy_wallet"][-4:], "name": (t.get("pseudonym") or t.get("name") or "")[:24],
                    "url": "https://polymarket.com/event/" + (t.get("event_slug") or t.get("slug") or "")})
    out.sort(key=lambda o: (-o["score"], -o["cash"]))
    return {"flags": out[:12], "scanned": len(d), "considered": len(cand), "t": now(),
            "note": "Unusual is not illegal. A large long-shot bet can be a hedge, a market maker, or a gambler. "
                    "This flags trades worth a second look; it cannot show what anyone knew."}


def odd_trades():
    return cached("odd_trades", 900, _odd_trades) or {"flags": [], "scanned": 0, "considered": 0}


# ---------------------------------------------------------------------------------------------------------
# Space weather, in detail: the solar wind (Bz), flares, NOAA's scales and alerts, CMEs
# ---------------------------------------------------------------------------------------------------------
def _space():
    with ThreadPoolExecutor(5) as ex:
        f = [ex.submit(get_json, "https://services.swpc.noaa.gov/json/rtsw/rtsw_mag_1m.json", timeout=20),
             ex.submit(get_json, "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json", timeout=20),
             ex.submit(get_json, "https://services.swpc.noaa.gov/json/goes/primary/xray-flares-latest.json", timeout=20),
             ex.submit(get_json, "https://services.swpc.noaa.gov/products/noaa-scales.json", timeout=20),
             ex.submit(get_json, "https://services.swpc.noaa.gov/products/alerts.json", timeout=20)]
        mag, wind, flare, scales, alerts = [x.result() if not x.exception() else None for x in f]
    out = {"t": now()}
    if mag:
        ok = [r for r in mag if r.get("bz_gsm") is not None][:60]         # newest first; the last hour
        if ok:
            out["bz"] = ok[0]["bz_gsm"]
            out["bt"] = ok[0].get("bt")
            out["bz_min_1h"] = min(r["bz_gsm"] for r in ok)
            out["bz_south_min"] = sum(1 for r in ok if r["bz_gsm"] <= -5)   # minutes pointing strongly south
    if wind:
        ok = [r for r in wind if r.get("proton_speed") is not None]
        if ok:
            out["wind_kms"], out["density"] = ok[0]["proton_speed"], ok[0].get("proton_density")
    if flare:
        fl = flare[0]
        out["flare"] = {"now": fl.get("current_class"), "last": fl.get("max_class"), "last_t": ts(fl.get("max_time"))}
    if scales:
        cur, nxt = scales.get("0") or {}, scales.get("1") or {}
        out["scales"] = {k: int((cur.get(k) or {}).get("Scale") or 0) for k in ("R", "S", "G")}
        out["tomorrow"] = {"flare_M": (nxt.get("R") or {}).get("MinorProb"), "flare_X": (nxt.get("R") or {}).get("MajorProb"),
                           "proton": (nxt.get("S") or {}).get("Prob"), "G": (nxt.get("G") or {}).get("Scale")}
    out["alerts"], out["cme"] = [], []
    for a in (alerts or [])[:40]:
        msg = (a.get("message") or "").replace("\r", "")
        head = next((ln.strip() for ln in msg.split("\n") if re.match(r"^(ALERT|WARNING|WATCH|SUMMARY|EXTENDED|CONTINUED|CANCEL)", ln)), None)
        when = ts((a.get("issue_datetime") or "").replace(" ", "T")[:19])
        if not head or not when or now() - when > 72 * HOUR:
            continue
        item = {"t": when, "text": head[:120]}
        speed = re.search(r"Estimate Velocity:\s*(\d+)\s*km/s", msg)
        if "CME" in msg or "Coronal Mass" in msg or speed:
            # A Type II radio burst is the shock wave ahead of a coronal mass ejection: the first sign one has left the sun.
            item["speed_kms"] = int(speed.group(1)) if speed else None
            out["cme"].append(item)
        out["alerts"].append(item)
    out["alerts"] = out["alerts"][:8]
    key = os.environ.get("NASA_API_KEY")
    if key:                                               # NASA's CME catalogue, if the owner has a (free) key
        try:
            d = get_json("https://api.nasa.gov/DONKI/CME?startDate=%s&api_key=%s" % (time.strftime("%Y-%m-%d", time.gmtime(now() - 5 * 86400)), key), timeout=20)
            for c in d[-6:]:
                an = (c.get("cmeAnalyses") or [{}])[-1]
                out["cme"].append({"t": ts(c.get("startTime")), "text": "CME catalogued by NASA" + (", %s" % an.get("type") if an.get("type") else ""),
                                   "speed_kms": an.get("speed"), "half_angle": an.get("halfAngle")})
        except Exception:  # noqa: BLE001
            pass
    if len(out) <= 3:
        raise ValueError("no space-weather feed answered")
    bz, g = out.get("bz_min_1h"), (out.get("scales") or {}).get("G", 0)
    out["state"] = "bad" if g >= 3 or (bz is not None and bz <= -20) else "warn" if g >= 1 or (bz is not None and bz <= -10) or \
        (out.get("scales") or {}).get("R", 0) >= 2 else "ok"
    out["read"] = ("Bz is the north-south tilt of the sun's magnetic field as it reaches Earth. North (positive) and the Earth's field shrugs it off. "
                   "Strongly south (below about -10 nT) for an hour or more, with fast solar wind, is what turns a CME into a geomagnetic storm.")
    return out


def space():
    return cached("space", 600, _space)


# ---------------------------------------------------------------------------------------------------------
# Tsunamis: the two US warning centers' bulletins, and the deep-ocean buoys that detect the wave
# ---------------------------------------------------------------------------------------------------------
_TS_RANK = {"warning": 3, "advisory": 2, "watch": 2, "information": 0, "cancellation": 0}


def parse_tsunami(xml_text, center):
    root = ET.fromstring(xml_text.strip().encode("utf-8"))
    ns = {"a": "http://www.w3.org/2005/Atom", "geo": "http://www.w3.org/2003/01/geo/wgs84_pos#"}
    out = []
    for e in root.findall("a:entry", ns):
        summ = "".join(e.find("a:summary", ns).itertext()) if e.find("a:summary", ns) is not None else ""
        summ = re.sub(r"\s+", " ", summ)
        cat = (re.search(r"Category:\s*(Warning|Advisory|Watch|Information|Cancellation)", summ, re.I) or [None, "Information"])[1].title()
        mag = re.search(r"Magnitude:\s*([\d.]+)", summ)
        lat, lon = e.findtext("geo:lat", None, ns), e.findtext("geo:long", None, ns)
        if lat is None or lon is None:
            continue
        note = re.search(r"Note:\s*(.*?)(?:Definition:|$)", summ)
        out.append({"id": "tsu:%s:%s" % (center, e.findtext("a:updated", "", ns)), "kind": "tsunami", "center": center,
                    "title": re.sub(r"\s+", " ", e.findtext("a:title", "", ns)).strip(), "category": cat, "level": _TS_RANK.get(cat.lower(), 0),
                    "mag": float(mag.group(1)) if mag else None, "lat": float(lat), "lon": float(lon), "t": ts(e.findtext("a:updated", "", ns)),
                    "note": (note.group(1).strip(" *") if note else "")[:220], "conf": "confirmed", "src": "US " + center})
    return out


def _tsunami():
    out, errs = [], 0
    for url, center in (("https://www.tsunami.gov/events/xml/PAAQAtom.xml", "National Tsunami Warning Center"),
                        ("https://www.tsunami.gov/events/xml/PHEBAtom.xml", "Pacific Tsunami Warning Center")):
        try:
            out += parse_tsunami(get_text(url, timeout=20), center)
        except Exception:  # noqa: BLE001
            errs += 1
    if errs == 2:
        raise ValueError("neither warning center answered")
    out = [e for e in out if e["t"] and now() - e["t"] < 7 * 86400]
    out.sort(key=lambda e: (-e["level"], -e["t"]))
    return out


def tsunami():
    return cached("tsunami", 300, _tsunami)


def _buoys():
    x = get_text("https://www.ndbc.noaa.gov/activestations.xml", timeout=25)
    out = []
    for m in re.finditer(r'<station id="([^"]+)" lat="([-\d.]+)" lon="([-\d.]+)"[^>]*name="([^"]*)"[^>]*type="dart"', x):
        out.append({"kind": "buoy", "id": "dart:" + m.group(1), "station": m.group(1), "lat": float(m.group(2)), "lon": float(m.group(3)),
                    "name": m.group(4), "conf": "confirmed", "src": "NOAA NDBC",
                    "url": "https://www.ndbc.noaa.gov/station_page.php?station=" + m.group(1)})
    if not out:
        raise ValueError("no tsunami buoys in the station list")
    return out


def buoys():
    return cached("buoys", 7 * 86400, _buoys) or []


# ---------------------------------------------------------------------------------------------------------
# Cyber: what the internet's sensors are seeing
# ---------------------------------------------------------------------------------------------------------
PORTS = {21: "FTP", 22: "SSH", 23: "Telnet", 25: "Mail", 53: "DNS", 80: "Web", 123: "NTP", 443: "Web (TLS)", 445: "Windows file sharing",
         1433: "SQL Server", 3306: "MySQL", 3389: "Remote Desktop", 5060: "VoIP", 5900: "VNC", 6379: "Redis", 8080: "Web proxy",
         8000: "Web (alt)", 8443: "Web (TLS, alt)", 2222: "SSH (alt)", 5555: "Android debug", 7547: "Router management", 37215: "Router (Huawei)"}


def _cyber():
    day = time.strftime("%Y-%m-%d", time.gmtime(now() - 86400))          # yesterday is the last complete day
    out = {"t": now(), "day": day}
    try:
        out["infocon"] = get_json("https://isc.sans.edu/api/infocon?json", timeout=15).get("status")
    except Exception:  # noqa: BLE001
        out["infocon"] = None
    try:
        p = get_json("https://isc.sans.edu/api/topports/records/10/%s?json" % day, timeout=20)
        rows = [v for k, v in p.items() if isinstance(v, dict) and "targetport" in v]
        out["ports"] = [{"port": r["targetport"], "service": PORTS.get(r["targetport"], "port %d" % r["targetport"]), "records": r["records"],
                         "sources": r.get("sources")} for r in sorted(rows, key=lambda r: r["rank"])][:8]
    except Exception:  # noqa: BLE001
        out["ports"] = []
    try:
        srcs = get_json("https://isc.sans.edu/api/sources/attacks/10/%s?json" % day, timeout=20)[:10]
        known = store().get("ip_country", {})
        for s in srcs[:10]:                               # where each top source is hosted: one lookup, remembered
            if s["ip"] not in known:
                try:
                    d = get_json("https://isc.sans.edu/api/ip/%s?json" % s["ip"], timeout=10).get("ip") or {}
                    known[s["ip"]] = [d.get("ascountry") or "?", (d.get("asname") or "")[:40]]
                    time.sleep(0.4)
                except Exception:  # noqa: BLE001
                    break
        store().set("ip_country", dict(list(known.items())[-400:]))
        out["sources"] = [{"ip": s["ip"], "attacks": s["attacks"], "country": (known.get(s["ip"]) or ["?", ""])[0],
                           "network": (known.get(s["ip"]) or ["?", ""])[1], "first": s.get("firstseen")} for s in srcs]
        tally = {}
        for s in out["sources"]:
            tally[s["country"]] = tally.get(s["country"], 0) + s["attacks"]
        out["source_countries"] = sorted(tally.items(), key=lambda kv: -kv[1])[:6]
    except Exception:  # noqa: BLE001
        out["sources"], out["source_countries"] = [], []
    try:
        k = get_json("https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json", timeout=25)["vulnerabilities"]
        cut = time.strftime("%Y-%m-%d", time.gmtime(now() - 14 * 86400))
        new = sorted([v for v in k if v.get("dateAdded", "") >= cut], key=lambda v: v["dateAdded"], reverse=True)
        out["exploited"] = [{"id": v["cveID"], "vendor": v["vendorProject"], "product": v["product"], "name": v.get("vulnerabilityName", "")[:90],
                             "added": v["dateAdded"], "ransomware": v.get("knownRansomwareCampaignUse") == "Known"} for v in new[:10]]
    except Exception:  # noqa: BLE001
        out["exploited"] = []
    for key, fn in (("attackers", attackers), ("ransomware", ransomware), ("ddos", ddos)):
        try:
            out[key] = fn()
        except Exception:  # noqa: BLE001
            out[key] = None
    if not (out["infocon"] or out["ports"] or out["sources"] or out["exploited"] or out["attackers"] or out["ransomware"]):
        raise ValueError("no cyber feed answered")
    out["state"] = {"green": "ok", "yellow": "warn", "orange": "bad", "red": "bad"}.get(out["infocon"] or "", "none")
    out["limits"] = ("An attacker's country is where the attacking address is registered, which is rarely where the person behind it sits: "
                     "most are hijacked machines and rented servers. "
                     + ("" if out.get("ddos") else "DDoS origins and targets need a free Cloudflare Radar token (CLOUDFLARE_RADAR_TOKEN). ")
                     + ("Check Point's live threat map is sampled every 10 minutes and kept in memory only, because their copyright "
                        "notice does not allow storing it; VANTAGE_CHECKPOINT=0 turns it off." if checkpoint_enabled() else
                        "Check Point's live threat map is turned off (VANTAGE_CHECKPOINT=0)."))
    return out


def cyber():
    return cached("cyber", 3600, _cyber)


# ---------------------------------------------------------------------------------------------------------
# Who is the press covering more, or less, than it was?
# ---------------------------------------------------------------------------------------------------------
_NAMES = None


def _names():
    global _NAMES
    if _NAMES is None:
        extra = {"United States": r"united states|u\.s\.|\bUS\b|america(?:n)?s?|washington", "Russia": r"russia(?:n)?s?|moscow|kremlin",
                 "China": r"china|chinese|beijing", "United Kingdom": r"britain|british|\bUK\b|united kingdom", "Israel": r"israel(?:i)?s?",
                 "Iran": r"iran(?:ian)?s?|tehran", "Ukraine": r"ukrain(?:e|ian)s?|kyiv", "Palestine": r"palestin(?:e|ian)s?|gaza|west bank",
                 "North Korea": r"north korea(?:n)?|pyongyang", "South Korea": r"south korea(?:n)?|seoul", "Germany": r"german(?:y|s)?|berlin",
                 "France": r"france|french|paris", "Taiwan": r"taiwan(?:ese)?|taipei", "India": r"india(?:n)?s?|new delhi", "Turkey": r"turkey|türkiye|turkish|ankara",
                 "European Union": r"european union|\bEU\b|brussels", "NATO": r"\bNATO\b", "United Nations": r"united nations|\bUN\b"}
        _NAMES = []
        for c in list(dict.fromkeys(list(extra) + list(world.CENTROID))):
            pat = extra.get(c) or re.escape(c.lower())
            flags = 0 if re.search(r"\\b[A-Z]{2,}", pat) else re.I
            _NAMES.append((c, re.compile(r"(?<![A-Za-z])(?:" + pat + r")(?![A-Za-z])", flags)))
    return _NAMES


_HOME = {"UK": "United Kingdom", "US": "United States", "FR": "France", "DE": "Germany", "RU": "Russia", "CN": "China", "HK": "China",
         "QA": "Qatar", "UA": "Ukraine", "NL": "Netherlands"}


def attention(items, at=None):
    """Stories naming each country in the last 24 hours, against that country's own usual count.

    The usual count comes from Vantage's own record (one reading every six hours, kept three weeks), not from
    the feeds, because a feed only holds its newest few dozen stories and so always looks busier "now".
    Until there are four earlier readings a day or more old, it says it is still learning."""
    at = at or now()
    by_src = {s["id"]: s for s in sources.news_sources()}
    cnt = {}
    for it in items:
        age = at - it["t"]
        if age < 0 or age > 24 * HOUR:
            continue
        text = it["title"] + " " + it.get("summary", "")
        src = by_src.get(it["src"], {})
        for name, rx in _names():
            if rx.search(text):
                c = cnt.setdefault(name, [0, 0, 0, set()])            # stories, by foreign outlets, of those state-funded, outlets
                c[0] += 1
                c[3].add(it["src"])
                if _HOME.get(src.get("country")) != name:             # an outlet covering its own country is not an oddity
                    c[1] += 1
                    c[2] += 1 if src.get("funding") == "state" else 0
    hist = store().get("attention_hist", [])                          # [[bucket time, {name: count}], ...]
    bucket = int(at // (6 * HOUR)) * 6 * HOUR
    snap = {n: c[0] for n, c in cnt.items()}
    if hist and hist[-1][0] == bucket:
        hist[-1][1] = snap
    else:
        hist.append([bucket, snap])
    hist = hist[-84:]
    store().set("attention_hist", hist)
    old = [h[1] for h in hist if h[0] <= bucket - 24 * HOUR]
    learning = len(old) < 4
    rows = []
    for name in set(cnt) | ({n for h in old for n in h} if not learning else set()):
        n, foreign, st, outlets = cnt.get(name, [0, 0, 0, set()])
        r = {"name": name, "now": n, "outlets": len(outlets), "state_share": round(st / float(foreign), 2) if foreign >= 5 else None}
        if not learning:
            vals = sorted(h.get(name, 0) for h in old)
            base = vals[len(vals) // 2]
            r["usual"], r["z"] = base, round((n - base) / ((base + 1) ** 0.5), 1)
        rows.append(r)
    more = sorted([r for r in rows if r.get("z", 0) >= 2.5 and r["now"] >= 4], key=lambda r: -r["z"])[:8]
    less = sorted([r for r in rows if r.get("usual", 0) >= 4 and r["now"] <= r["usual"] * 0.4], key=lambda r: r["z"])[:6]
    # A third of the outlets read here are state-funded, so a high share is normal. Only a share well above
    # the sample's own typical share is worth pointing at.
    tot_f = sum(c[1] for c in cnt.values())
    typical = sum(c[2] for c in cnt.values()) / float(tot_f) if tot_f else 0.0
    odd = sorted([r for r in rows if r["state_share"] is not None and r["state_share"] >= min(0.95, typical + 0.25)], key=lambda r: -r["now"])[:5]
    return {"more": more, "less": less, "state_heavy": odd, "top": sorted(rows, key=lambda r: -r["now"])[:10], "outlets": len(by_src),
            "learning": learning, "readings": len(old), "state_typical": round(typical, 2),
            "note": "Stories in the last 24 hours naming the country, in the %d outlets Vantage reads, against that country's own usual "
                    "count. A small sample: it shows what these feeds are doing, not the whole press." % len(by_src)}


# ---------------------------------------------------------------------------------------------------------
# For fun
# ---------------------------------------------------------------------------------------------------------
_PNG = {}


def lhc_image():
    """CERN's own "LHC Page 1" status screen, as an image. Vantage shows it; it does not read numbers off it."""
    hit = _PNG.get("lhc")
    if hit and now() - hit[0] < 300:
        return hit[1]
    try:
        img = http_get("https://vistar-capture.s3.cern.ch/lhc1.png", timeout=15)
        if img[:4] != b"\x89PNG":
            raise ValueError("not a PNG")
        _PNG["lhc"] = (now(), img)
        store().set("snap:lhc", {"t": now(), "ok_t": now(), "err": None, "data": True, "ttl": 300})
        return img
    except Exception as e:  # noqa: BLE001
        store().set("snap:lhc", dict(store().get("snap:lhc") or {}, t=now(), err="%s: %s" % (type(e).__name__, str(e)[:100])))
        return hit[1] if hit else None


def _ufo():
    x = get_text("https://www.reddit.com/r/UFOs/new/.rss?limit=50", timeout=20)
    root = ET.fromstring(x.encode("utf-8"))
    ns = {"a": "http://www.w3.org/2005/Atom"}
    posts = []
    for e in root.findall("a:entry", ns):
        link = e.find("a:link", ns)
        posts.append({"title": strip_html(e.findtext("a:title", "", ns))[:140], "url": link.get("href") if link is not None else "",
                      "t": ts(e.findtext("a:published", "", ns) or e.findtext("a:updated", "", ns)) or now()})
    if not posts:
        raise ValueError("no posts")
    span = max(1.0, (now() - min(p["t"] for p in posts)) / HOUR)
    sight = [p for p in posts if re.search(r"\b(sighting|saw|seen|spotted|filmed|footage|video|orb|lights?|triangle|witness\w*|caught)\b", p["title"], re.I)]
    return {"per_day": round(len(posts) / span * 24), "sightings_per_day": round(len(sight) / span * 24), "latest": (sight or posts)[:8], "t": now(),
            "note": "Posts on Reddit's r/UFOs, not verified sightings. The count says how chatty the forum is; nothing more."}


def ufo():
    return cached("ufo", 1800, _ufo)


# ---------------------------------------------------------------------------------------------------------
# Cyber, in depth: who is attacking (open blocklists, placed by country), ransomware, DDoS, a live threat map
# ---------------------------------------------------------------------------------------------------------
import bisect  # noqa: E402
import gzip  # noqa: E402
import json as _json  # noqa: E402
import socket  # noqa: E402
import struct  # noqa: E402
import urllib.request  # noqa: E402

CC = {"US": "United States", "CN": "China", "RU": "Russia", "DE": "Germany", "NL": "Netherlands", "GB": "United Kingdom", "FR": "France", "IN": "India",
      "BR": "Brazil", "VN": "Vietnam", "ID": "Indonesia", "KR": "South Korea", "JP": "Japan", "SG": "Singapore", "HK": "Hong Kong", "TW": "Taiwan",
      "IR": "Iran", "TR": "Turkey", "UA": "Ukraine", "PL": "Poland", "IT": "Italy", "ES": "Spain", "CA": "Canada", "AU": "Australia", "MX": "Mexico",
      "AR": "Argentina", "TH": "Thailand", "PK": "Pakistan", "BD": "Bangladesh", "EG": "Egypt", "ZA": "South Africa", "RO": "Romania", "BG": "Bulgaria",
      "SE": "Sweden", "CH": "Switzerland", "LT": "Lithuania", "IL": "Israel", "PT": "Portugal", "CO": "Colombia", "KP": "North Korea", "SA": "Saudi Arabia",
      "AE": "United Arab Emirates", "MY": "Malaysia", "PH": "Philippines", "FI": "Finland", "CZ": "Czechia", "AT": "Austria", "BE": "Belgium", "IE": "Ireland",
      "MD": "Moldova", "KZ": "Kazakhstan", "SC": "Seychelles", "PA": "Panama", "NG": "Nigeria", "CL": "Chile", "PE": "Peru", "GR": "Greece", "HU": "Hungary"}
_GEO = {"starts": None, "rows": None}


def _ip_int(ip):
    try:
        return struct.unpack("!I", socket.inet_aton(ip.strip()))[0]
    except (OSError, struct.error, AttributeError):
        return None


def load_geo(raw_gz=None):
    """iptoasn.com's public-domain table of which country each block of addresses is registered in.
    Fetched once a month and kept on disk. `raw_gz` lets a test supply it."""
    if _GEO["rows"] is not None and raw_gz is None:
        return True
    path = os.path.join(store().path, "ip2country-v4.tsv.gz") if store().mode == "file" else None
    try:
        if raw_gz is None:
            if path and os.path.exists(path) and now() - os.path.getmtime(path) < 30 * 86400:
                raw_gz = open(path, "rb").read()
            else:
                raw_gz = http_get("https://iptoasn.com/data/ip2country-v4.tsv.gz", timeout=60)
                if path:
                    with open(path, "wb") as fh:
                        fh.write(raw_gz)
        starts, rows = [], []
        for line in gzip.decompress(raw_gz).decode("ascii", "replace").split("\n"):
            p = line.split("\t")
            if len(p) < 3 or p[2] in ("None", ""):
                continue
            a, b = _ip_int(p[0]), _ip_int(p[1])
            if a is not None and b is not None:
                starts.append(a)
                rows.append((b, p[2]))
        _GEO["starts"], _GEO["rows"] = starts, rows
        return bool(rows)
    except Exception:  # noqa: BLE001
        return False


def country_of_ip(ip):
    n = _ip_int(ip)
    if n is None or not _GEO["rows"]:
        return None
    i = bisect.bisect_right(_GEO["starts"], n) - 1
    return _GEO["rows"][i][1] if i >= 0 and n <= _GEO["rows"][i][0] else None


BLOCKLISTS = [("blocklist.de", "https://lists.blocklist.de/lists/all.txt", "Servers that reported being attacked in the last 48 hours"),
              ("CINS Army", "https://cinsscore.com/list/ci-badguys.txt", "Addresses rated malicious by Sentinel IPS sensors"),
              ("Emerging Threats", "https://rules.emergingthreats.net/blockrules/compromised-ips.txt", "Hosts known to be compromised")]
BL_KINDS = [("ssh", "SSH logins"), ("mail", "Mail servers"), ("apache", "Web servers"), ("bots", "Bots and spam"), ("bruteforcelogin", "Web logins"),
            ("strongips", "Persistent (2+ months)")]


def _ips(text):
    return {ln.strip() for ln in text.split("\n") if ln and ln[0].isdigit() and "/" not in ln}


def _attackers():
    seen, per_list = set(), []
    for name, url, what in BLOCKLISTS:
        try:
            ips = _ips(get_text(url, timeout=30))
            per_list.append({"name": name, "what": what, "n": len(ips)})
            seen |= ips
        except Exception:  # noqa: BLE001
            per_list.append({"name": name, "what": what, "n": None})
    if not seen:
        raise ValueError("no blocklist answered")
    kinds = []
    for key, label in BL_KINDS:
        try:
            kinds.append({"kind": label, "n": len(_ips(get_text("https://lists.blocklist.de/lists/%s.txt" % key, timeout=20)))})
        except Exception:  # noqa: BLE001
            pass
    placed = load_geo()
    tally, unplaced = {}, 0
    for ip in seen:
        cc = country_of_ip(ip) if placed else None
        if cc:
            tally[cc] = tally.get(cc, 0) + 1
        else:
            unplaced += 1
    top = sorted(tally.items(), key=lambda kv: -kv[1])[:12]
    n = float(len(seen) - unplaced) or 1.0
    return {"t": now(), "total": len(seen), "lists": per_list, "kinds": kinds, "placed": placed,
            "countries": [{"cc": c, "name": CC.get(c, c), "n": k, "share": round(k / n, 3)} for c, k in top]}


def attackers():
    return cached("attackers", 6 * 3600, _attackers)


_TLD = {"uk": "GB"}


def _ransomware():
    d = get_json("https://www.ransomlook.io/api/recent", timeout=25)
    cut = now() - 7 * 86400
    rows = []
    for p in d:
        t = ts((p.get("discovered") or "")[:19].replace(" ", "T"))
        if not t or t < cut:
            continue
        title = (p.get("post_title") or "").strip()
        m = re.search(r"\.([a-z]{2})$", title.lower())               # a victim listed by its web address: the country code at the end
        cc = (_TLD.get(m.group(1), m.group(1).upper()) if m else None)
        rows.append({"victim": title[:60], "group": p.get("group_name") or "?", "t": t, "cc": cc if cc in CC else None})
    if not rows:
        raise ValueError("no recent posts")
    groups, places = {}, {}
    for r in rows:
        groups[r["group"]] = groups.get(r["group"], 0) + 1
        if r["cc"]:
            places[r["cc"]] = places.get(r["cc"], 0) + 1
    rows.sort(key=lambda r: -r["t"])
    return {"t": now(), "n": len(rows), "groups": sorted(groups.items(), key=lambda kv: -kv[1])[:8],
            "countries": [(CC.get(c, c), k) for c, k in sorted(places.items(), key=lambda kv: -kv[1])[:6]],
            "latest": rows[:10], "capped": len(d) >= 100,
            "note": "Victims are organisations that ransomware groups named on their own leak sites, as tracked by ransomlook.io. "
                    "A group naming a victim is the group's claim. Countries are only known where the victim is listed by a web address ending in a country code."}


def ransomware():
    return cached("ransomware", 3 * 3600, _ransomware)


def _ddos():
    """Real DDoS data: Cloudflare Radar, which needs a free API token (CLOUDFLARE_RADAR_TOKEN).
    NOT TESTED against the live API: written from Cloudflare's documentation and checked only with a made-up reply."""
    tok = os.environ.get("CLOUDFLARE_RADAR_TOKEN")
    if not tok:
        return None
    out = {"t": now(), "src": "Cloudflare Radar"}
    for key, path in (("net_origin", "layer3/top/locations/origin"), ("net_target", "layer3/top/locations/target"),
                      ("web_origin", "layer7/top/locations/origin"), ("web_target", "layer7/top/locations/target")):
        try:
            d = get_json("https://api.cloudflare.com/client/v4/radar/attacks/%s?dateRange=1d&limit=8&format=json" % path, timeout=20,
                         headers={"Authorization": "Bearer " + tok})
            res = d.get("result") or {}
            rows = next((v for k, v in res.items() if isinstance(v, list)), [])
            out[key] = [(next((r[k] for k in r if k.lower().endswith("countryname")), None) or next((r[k] for k in r if k.lower().endswith("alpha2")), "?"),
                         round(float(r.get("value") or 0), 1)) for r in rows[:8]]
        except Exception:  # noqa: BLE001
            out[key] = []
    if not any(out[k] for k in ("net_origin", "net_target", "web_origin", "web_target")):
        raise ValueError("Cloudflare Radar returned nothing (check the token has Radar read access)")
    return out


def ddos():
    return cached("ddos", 3600, _ddos) if os.environ.get("CLOUDFLARE_RADAR_TOKEN") else None


# The live stream behind threatmap.checkpoint.com. It is open (no login, no key). Check Point's copyright notice
# says its material may not be reproduced or stored without written consent, so Vantage keeps the sample in
# memory only (never written to disk or Redis), labels it, and links to their map. On by default at the owner's
# request; VANTAGE_CHECKPOINT=0 turns it off.
_CP = {"t": 0, "data": None, "busy": False}


def parse_checkpoint(text):
    ev = []
    for m in re.finditer(r"event:attack\s*\ndata:(\{.*?\})\s*\n", text):
        try:
            ev.append(_json.loads(m.group(1)))
        except ValueError:
            pass
    today = None
    c = re.search(r'data:(\{"recentPeriod".*?\})', text)
    if c:
        try:
            today = _json.loads(c.group(1)).get("today")
        except ValueError:
            pass

    def top(key):
        t = {}
        for e in ev:
            k = e.get(key)
            if k:
                t[k] = t.get(k, 0) + int(e.get("a_c") or 1)
        return sorted(t.items(), key=lambda kv: -kv[1])[:8]
    arcs = [{"kind": "cyber", "lat": e["s_la"], "lon": e["s_lo"], "to": [e["d_la"], e["d_lo"]], "name": (e.get("a_n") or "")[:60], "type": e.get("a_t"),
             "from_cc": e.get("s_co"), "to_cc": e.get("d_co")} for e in ev if e.get("s_la") is not None and e.get("d_la") is not None][:60]
    return {"events": len(ev), "today": today, "attackers": [(CC.get(c_, c_), n) for c_, n in top("s_co")], "targets": [(CC.get(c_, c_), n) for c_, n in top("d_co")],
            "names": top("a_n")[:6], "types": top("a_t"), "arcs": arcs}


def checkpoint_enabled():
    return os.environ.get("VANTAGE_CHECKPOINT", "1") != "0"


def _cp_read(seconds):
    """Read the live stream for `seconds` and return the raw text. Separate so a test can stand in for it."""
    import core as _core
    buf, end = b"", time.time() + seconds
    try:
        req = urllib.request.Request("https://threatmap-api.checkpoint.com/ThreatMap/api/feed", headers={"User-Agent": _core.UA, "Accept": "text/event-stream"})
        with urllib.request.urlopen(req, timeout=seconds + 3, context=_core._ctx()) as r:
            while time.time() < end and len(buf) < 400000:
                chunk = r.read1(8192)
                if not chunk:
                    break
                buf += chunk
    except Exception:  # noqa: BLE001  a timeout mid-stream is how a stream ends; keep what arrived
        pass
    return buf.decode("utf-8", "replace")


def _cp_sample(seconds):
    try:
        text = _cp_read(seconds)
        if text:
            d = parse_checkpoint(text)
            d.update(t=now(), seconds=seconds, src="Check Point ThreatCloud map", url="https://threatmap.checkpoint.com/",
                     note="A %d-second sample of Check Point's live map, which is itself a sample of what their products block. "
                          "It shows the flavour of the moment, not totals. Kept in memory only; see their map for the real thing." % seconds)
            _CP.update(t=now(), data=d)
    finally:
        _CP["busy"] = False


def checkpoint(seconds=15, wait=False):
    """The latest sample, never blocking a page: when it is over 10 minutes old a fresh one is read in the
    background and the old one (or nothing, the first time) is returned meanwhile. `wait=True` reads now."""
    if not checkpoint_enabled():
        return None
    if (not _CP["data"] or now() - _CP["t"] >= 600) and not _CP["busy"]:
        _CP["busy"] = True
        if wait:
            _cp_sample(seconds)
        else:
            threading.Thread(target=_cp_sample, args=(seconds,), daemon=True, name="vantage-checkpoint").start()
    return _CP["data"]
