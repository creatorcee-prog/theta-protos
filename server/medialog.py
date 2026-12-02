"""Your media log's format (theta-app's "Lenz", kept exactly): one line per title, with type codes like (AN) or -G,
progress like "Ep 5", watched-with like "(w/ Sam)", scores like "MAL 8.6" or "IMDB 7.9", times like "2x", and the
doc's sections ("Current", "In Queue", "Rankings", "Overall Rankings", "Most Beloved"). server/library.py keeps the
result."""
import re

KINDS = {"G": "game", "AN": "anime", "S": "show", "M": "movie", "MW": "manhwa", "WN": "web novel",
         "B": "book", "C": "comic", "P": "musical", "MANGA": "manga"}
KIND_LABELS = {"game": "Game", "anime": "Anime", "show": "TV", "movie": "Movie", "manhwa": "Manhwa",
               "web novel": "Web novel", "book": "Book", "comic": "Comic", "musical": "Musical", "manga": "Manga"}
STATUSES = {"current": "Now", "queue": "Up next", "waiting": "Waiting", "done": "Finished",
            "paused": "Paused", "dropped": "Dropped"}
_CODE = r"(?:AN|MW|WN|MANGA|G|S|M|B|C|P)"
_NOTE_START = re.compile(
    r"^(waiting|updates|stopped|cannot|multiple|manga only|ongoing|light novel|obscure|limited|too vague|"
    r"does not|children|experimental|chinese|high fan|adult swim|\d{4} |early|read |rewatch)", re.I)
_PROGRESS = re.compile(r"^(?:ep|eps|episode|ch|chapter|vol|volume|season|s\d+)\b", re.I)


def _norm_title(title):
    t = re.sub(r"^(the|a|an) ", "", title.lower().replace("’", "'"))
    return re.sub(r"[^a-z0-9]", "", t)


def parse_media_line(line):
    """One line of the log -> {title, kind, progress, with, note, times,
    scores, eps, hours, price, paused}. Unknown bits stay in the title."""
    s = " " + line.replace("’", "'").strip() + " "
    out = {"kind": None, "progress": "", "with": "", "notes": [], "times": 0, "scores": {}, "eps": None,
           "hours": None, "price": "", "paused": False}

    def cut(pattern, flags=re.I):
        nonlocal s
        found = list(re.finditer(pattern, s, flags))
        for m in reversed(found):
            s = s[:m.start()] + " " + s[m.end():]
        return found
    for m in cut(r"\(\s*w/\s*([^)]*)\)"):
        inner = m.group(1)
        p = re.search(r"(?:S\d+\s*)?Ep\s*\d+", inner, re.I)
        if p:
            out["progress"] = p.group(0)
            inner = inner.replace(p.group(0), "")
        out["with"] = " ".join(inner.split()).strip(" ,")
    codes = cut(r"\(\s*(" + _CODE + r"(?:\s*[+/]\s*" + _CODE + r")?)\s*\??\s*\)")
    codes += cut(r"(?<=\s)-\s*(" + _CODE + r"(?:\s*[+/]\s*" + _CODE + r")?)(?=[\s\dx+]*$)")
    if codes:
        out["kind"] = KINDS.get(re.split(r"[+/]", codes[-1].group(1))[0].strip().upper())
    times = [int(m.group(1)) for m in cut(r"\b(\d{1,2})x\+?(?=\s|$)")]
    out["times"] = max(times) if times else 0
    for m in cut(r"\$(\d+)"):
        out["price"] = f"${m.group(1)}"
    for m in cut(r"\b(IMDB|MAL)\s*(\d{1,2}(?:\.\d)?)(?:\s*[/,])?", flags=0):
        out["scores"][m.group(1)] = float(m.group(2))
    for m in cut(r"\(\s*(Movie|~?\d+\+?\s*eps)\b([^)]*)\)"):
        if m.group(1).lower() == "movie":
            out["kind"] = out["kind"] or "movie"
        else:
            out["eps"] = int(re.sub(r"\D", "", m.group(1)))
        h = re.search(r"([\d.]+)\s*hrs", m.group(0))
        out["hours"] = float(h.group(1)) if h else None
    for m in cut(r"\(\s*([\d.]+)\s*hrs\)"):
        out["hours"] = float(m.group(1))
    for m in cut(r"\(?\bstopped at ([^)\-]*?)\)?(?=\s-|\s*$)"):
        out["notes"].append(f"Stopped at {m.group(1).strip()}")
        out["paused"] = True
    for m in cut(r"\((rewatch|read [^)]*|sub|dub|netflix|youtube|adult swim|as of [^)]*|ongoing [^)]*|"
                 r"unknown[^)]*|\d{4}s)\)"):
        out["notes"].append(m.group(1).strip().capitalize())
    segs = [x.strip(" -") for x in re.split(r"\s+-\s*|\s*-\s+", s.strip())]
    segs = [x for x in segs if x]
    title = segs[0] if segs else ""
    for seg in segs[1:]:
        if _PROGRESS.match(seg) and not out["progress"]:
            out["progress"] = seg
        elif _NOTE_START.match(seg):
            out["notes"].append(seg.rstrip("."))
        else:
            title += " - " + seg
    title = re.sub(r"^watching\s+", "", title, flags=re.I)
    m = re.search(r"\s((?:S\d+\s*)?Ep\s*\d+\??)$", title, re.I)  # "Old Country Bumpkin ... Ep 5"
    if m and not out["progress"]:
        out["progress"], title = m.group(1), title[:m.start()]
    out["title"] = " ".join(title.split()).strip(" -:,")
    out["note"] = "; ".join(out.pop("notes"))
    return out


_HEADINGS = [
    (r"^key\b", {"section": "key"}),
    (r"^waiting for new", {"section": "waiting"}),
    (r"^current\b", {"section": "current"}),
    (r"^in queue\b", {"section": "queue"}),
    (r"^overall rankings\b", {"section": "ranked"}),
    (r"^rankings\b", {"section": "done"}),
    (r"^most beloved\b", {"section": "beloved"}),
    (r"^games?$", {"medium": "game"}),
    (r"^video$", {"medium": "video"}),
    (r"^text$", {"medium": "text"}),
    (r"^([sabcd])-tier\b", {"tier": 1}),
    (r"^anime$", {"kind": "anime"}),
    (r"^tv series", {"kind": "show"}),
    (r"^movies\b", {"kind": "movie"}),
    (r"^(family|main|other)$", {"group": 1}),
]


def parse_media_log(text):
    """A log like your Google Doc ("Current", "In Queue", "Rankings",
    "Overall Rankings", type codes like (AN)) -> list of entries."""
    state = {"section": None, "medium": None, "tier": None, "kind": None, "group": None}
    out, parent_indent, last = [], None, None
    for raw in text.replace("﻿", "").splitlines():
        if not raw.strip() or re.match(r"^\s*[_\-=]{4,}\s*$", raw) or "end list" in raw:
            continue
        indent = len(raw) - len(raw.lstrip())
        m = re.match(r"^\s*(?:[*•●○■-]|\d+\.)\s+(.*)$", raw)
        item = m is not None
        content = (m.group(1) if m else raw).strip().lstrip("#").strip()
        bare = re.sub(r"\s*\(.*$", "", content).strip(" :").lower()
        head = next(((pat, upd) for pat, upd in _HEADINGS if re.match(pat, bare)), None)
        if head and (not item or bare in ("family", "main", "other", "tv series")):
            hm = re.match(head[0], bare)
            for k, v in head[1].items():
                state[k] = hm.group(1).upper() if (v == 1 and k == "tier") else (
                    hm.group(1).title() if v == 1 else v)
            if "section" in head[1]:
                state.update(medium=None, tier=None, kind=None, group=None)
            if "medium" in head[1]:
                state.update(kind=None, group=None)
            if "tier" in head[1]:
                state["kind"] = None
            parent_indent = indent if "group" in head[1] else None
            last = None
            continue
        sec = state["section"]
        if sec in (None, "key") or (not item and sec != "beloved"):
            continue  # descriptions like "Highest quality shows - worth prioritizing"
        if last is not None and item and indent > (last["_indent"]):
            last["note"] = "; ".join(x for x in (last["note"], content.strip()) if x)  # a nested detail
            continue
        e = parse_media_line(content)
        if not e["title"]:
            continue
        e["kind"] = e["kind"] or state["kind"] or {"game": "game"}.get(state["medium"]) or (
            ("anime" if "MAL" in e["scores"] else "show") if e["eps"] else None)
        e.update(status={"waiting": "waiting", "current": "current", "queue": "queue", "done": "done",
                         "ranked": "done", "beloved": "done"}[sec], tier=state["tier"] if sec == "queue" else None,
                 group=state["group"] if sec == "current" else None, rank=None, beloved=sec == "beloved",
                 _indent=indent)
        if e["paused"] and e["status"] == "done":
            e["status"] = "paused"
        if sec == "ranked":
            e["rank"] = sum(1 for x in out if x.get("rank")) + 1
        out.append(e)
        last = e
    for e in out:
        e.pop("_indent", None)
        e.pop("paused", None)
    return out
