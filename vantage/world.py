"""World picture: whose aircraft is that, where the known bases are, and where wars are being fought.

Everything here is public record:
  - Aircraft country: every aircraft's 24-bit address comes from a block ICAO assigns to a state, so the
    address says where the airframe is REGISTERED. That is usually, not always, who operates it (NATO's
    AWACS fly on Luxembourg addresses). Blocks below were checked against a live OpenSky feed.
  - Bases: a short list of large, long-established bases whose locations are in any atlas or on Wikipedia.
    Not an order of battle, and not what is stationed there today.
  - Wars: Wikipedia's "List of ongoing armed conflicts" (its tiers are by deaths in the current or previous
    year), plus the belligerents from each war article's infobox. Crowd-edited: it can be wrong or out of
    date, so every conflict links to its article and the app says where it came from.

What this cannot give you: most militaries do not broadcast. Outside NATO-style air forces, the aircraft
you see are a small, unrepresentative slice (transports, tankers, VIP flights). Ground forces and most
navies are invisible to every feed here.
"""
import re
import time
from urllib.parse import quote

from core import cached, get_json, now, store

# ---- ICAO 24-bit address blocks -> state of registration ----
_BLOCKS = [
    (0xA00000, 0xAFFFFF, "United States"), (0xC00000, 0xC3FFFF, "Canada"), (0x400000, 0x43FFFF, "United Kingdom"),
    (0x3C0000, 0x3FFFFF, "Germany"), (0x380000, 0x3BFFFF, "France"), (0x300000, 0x33FFFF, "Italy"),
    (0x340000, 0x37FFFF, "Spain"), (0x100000, 0x1FFFFF, "Russia"), (0x780000, 0x7BFFFF, "China"),
    (0x7C0000, 0x7FFFFF, "Australia"), (0x800000, 0x83FFFF, "India"), (0x840000, 0x87FFFF, "Japan"),
    (0x718000, 0x71FFFF, "South Korea"), (0x720000, 0x727FFF, "North Korea"), (0x4B8000, 0x4BFFFF, "Turkey"),
    (0x738000, 0x73FFFF, "Israel"), (0x730000, 0x737FFF, "Iran"), (0x710000, 0x717FFF, "Saudi Arabia"),
    (0x896000, 0x896FFF, "United Arab Emirates"), (0x06A000, 0x06A3FF, "Qatar"), (0x706000, 0x706FFF, "Kuwait"),
    (0x740000, 0x747FFF, "Jordan"), (0x010000, 0x017FFF, "Egypt"), (0x728000, 0x72FFFF, "Iraq"),
    (0x778000, 0x77FFFF, "Syria"), (0x748000, 0x74FFFF, "Lebanon"), (0x890000, 0x890FFF, "Yemen"),
    (0x70C000, 0x70C3FF, "Oman"), (0x894000, 0x894FFF, "Bahrain"), (0x760000, 0x767FFF, "Pakistan"),
    (0x700000, 0x700FFF, "Afghanistan"), (0x488000, 0x48FFFF, "Poland"), (0x480000, 0x487FFF, "Netherlands"),
    (0x448000, 0x44FFFF, "Belgium"), (0x458000, 0x45FFFF, "Denmark"), (0x478000, 0x47FFFF, "Norway"),
    (0x4A8000, 0x4AFFFF, "Sweden"), (0x460000, 0x467FFF, "Finland"), (0x468000, 0x46FFFF, "Greece"),
    (0x4B0000, 0x4B7FFF, "Switzerland"), (0x440000, 0x447FFF, "Austria"), (0x498000, 0x49FFFF, "Czechia"),
    (0x470000, 0x477FFF, "Hungary"), (0x4A0000, 0x4A7FFF, "Romania"), (0x450000, 0x457FFF, "Bulgaria"),
    (0x490000, 0x497FFF, "Portugal"), (0x4CA000, 0x4CAFFF, "Ireland"), (0x4D0000, 0x4D03FF, "Luxembourg"),
    (0x4C0000, 0x4C7FFF, "Serbia"), (0x501C00, 0x501FFF, "Croatia"), (0x505C00, 0x505FFF, "Slovakia"),
    (0x503C00, 0x503FFF, "Lithuania"), (0x502C00, 0x502FFF, "Latvia"), (0x511000, 0x5113FF, "Estonia"),
    (0x508000, 0x50FFFF, "Ukraine"), (0x510000, 0x5103FF, "Belarus"), (0x514000, 0x5143FF, "Georgia"),
    (0x600000, 0x6003FF, "Armenia"), (0x600800, 0x600BFF, "Azerbaijan"), (0x683000, 0x6833FF, "Kazakhstan"),
    (0x768000, 0x76FFFF, "Singapore"), (0x899000, 0x8993FF, "Taiwan"), (0x8A0000, 0x8A7FFF, "Indonesia"),
    (0x880000, 0x887FFF, "Thailand"), (0x888000, 0x88FFFF, "Vietnam"), (0x758000, 0x75FFFF, "Philippines"),
    (0x750000, 0x757FFF, "Malaysia"), (0x704000, 0x704FFF, "Myanmar"), (0xC80000, 0xC87FFF, "New Zealand"),
    (0xE40000, 0xE7FFFF, "Brazil"), (0xE00000, 0xE3FFFF, "Argentina"), (0xE80000, 0xE80FFF, "Chile"),
    (0x0AC000, 0x0ACFFF, "Colombia"), (0x0D0000, 0x0D7FFF, "Mexico"), (0x0D8000, 0x0DFFFF, "Venezuela"),
    (0x008000, 0x00FFFF, "South Africa"), (0x0A0000, 0x0A7FFF, "Algeria"), (0x020000, 0x027FFF, "Morocco"),
    (0x028000, 0x02FFFF, "Tunisia"), (0x018000, 0x01FFFF, "Libya"), (0x064000, 0x064FFF, "Nigeria"),
    (0x040000, 0x040FFF, "Ethiopia"), (0x04C000, 0x04CFFF, "Kenya"), (0x07C000, 0x07CFFF, "Sudan"),
]


def country_of(hexaddr):
    try:
        n = int(str(hexaddr).lstrip("~"), 16)
    except (TypeError, ValueError):
        return None
    for lo, hi, name in _BLOCKS:
        if lo <= n <= hi:
            return name
    return None


# ---- well-known bases (public record). kind: air | naval | joint ----
BASES = [
    ("Ramstein Air Base", "United States", "air", 49.44, 7.60), ("Incirlik Air Base", "United States / Turkey", "air", 37.00, 35.43),
    ("Al Udeid Air Base", "United States / Qatar", "air", 25.12, 51.31), ("Naval Support Activity Bahrain", "United States", "naval", 26.21, 50.61),
    ("Diego Garcia", "United States / United Kingdom", "joint", -7.31, 72.41), ("Kadena Air Base", "United States", "air", 26.36, 127.77),
    ("Yokosuka", "United States / Japan", "naval", 35.29, 139.67), ("Andersen AFB, Guam", "United States", "air", 13.58, 144.93),
    ("Camp Humphreys", "United States", "joint", 36.97, 127.03), ("Camp Lemonnier, Djibouti", "United States", "joint", 11.55, 43.15),
    ("Naval Station Rota", "United States / Spain", "naval", 36.64, -6.35), ("Souda Bay", "United States / Greece", "naval", 35.53, 24.15),
    ("RAF Lakenheath", "United States / United Kingdom", "air", 52.41, 0.56), ("Pituffik Space Base", "United States", "air", 76.53, -68.70),
    ("Al Dhafra Air Base", "United Arab Emirates / United States / France", "air", 24.25, 54.55), ("Naval Station Norfolk", "United States", "naval", 36.95, -76.33),
    ("Pearl Harbor-Hickam", "United States", "joint", 21.35, -157.95), ("NATO AWACS, Geilenkirchen", "NATO", "air", 50.96, 6.04),
    ("RAF Akrotiri", "United Kingdom", "air", 34.59, 32.99), ("HMNB Clyde (Faslane)", "United Kingdom", "naval", 56.07, -4.82),
    ("Toulon", "France", "naval", 43.10, 5.93), ("Khmeimim Air Base", "Russia", "air", 35.40, 35.95), ("Tartus", "Russia", "naval", 34.89, 35.89),
    ("Sevastopol", "Russia", "naval", 44.62, 33.53), ("Baltiysk (Kaliningrad)", "Russia", "naval", 54.65, 19.89),
    ("Severomorsk", "Russia", "naval", 69.07, 33.42), ("Vladivostok", "Russia", "naval", 43.11, 131.90), ("Engels Air Base", "Russia", "air", 51.48, 46.21),
    ("Olenya Air Base", "Russia", "air", 68.15, 33.46), ("PLA Support Base, Djibouti", "China", "naval", 11.59, 43.06),
    ("Yulin Naval Base, Hainan", "China", "naval", 18.22, 109.55), ("Fiery Cross Reef", "China", "joint", 9.55, 112.89),
    ("Subi Reef", "China", "joint", 10.92, 114.08), ("Mischief Reef", "China", "joint", 9.90, 115.53), ("Qingdao", "China", "naval", 36.07, 120.32),
    ("Zhanjiang", "China", "naval", 21.20, 110.40), ("INS Kadamba (Karwar)", "India", "naval", 14.76, 74.13), ("Visakhapatnam", "India", "naval", 17.69, 83.28),
    ("Bandar Abbas", "Iran", "naval", 27.15, 56.21), ("Nevatim Air Base", "Israel", "air", 31.21, 35.01), ("Karachi", "Pakistan", "naval", 24.83, 66.97),
    ("Kure", "Japan", "naval", 34.23, 132.55), ("Busan", "South Korea", "naval", 35.10, 129.10), ("RAAF Darwin", "Australia", "air", -12.41, 130.88),
    ("HMAS Stirling", "Australia", "naval", -32.24, 115.69), ("Aksaz Naval Base", "Turkey", "naval", 36.83, 28.39),
]


def bases():
    return [{"kind": "base", "id": "base:%d" % i, "name": n, "who": w, "type": t, "lat": la, "lon": lo, "conf": "confirmed",
             "src": "Public record", "note": "A long-established base. Shown for orientation; this is not what is stationed there today."}
            for i, (n, w, t, la, lo) in enumerate(BASES)]


# ---- country centroids (for placing a war on the map) ----
CENTROID = {
    "Afghanistan": (33.9, 67.7), "Algeria": (28.0, 2.6), "Angola": (-12.3, 17.5), "Armenia": (40.2, 45.0), "Azerbaijan": (40.3, 47.7),
    "Bahrain": (26.07, 50.55), "Bangladesh": (23.7, 90.3), "Belarus": (53.5, 28.0), "Benin": (9.6, 2.3), "Burkina Faso": (12.3, -1.6),
    "Burundi": (-3.4, 29.9), "Cameroon": (5.7, 12.7), "Central African Republic": (6.6, 20.9), "Chad": (15.4, 18.7), "China": (35.0, 103.8),
    "Colombia": (4.1, -72.9), "Democratic Republic of the Congo": (-2.9, 23.6), "DR Congo": (-2.9, 23.6), "Republic of the Congo": (-0.8, 15.2),
    "Ecuador": (-1.4, -78.4), "Egypt": (26.5, 29.9), "Eritrea": (15.2, 39.1), "Ethiopia": (8.6, 39.6), "Georgia": (42.2, 43.4), "Ghana": (7.9, -1.2),
    "Haiti": (19.0, -72.7), "Honduras": (14.8, -86.6), "India": (22.9, 79.6), "Indonesia": (-2.2, 117.3), "Iran": (32.6, 54.3), "Iraq": (33.0, 43.7),
    "Israel": (31.4, 35.0), "Ivory Coast": (7.6, -5.6), "Jamaica": (18.1, -77.3), "Jordan": (31.3, 36.8), "Kenya": (0.5, 37.9), "Kuwait": (29.3, 47.6),
    "Lebanon": (33.9, 35.9), "Libya": (27.0, 18.0), "Mali": (17.3, -3.5), "Mauritania": (20.3, -10.3), "Mexico": (23.9, -102.5), "Mozambique": (-17.3, 35.5),
    "Myanmar": (21.2, 96.5), "Niger": (17.4, 9.4), "Nigeria": (9.6, 8.1), "North Korea": (40.2, 127.2), "Oman": (20.6, 56.1), "Pakistan": (29.9, 69.4),
    "Palestine": (31.9, 35.2), "Papua New Guinea": (-6.5, 145.2), "Peru": (-9.2, -74.4), "Philippines": (12.9, 122.9), "Qatar": (25.3, 51.2),
    "Russia": (55.0, 45.0), "Rwanda": (-2.0, 29.9), "Saudi Arabia": (24.1, 44.5), "Senegal": (14.4, -14.5), "Somalia": (4.8, 45.9), "South Africa": (-29.0, 25.1),
    "South Korea": (36.4, 127.8), "South Sudan": (7.3, 30.3), "Sudan": (15.6, 30.0), "Syria": (35.0, 38.5), "Tajikistan": (38.5, 71.0), "Tanzania": (-6.3, 34.8),
    "Thailand": (15.1, 101.0), "Togo": (8.5, 1.0), "Trinidad and Tobago": (10.5, -61.3), "Tunisia": (34.1, 9.6), "Turkey": (39.1, 35.2), "Uganda": (1.3, 32.4),
    "Ukraine": (49.0, 31.4), "United Arab Emirates": (24.0, 54.3), "United States": (39.8, -98.6), "Venezuela": (7.1, -66.2), "Yemen": (15.9, 47.6),
    "Zambia": (-13.5, 27.8), "Zimbabwe": (-19.0, 29.9), "Brazil": (-10.8, -52.9), "Cambodia": (12.7, 105.0), "El Salvador": (13.7, -88.9),
    "Guatemala": (15.7, -90.4), "Guinea": (10.4, -10.9), "Kosovo": (42.6, 20.9), "Kyrgyzstan": (41.5, 74.6), "Lesotho": (-29.6, 28.2), "Madagascar": (-19.4, 46.7),
    "Malaysia": (3.8, 102.2), "Moldova": (47.2, 28.5), "Morocco": (31.9, -6.9), "Nepal": (28.3, 84.0), "Nicaragua": (12.9, -85.0), "Serbia": (44.2, 20.8),
    "Sri Lanka": (7.6, 80.7), "Turkmenistan": (39.1, 59.4), "Uzbekistan": (41.8, 63.1), "Vietnam": (16.6, 106.3), "Western Sahara": (24.6, -13.1),
    "Bolivia": (-16.7, -64.7), "Chile": (-35.7, -71.0), "Cuba": (21.6, -79.0), "Eswatini": (-26.5, 31.5), "Gabon": (-0.6, 11.8), "Greece": (39.1, 22.9),
    "Guyana": (4.8, -58.9), "Japan": (36.6, 138.0), "Laos": (18.5, 103.8), "Liberia": (6.4, -9.3), "Malawi": (-13.2, 34.3), "Paraguay": (-23.2, -58.4),
    "Poland": (52.1, 19.4), "Sierra Leone": (8.5, -11.8), "Taiwan": (23.7, 121.0), "Azawad": (18.0, -1.0), "Somaliland": (9.6, 46.0),
}
_ALIAS = {"State of Palestine": "Palestine", "Burma": "Myanmar", "Côte d'Ivoire": "Ivory Coast", "Democratic Republic of Congo": "Democratic Republic of the Congo",
          "Congo, Democratic Republic of the": "Democratic Republic of the Congo", "Türkiye": "Turkey", "USA": "United States", "UAE": "United Arab Emirates",
          "Syrian Arab Republic": "Syria", "Russian Federation": "Russia", "Islamic Republic of Iran": "Iran"}
_CODE = {"IRN": "Iran", "RUS": "Russia", "UKR": "Ukraine", "USA": "United States", "ISR": "Israel", "SYR": "Syria", "IRQ": "Iraq", "TUR": "Turkey", "CHN": "China",
         "PAK": "Pakistan", "IND": "India", "SDN": "Sudan", "SUD": "Sudan", "YEM": "Yemen", "LBN": "Lebanon", "SAU": "Saudi Arabia", "EGY": "Egypt", "AFG": "Afghanistan",
         "ETH": "Ethiopia", "SOM": "Somalia", "MLI": "Mali", "NGA": "Nigeria", "MMR": "Myanmar", "COD": "Democratic Republic of the Congo", "RWA": "Rwanda",
         "PRK": "North Korea", "KOR": "South Korea", "GBR": "United Kingdom", "FRA": "France", "PSE": "Palestine", "JOR": "Jordan", "QAT": "Qatar", "ARE": "United Arab Emirates"}


# ---- wikitext cleaning ----
def _strip_templates(s):
    """Resolve templates from the inside out: flags become the country's name, notes and icons vanish."""
    def repl(m):
        body = m.group(1).strip()
        parts = [p.strip() for p in body.split("|")]
        head = parts[0].lower()
        if head in ("flag", "flagcountry", "flagu", "flagdeco"):
            return "" if head == "flagdeco" else (parts[1] if len(parts) > 1 else "")
        if head.startswith("#invoke:flag"):
            vals = [p for p in parts[1:] if p and "=" not in p]
            return vals[0] if vals else ""
        if parts[0] in _CODE and len(parts) == 1:
            return _CODE[parts[0]]
        if head in ("nowrap", "nobr", "lang", "nts", "small", "smaller", "abbr", "nobold", "raise"):
            return parts[-1] if head not in ("small", "smaller") else ""
        return ""          # efn, refn, cite, flagicon, symbol, tree list, plainlist, anything unknown
    prev = None
    while prev != s:
        prev = s
        s = re.sub(r"\{\{([^{}]*)\}\}", repl, s)
    return s


def _param(text, key):
    """One infobox parameter's value. Tracks {{ }} and [[ ]] depth, so a "|" inside a nested template or
    link is not mistaken for the start of the next parameter."""
    m = re.search(r"\|\s*" + key + r"\s*=", text)
    if not m:
        return None
    i, depth, start = m.end(), 0, m.end()
    while i < len(text):
        two = text[i:i + 2]
        if two in ("{{", "[["):
            depth += 1
            i += 2
            continue
        if two in ("}}", "]]"):
            depth -= 1
            if depth < 0:
                break
            i += 2
            continue
        if text[i] == "|" and depth == 0:
            break
        i += 1
    return text[start:i]


def clean(s):
    s = re.sub(r"<!--.*?-->", "", s or "", flags=re.S)
    s = re.sub(r"<small>.*?</small>", "", s, flags=re.S | re.I)
    s = re.sub(r"<ref[^>/]*/>", "", s)
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = _strip_templates(s)
    s = re.sub(r"\[\[(?:File|Image):[^\]]*\]\]", "", s, flags=re.I)
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    return s.replace("'''", "").replace("''", "").replace("&nbsp;", " ")


_STOP_SIDE = re.compile(r"^(support(?:ed)?(?: by)?\b|supplied by|arms suppl|non-lethal|former|formerly|alleged|co-belligeren|diplomatic|"
                        r"state allies|non-state allies|other (?:cartels|groups)|self-defen[cs]e only)", re.I)


def sides(infobox):
    """The belligerents, side by side, from an article's infobox. Supporters and arms suppliers are left out."""
    out = []
    for k in ("combatant1", "combatant2", "combatant3"):
        val = _param(infobox, k)
        if not val:
            continue
        names = []
        for line in clean(val).split("\n"):
            depth = len(line) - len(line.lstrip("*"))
            t = re.sub(r"\s+", " ", line.lstrip("*: ")).strip(" :;,")
            t = re.sub(r"\s*\([^)]*\)\s*$", "", t)
            if not t or not re.search(r"[A-Za-z]", t) or "{" in t or "=" in t:
                continue
            if _STOP_SIDE.match(t):
                break
            if depth > 1 or len(t) > 60 or t.endswith(":"):
                continue
            if t not in names:
                names.append(t)
        if names:
            out.append(names[:6])
    return out


TIERS = [("major", "Major war", "10,000 or more deaths this year or last"), ("minor", "War", "1,000 to 9,999 deaths this year or last"),
         ("conflict", "Conflict", "100 to 999 deaths this year or last"), ("skirmish", "Skirmishes", "fewer than 100 deaths this year or last")]
_HEAD = {"major": "===Major wars", "minor": "===Minor wars", "conflict": "===Conflicts (100", "skirmish": "===Skirmishes"}


def parse_conflicts(wikitext):
    """Wikipedia's four tables -> one dict per row: name, since, tier, where, the wars inside it, deaths."""
    out, marks = [], sorted((wikitext.find(h), t) for t, h in _HEAD.items() if wikitext.find(h) >= 0)
    for i, (pos, tier) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else wikitext.find("\n==", pos + 5)
        for row in wikitext[pos:end if end > 0 else None].split("\n|-")[2:]:
            cells = re.split(r"\n\|(?!\})", row)
            if len(cells) < 6:
                continue
            links = re.findall(r"^(\*+)\s*(.*)$", cells[2], re.M)
            if not links:
                first = re.search(r"\[\[([^\]|]+)(?:\|([^\]]*))?\]\]", cells[2])
                if not first:
                    continue
                links = [("*", cells[2])]
            top = links[0][1]
            name = re.sub(r"\s*\(.*$", "", clean(top)).strip() or clean(top).strip()
            since_link = re.search(r"\(\[\[([^\]|]+)\|since[^\]]*\]\]", top)
            main_link = re.search(r"\[\[([^\]|]+)", top)
            article = (since_link or main_link).group(1) if (since_link or main_link) else None
            subs, recent = [], []
            yr = time.gmtime(now()).tm_year
            for stars, text in links[1:]:
                label = clean(text).strip()
                if label and len(stars) <= 3 and len(subs) < 8:
                    subs.append(re.sub(r"\s*\(.*$", "", label))
                for t in re.findall(r"\[\[([^\]|]+)", text):
                    if re.match(r"^(%d|%d) " % (yr, yr - 1), t) and t not in recent and len(recent) < 2:
                        recent.append(t)
            where = [_ALIAS.get(c.strip(), c.strip()) for c in re.findall(r"\{\{flag(?:country|u)?\|([^}|]+)", cells[4])]
            nums = [int(x.replace(",", "")) for x in re.findall(r"\{\{nts\|([\d,]+)", "|".join(cells[5:8]))]
            start = re.search(r"(\d{4})", clean(cells[1]))
            out.append({"id": "war:%s" % re.sub(r"\W+", "_", name.lower())[:40], "name": name, "tier": tier,
                        "since": int(start.group(1)) if start else None, "where": [w for w in dict.fromkeys(where)],
                        "wars": subs, "article": article, "recent": recent,
                        "deaths_total": nums[0] if nums else None, "deaths_recent": nums[-1] if len(nums) > 1 else None})
    return out


def _infoboxes(titles):
    """Section 0 of several articles in one request (Wikipedia asks clients to batch and go slowly)."""
    out = {}
    for i in range(0, len(titles), 40):
        d = get_json("https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0"
                     "&redirects=1&format=json&formatversion=2&titles=" + quote("|".join(titles[i:i + 40])), timeout=30)
        back = {r["to"]: r["from"] for r in (d.get("query") or {}).get("redirects", [])}
        back.update({n["to"]: n["from"] for n in (d.get("query") or {}).get("normalized", [])})
        for p in (d.get("query") or {}).get("pages", []):
            text = ((p.get("revisions") or [{}])[0].get("slots") or {}).get("main", {}).get("content", "")
            t = p.get("title")
            for key in (t, back.get(t), back.get(back.get(t))):
                if key:
                    out[key] = text
        time.sleep(4)
    return out


def _wars():
    wt = get_json("https://en.wikipedia.org/w/api.php?action=parse&page=List_of_ongoing_armed_conflicts&prop=wikitext"
                  "&format=json&formatversion=2", timeout=30)["parse"]["wikitext"]
    rows = parse_conflicts(wt)
    if not rows:
        raise ValueError("could not read the conflict tables")
    want = []
    for r in rows:
        if r["tier"] in ("major", "minor"):
            want += [t for t in [r["article"]] + r["recent"] if t and t not in want]
    try:
        time.sleep(4)
        boxes = _infoboxes(want)
        # some articles keep their infobox in a template of their own ("{{2026 Iran war infobox}}")
        tmpl = {}
        for t, text in boxes.items():
            m = re.search(r"\{\{([^{}|]*infobox)\}\}", text[:1500], re.I)
            if m and "combatant1" not in text:
                tmpl[t] = "Template:" + m.group(1).strip()
        if tmpl:
            extra = _infoboxes(list(dict.fromkeys(tmpl.values())))
            for t, name in tmpl.items():
                boxes[t] = extra.get(name, boxes[t])
        store().set("war_boxes", boxes)                  # keep the last good set
        partial = False
    except Exception:  # noqa: BLE001  the list itself is still worth showing; fall back to the last sides we read
        boxes = store().get("war_boxes") or {}
        partial = True
    for r in rows:
        r["url"] = "https://en.wikipedia.org/wiki/" + quote((r["article"] or "List of ongoing armed conflicts").replace(" ", "_"))
        r["parties"] = []
        for t in [r["article"]] + r["recent"]:
            s = sides(boxes.get(t, "")) if t else []
            if len(s) >= 2:
                r["parties"].append({"war": t, "sides": s})
        pts = [(c,) + CENTROID[c] for c in r["where"] if c in CENTROID]
        r["places"] = [{"name": c, "lat": la, "lon": lo} for c, la, lo in pts]
        del r["recent"]
    return {"t": now(), "conflicts": rows, "partial": partial, "source": "Wikipedia: List of ongoing armed conflicts",
            "source_url": "https://en.wikipedia.org/wiki/List_of_ongoing_armed_conflicts"}


def wars():
    snap = store().get("snap:wars") or {}
    # once a day is plenty; but if Wikipedia refused the second request (the sides), try again in half an hour
    ttl = 1800 if (snap.get("data") or {}).get("partial") else 24 * 3600
    return cached("wars", ttl, _wars) or {"conflicts": [], "source": "Wikipedia: List of ongoing armed conflicts"}
