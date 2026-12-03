"""Library (owner, Dec 2; from theta-app's "Lenz"): everything you watch, play and read, with progress, ratings and
rankings, and a release calendar of what's coming out (server/media_sources.py).

The library is kept in setting "library": [{id, title, kind, status, progress, with, note, times, rank, tier, group,
rating, beloved, scores, eps, hours, price, image, genres, mal_id, added, updated, done_at, source, pinned}]. Statuses:
current (Now), queue (Up next), waiting (new season), done, paused, dropped. It fills from:
  - your media log, a Google Doc shared "anyone with the link" (LIBRARY_DOC_URL, or theta-app's LENZ_DOC_URL), in
    its own format: sections "Current", "In Queue", "Rankings", "Overall Rankings", type codes like (AN) or -G,
    progress like "Ep 5", scores like "MAL 8.6" (parse_media_log, kept exactly as theta-app had it);
  - your MyAnimeList lists (MAL_CLIENT_ID + MAL_USERNAME, public lists);
  - what you tell Theta ("I finished Frieren, 9/10") and the page's buttons.
What you set here (finished, started, a rating) beats an older log. Covers come from Jikan (anime, manga) and TMDB
(movies, TV; TMDB_API_KEY), shown through the image proxy.

    GET  /api/library                  {items, kinds, statuses, releases, setup}
    POST /api/library {id, action, value?}   watched (value: rating), start, next, rate, status, delete
    POST /api/library {title, kind?, status?}   add one
    POST /api/library/import {text?}   import a pasted log, or re-read the doc (and MyAnimeList) with no text
"""
import re
import threading
import time

from . import db
from .tools import ToolError

_lock = threading.Lock()
from .medialog import KIND_LABELS, KINDS, STATUSES, _norm_title, parse_media_line, parse_media_log  # noqa: F401


def library():
    v = db.get_setting("library")
    return v if isinstance(v, list) else []


def _save(lib):
    db.set_setting("library", lib)

_STATUS_RANK = {"current": 5, "waiting": 4, "paused": 3, "queue": 2, "done": 1, "dropped": 0}


def merge_into_library(entries, source="import"):
    """Add or update entries by title. Your ratings and finish dates are
    never overwritten; a title in several sections keeps its liveliest
    status (watching beats waiting beats up next beats finished)."""
    with _lock:
        lib = library()
        by_key = {_norm_title(x["title"]): x for x in lib}
        added = updated = 0
        for e in entries:
            key = _norm_title(e["title"])
            if not key:
                continue
            cur = by_key.get(key)
            if not cur:
                cur = {"id": max([x["id"] for x in lib] + [0]) + 1, "title": e["title"], "kind": e.get("kind"),
                       "status": e.get("status", "queue"), "progress": "", "with": "", "note": "", "times": 0,
                       "rank": None, "tier": None, "group": None, "rating": None, "beloved": False, "scores": {},
                       "eps": None, "hours": None, "price": "", "added": time.time(), "updated": time.time(),
                       "done_at": None, "source": source}
                lib.append(cur)
                by_key[key] = cur
                added += 1
            else:
                updated += 1
                # What you set here (finished, started...) beats an older log.
                if not cur.get("pinned") and _STATUS_RANK.get(e.get("status"), 0) > _STATUS_RANK.get(cur["status"], 0):
                    cur["status"] = e["status"]
            for k in ("kind", "progress", "with", "note", "tier", "group", "price", "eps", "hours"):
                if e.get(k) and not cur.get(k):
                    cur[k] = e[k]
            for k in ("progress", "with", "note", "group") if e.get("status") == "current" and not cur.get("pinned") else ():
                if e.get(k):
                    cur[k] = e[k]
            cur["times"] = max(cur.get("times") or 0, e.get("times") or 0)
            cur["scores"] = {**(cur.get("scores") or {}), **(e.get("scores") or {})}
            if e.get("rank"):
                cur["rank"] = e["rank"]
            if e.get("beloved"):
                cur["beloved"] = True
            if e.get("rating") and not cur.get("rating"):
                cur["rating"] = e["rating"]
            for k in ("mal_id", "image", "genres", "ref"):
                if e.get(k) and not cur.get(k):
                    cur[k] = e[k]
        _save(lib)
    return {"added": added, "updated": updated, "total": len(lib)}


def update_library_item(iid, action, value=None):
    """watched (value: rating or None), start, next (+1 episode/chapter),
    rate, status, delete. Returns the item (or None) and a note for chat."""
    with _lock:
        lib = library()
        it = next((x for x in lib if x["id"] == iid), None)
        if not it:
            return None
        it["updated"] = time.time()
        if action in ("watched", "start", "status", "next"):
            it["pinned"] = True  # set here, so a re-imported log won't undo it
        if action == "delete":
            lib.remove(it)
        elif action == "watched":
            it.update(status="done", done_at=time.time(), times=(it.get("times") or 0) + (1 if it["status"] == "done" else 0))
            if value is not None:
                it["rating"] = max(1, min(10, int(value)))
        elif action == "rate":
            it["rating"] = max(1, min(10, int(value)))
        elif action == "start":
            it["status"] = "current"
        elif action == "status" and value in STATUSES:
            it["status"] = value
        elif action == "next":
            m = re.search(r"(\d+)(?!.*\d)", it.get("progress") or "")
            unit = "Ch" if it.get("kind") in ("manhwa", "manga", "comic", "web novel", "book") else "Ep"
            if m:
                it["progress"] = it["progress"][:m.start()] + str(int(m.group(1)) + 1) + it["progress"][m.end():]
            else:
                it["progress"] = f"{unit} 1"
        _save(lib)
    return it


def add_library_item(title, kind=None, status="queue", ref=None, image=None):
    """Add one title; ref is its lookup id (server/lookup.py, e.g. tmdb:movie:693134) and image its poster."""
    e = {"title": title.strip()[:160], "kind": kind if kind in KIND_LABELS else None, "status": status if status in STATUSES else "queue"}
    if ref and re.fullmatch(r"[a-z]+:[A-Za-z0-9:-]{1,80}", str(ref)):
        e["ref"] = str(ref)
    if image and str(image).startswith("https://"):
        e["image"] = str(image)
    r = merge_into_library([e], source="added")
    return next((x for x in library() if _norm_title(x["title"]) == _norm_title(title)), None), r


def taste_profile(lib=None, since=None):
    """What your log says about your taste: counts and average rating per
    kind, top-rated, and (with `since`) what you finished after it."""
    lib = library() if lib is None else lib
    done = [x for x in lib if x["status"] == "done"]
    kinds = {}
    for x in done:
        k = kinds.setdefault(x.get("kind") or "other", {"n": 0, "rated": []})
        k["n"] += 1
        if x.get("rating"):
            k["rated"].append(x["rating"])
    genres = {}
    for x in done:
        for g in x.get("genres") or []:
            genres[g] = genres.get(g, 0) + (x.get("rating") or 6)
    recent = [x for x in done if since and (x.get("done_at") or 0) >= since]
    return {"finished": len(done), "rated": sum(1 for x in done if x.get("rating")),
            "kinds": {k: {"n": v["n"], "avg": round(sum(v["rated"]) / len(v["rated"]), 1) if v["rated"] else None}
                      for k, v in sorted(kinds.items(), key=lambda kv: -kv[1]["n"])},
            "genres": [g for g, _ in sorted(genres.items(), key=lambda kv: -kv[1])[:6]],
            "top": [x["title"] for x in sorted(done, key=lambda x: (-(x.get("rating") or 0), x.get("rank") or 999))[:5]],
            "recent": [{"title": x["title"], "rating": x.get("rating"), "kind": x.get("kind")} for x in recent]}


def _follow_keys(it):
    """Ways a headline might name this title: whole, before a colon, or a
    distinctive subtitle after it ("Hollow Knight: Silksong" -> "silksong")."""
    base = re.sub(r"\s+(?:S\d+|Season \d+|\d+(?:-\d+)?|Series|Trilogy|Movies)$", "", it["title"], flags=re.I)
    parts = re.split(r"[:(]| - ", base)
    keys = {_norm_title(base), _norm_title(parts[0])}
    sub = _norm_title(parts[1]) if len(parts) > 1 else ""
    if len(sub) >= 6 and not re.match(r"(part|season|chapter|volume|vol|book|episode|the movie|the series)\b", sub):
        keys.add(sub)
    return {k for k in keys if len(k) >= 5}


_WATCHED_RE = re.compile(r"\b(?:i )?(?:just )?(?:watched|finished|beat|read|completed)\s+(.+?)"
                         r"(?:[\s,:-]+(\d{1,2})\s*(?:/\s*10|out of 10)?)?\s*[.!]?$", re.I)


def lenz_quick_reply(text):
    """'@lenz I finished Frieren, 9/10' logs it, no model call."""
    m = _WATCHED_RE.search(re.sub(r"@\w+", "", text).strip())
    if not m:
        return None
    title, rating = m.group(1).strip(" ,.!"), m.group(2)
    rating = int(rating) if rating and 1 <= int(rating) <= 10 else None
    key = _norm_title(title)
    it = next((x for x in library() if _norm_title(x["title"]) == key), None) or next(
        (x for x in library() if key and key in _norm_title(x["title"])), None)
    if not it:
        it, _ = add_library_item(title, status="done")
    it = update_library_item(it["id"], "watched", rating)
    return lenz_logged_line(it)


def lenz_logged_line(it):
    """Lenz's note when you finish something: the facts, and a nudge to rate."""
    if not it.get("rating"):
        return (f"Logged {it['title']} as finished. What would you give it out of 10? "
                "Rating it teaches your taste file what you love.")
    same = [x for x in library() if x["status"] == "done" and x.get("rating") and x.get("kind") == it.get("kind")]
    better = sum(1 for x in same if x["rating"] < it["rating"])
    plural = {"game": "games", "show": "shows", "movie": "movies", "web novel": "web novels", "book": "books",
              "comic": "comics", "musical": "musicals"}.get(it.get("kind"), it.get("kind") or "titles")
    rank = (f" That's above {better} of the {len(same) - 1} other {plural} you've rated." if len(same) > 1 else "")
    return f"Logged {it['title']}: {it['rating']}/10.{rank}"


# ---------------------------------------------------------------- tools, routes, the daily jobs
def find(title):
    key = _norm_title(title)
    lib = library()
    return next((x for x in lib if _norm_title(x["title"]) == key), None) or next((x for x in lib if key and key in _norm_title(x["title"])), None)


def find_ref(ref):
    return next((x for x in library() if x.get("ref") == ref), None) if ref else None


def _fmt(x):
    bits = [KIND_LABELS.get(x.get("kind"), ""), x.get("progress") or "", f"{x['rating']}/10" if x.get("rating") else ""]
    return x["title"] + (" (" + ", ".join(b for b in bits if b) + ")" if any(bits) else "")


def _t_list(args, ctx):
    lib = library()
    if not lib:
        return "The library is empty. The user can import their media log (Library page) or tell you what they're watching."
    st = args.get("status")
    if st and st in STATUSES:
        xs = [x for x in lib if x["status"] == st]
        return f"{STATUSES[st]} ({len(xs)}): " + "; ".join(_fmt(x) for x in xs[:60])
    prof = taste_profile(lib)
    by = lambda s: [x for x in lib if x["status"] == s]
    ranked = sorted((x for x in lib if x.get("rank")), key=lambda x: x["rank"])[:12]
    parts = ["Now: " + "; ".join(_fmt(x) for x in by("current")[:20]), "Waiting on new seasons: " + "; ".join(x["title"] for x in by("waiting")[:15]),
             "Favorites, in order: " + "; ".join(x["title"] for x in ranked), f"Up next: {len(by('queue'))} titles. Finished: {prof['finished']}, {prof['rated']} rated."]
    if prof["genres"]:
        parts.append("Genres they rate highest: " + ", ".join(prof["genres"]))
    return "\n".join(p for p in parts if not p.endswith(": "))


def _t_update(args, ctx):
    title, action = str(args.get("title") or "").strip(), str(args.get("action") or "").strip()
    if not title:
        raise ToolError("title is required")
    if action == "add":
        it, _ = add_library_item(title, args.get("kind"), args.get("value") or "queue")
        return f"Added {it['title']} to {STATUSES.get(it['status'], 'the library')}."
    it = find(title)
    if not it:
        if action == "watched":
            it, _ = add_library_item(title, args.get("kind"), "done")
        else:
            raise ToolError(f"{title} isn't in the library; use action add first")
    if action not in ("watched", "start", "next", "rate", "status", "delete"):
        raise ToolError("action is add, watched, start, next, rate, status or delete")
    value = args.get("value")
    if action in ("rate",) and value is None:
        raise ToolError("rate needs value 1-10")
    it = update_library_item(it["id"], action, int(value) if action in ("watched", "rate") and value not in (None, "") else value)
    if action == "watched":
        return lenz_logged_line(it)
    return f"{it['title']}: " + (f"now {STATUSES.get(it['status'])}" if action in ("start", "status") else
                                 f"progress {it['progress']}" if action == "next" else f"{it.get('rating')}/10" if action == "rate" else "removed")


def view():
    from . import media_sources as ms
    try:
        from . import ogimage
        prox = ogimage.proxied
    except Exception:  # noqa: BLE001
        prox = lambda u: u
    items = [dict(x, img=prox(x["image"]) if x.get("image") else "") for x in library()]
    rel = [dict(r, img=prox(r["image"]) if r.get("image") else "") for r in ms.releases()[:60]]
    return {"items": items, "kinds": KIND_LABELS, "statuses": STATUSES, "releases": rel, "setup": ms.setup()}


def route(req, start):
    from .app import HTTPError, respond_json
    from . import media_sources as ms
    if req.path == "/api/library/import":
        if req.method != "POST":
            raise HTTPError(405, "method not allowed")
        text = str((req.json() or {}).get("text") or "")
        try:
            got = merge_into_library(parse_media_log(text), source="pasted") if text.strip() else ms.sync_all()
        except ToolError as e:
            raise HTTPError(502, str(e))
        return respond_json(start, dict(view(), imported=got))
    if req.method == "POST":
        b = req.json() or {}
        if b.get("id") is not None:
            if b.get("action") not in ("watched", "start", "next", "rate", "status", "delete"):
                raise HTTPError(400, "action is watched, start, next, rate, status or delete")
            try:
                v = int(b["value"]) if b.get("action") in ("watched", "rate") and b.get("value") not in (None, "") else b.get("value")
            except (TypeError, ValueError):
                raise HTTPError(400, "a rating is 1-10")
            if update_library_item(int(b["id"]), b["action"], v) is None and b["action"] != "delete":
                raise HTTPError(404, "no such item")
        elif str(b.get("title") or "").strip():
            it, _ = add_library_item(str(b["title"]), b.get("kind"), b.get("status") or "queue", b.get("ref"), b.get("image"))
            if it and b.get("status") == "done" and b.get("rating"):
                update_library_item(it["id"], "watched", int(b["rating"]))
        else:
            raise HTTPError(400, "send {id, action} or {title}")
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, view())


def tick(now):
    from . import media_sources as ms
    return ms.tick(now)


def context(bot, now):
    cur = [x for x in library() if x["status"] == "current"]
    return ("Watching, playing or reading now: " + "; ".join(_fmt(x) for x in cur[:8]) + ".") if cur else ""


_S = {"type": "string"}
TOOLS = [
    {"name": "library_list", "risk": "read", "run": _t_list,
     "description": ("The user's library of what they watch, play and read: what they're on now, waiting for, their favorites, "
                     "ratings and top genres. Use it before recommending anything to watch, play or read. "
                     "status (optional): current, queue, waiting, done, paused or dropped lists that section."),
     "params": {"type": "object", "properties": {"status": _S}, "required": []}},
    {"name": "library_update", "risk": "write", "run": _t_update,
     "description": ("Change the library. action: add (value = status, default queue), watched (finished; value = rating 1-10 "
                     "if they gave one), start (now watching), next (one more episode or chapter), rate (value 1-10), status "
                     "(value = current/queue/waiting/done/paused/dropped), delete. Example: {\"title\": \"Frieren\", "
                     "\"action\": \"watched\", \"value\": 9}. When they finish something and don't rate it, ask for a rating."),
     "params": {"type": "object", "properties": {"title": _S, "action": _S, "value": {}, "kind": _S}, "required": ["title", "action"]}},
    {"name": "releases_list", "risk": "read", "run": lambda a, c: __import__("server.media_sources", fromlist=["x"]).releases_text(),
     "description": "What's coming out in the next months (movies, TV, anime, games), soonest first, with the ones on the user's list marked.",
     "params": {"type": "object", "properties": {}, "required": []}},
]
RELEVANT = r"\b(watch(ing)?|anime|manga|manhwa|show|series|movie|film|game|gaming|read(ing)?|book|season|episode|finished|recommend|release|coming out)\b"
ROUTES = {"/api/library": route, "/api/library/import": route}
