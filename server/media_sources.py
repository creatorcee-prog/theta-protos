"""Where the Library's outside data comes from (server/library.py), ported from theta-app's Lenz:

    the media log    a Google Doc shared "anyone with the link": LIBRARY_DOC_URL (or theta-app's LENZ_DOC_URL)
    MyAnimeList      MAL_CLIENT_ID + MAL_USERNAME: the public anime and manga lists (MAL is newer than the doc for anime)
    covers           Jikan (a free MyAnimeList mirror, no key) for anime and manga; TMDB for movies and TV (TMDB_API_KEY)
    releases         the next RELEASE_DAYS days: movies and TV from TMDB, anime from Jikan, games from RAWG (RAWG_API_KEY)

Once a day the tick re-reads the doc and MyAnimeList, refreshes the releases, and posts what you follow that comes out
today (once each). A few covers are looked up each hour. A source that fails keeps its last answer.
"""
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from . import db
from .library import _follow_keys, _lock, _norm_title, _save, library, merge_into_library
from .medialog import parse_media_log
from .tools import ToolError

UA = "theta-protos/1.0 (personal assistant)"
TMDB_BASE, JIKAN_BASE, RAWG_BASE = "https://api.themoviedb.org/3", "https://api.jikan.moe/v4", "https://api.rawg.io/api"
RELEASE_DAYS = 120
RELEASE_KINDS = {"movie": "Movies", "tv": "TV", "anime": "Anime", "game": "Games"}
_MAL_STATUS = {"watching": "current", "reading": "current", "completed": "done", "on_hold": "paused",
               "dropped": "dropped", "plan_to_watch": "queue", "plan_to_read": "queue"}
_READING = ("manga", "manhwa", "web novel", "comic", "book")


def _env(*names):
    return next((os.environ[n].strip() for n in names if os.environ.get(n, "").strip()), "")


def _get(url, headers=None, timeout=10, raw=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        raise ToolError(f"{urllib.parse.urlsplit(url).netloc} answered {e.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ToolError(f"{urllib.parse.urlsplit(url).netloc} didn't answer ({type(e).__name__})") from None
    return body if raw else json.loads(body)


def setup():
    """What's set up, for the page (names of the settings, no values)."""
    return {"doc": bool(_env("LIBRARY_DOC_URL", "LENZ_DOC_URL")), "mal": bool(_env("MAL_CLIENT_ID") and _env("MAL_USERNAME")),
            "tmdb": bool(_env("TMDB_API_KEY")), "rawg": bool(_env("RAWG_API_KEY"))}


# ---------------------------------------------------------------- the doc and MyAnimeList
def sync_doc():
    url = _env("LIBRARY_DOC_URL", "LENZ_DOC_URL")
    if not url:
        return None
    m = re.search(r"/document/d/([\w-]+)", url)
    url = f"https://docs.google.com/document/d/{m.group(1)}/export?format=txt" if m else url
    text = _get(url, timeout=15, raw=True).decode("utf-8", "replace")
    if "<html" in text[:500].lower():
        raise ToolError("the media log came back as a web page, not its text: share the doc 'anyone with the link'")
    return merge_into_library(parse_media_log(text), source="doc")


def mal_entries():
    cid, user = _env("MAL_CLIENT_ID"), _env("MAL_USERNAME")
    if not (cid and user):
        return []
    out = []
    for kind, path in (("anime", "animelist"), ("manga", "mangalist")):
        fields = "list_status,genres,mean,media_type," + ("num_episodes" if kind == "anime" else "num_chapters")
        url = (f"https://api.myanimelist.net/v2/users/{urllib.parse.quote(user)}/{path}?"
               + urllib.parse.urlencode({"fields": fields, "limit": "1000", "nsfw": "true"}))
        for row in _get(url, {"X-MAL-CLIENT-ID": cid}).get("data", []):
            node, ls = row.get("node", {}), row.get("list_status", {})
            n = ls.get("num_episodes_watched") or ls.get("num_chapters_read") or 0
            mt = node.get("media_type") or ""
            out.append({"title": node.get("title", ""), "status": _MAL_STATUS.get(ls.get("status"), "queue"),
                        "kind": "anime" if kind == "anime" else ("manhwa" if mt == "manhwa" else "web novel" if mt in ("novel", "light_novel") else "manga"),
                        "progress": (f"{'Ep' if kind == 'anime' else 'Ch'} {n}" if n else ""), "rating": ls.get("score") or None,
                        "mal_id": node.get("id"), "image": (node.get("main_picture") or {}).get("large"),
                        "genres": [g["name"] for g in node.get("genres", [])], "scores": {"MAL": node["mean"]} if node.get("mean") else {}})
    return out


def sync_mal():
    rows = mal_entries()
    if not rows:
        return None
    watch_keys = {_norm_title(x["title"]) for x in library() if x.get("kind") not in _READING} | {_norm_title(r["title"]) for r in rows if r["kind"] == "anime"}
    for r in rows:   # the same title on your anime and manga lists stays two entries
        if r["kind"] in _READING and _norm_title(r["title"]) in watch_keys:
            r["title"] += " (manga)"
    with _lock:      # MAL is newer than the doc for anime: its status wins
        lib = library()
        by_key = {_norm_title(x["title"]): x for x in lib}
        for r in rows:
            cur = by_key.get(_norm_title(r["title"]))
            if cur and r["status"] != cur["status"]:
                cur["status"] = r["status"]
                if r["status"] == "done" and not cur.get("done_at"):
                    cur["done_at"] = time.time()
            if cur and r["progress"]:
                cur["progress"] = r["progress"]
        _save(lib)
    return merge_into_library(rows, source="mal")


def sync_all():
    """The doc, then MyAnimeList. Returns what each did."""
    out = {}
    for name, fn in (("doc", sync_doc), ("mal", sync_mal)):
        try:
            out[name] = fn()
        except ToolError as e:
            out[name] = {"error": str(e)}
    return out


# ---------------------------------------------------------------- covers
def _tmdb(path, **params):
    key = _env("TMDB_API_KEY")
    bearer = key.startswith("eyJ")
    if not bearer:
        params["api_key"] = key
    return _get(TMDB_BASE + path + "?" + urllib.parse.urlencode(params), {"Authorization": f"Bearer {key}"} if bearer else None)


def _jikan(kind, title):
    try:
        hit = (_get(f"{JIKAN_BASE}/{kind}?" + urllib.parse.urlencode({"q": title, "limit": "1", "sfw": "true"}), timeout=8).get("data") or [None])[0]
    except ToolError:
        return None
    if not hit:
        return {}
    return {"mal_id": hit.get("mal_id"), "image": ((hit.get("images") or {}).get("jpg") or {}).get("large_image_url"),
            "genres": [g["name"] for g in (hit.get("genres") or []) + (hit.get("themes") or [])][:6], "mal_score": hit.get("score")}


def _tmdb_cover(title):
    if not _env("TMDB_API_KEY"):
        return None
    try:
        hit = next((r for r in _tmdb("/search/multi", query=title).get("results", []) if r.get("poster_path")), None)
    except ToolError:
        return None
    return {"image": f"https://image.tmdb.org/t/p/w500{hit['poster_path']}"} if hit else {}


def enrich(limit=6, deadline=None):
    """Covers and genres for a few titles that have none (what you're on first)."""
    order = {"current": 0, "waiting": 1, "queue": 2, "paused": 3, "done": 4, "dropped": 5}
    todo = sorted((x for x in library() if not x.get("looked_up")), key=lambda x: (order.get(x["status"], 9), x.get("rank") or 999))
    found = {}
    for it in todo[:limit]:
        if deadline and time.time() > deadline:
            break
        kind = it.get("kind")
        facts = (_jikan("anime", it["title"]) if kind == "anime" else _jikan("manga", it["title"]) if kind in _READING[:4]
                 else _tmdb_cover(it["title"]) if kind in ("movie", "show") else {})
        if facts is not None:
            found[it["id"]] = facts
        time.sleep(0.4)   # Jikan allows about 3 a second
    if found:
        with _lock:
            lib = library()
            for x in lib:
                f = found.get(x["id"])
                if f is None:
                    continue
                x["looked_up"] = True
                for k in ("image", "genres", "mal_id"):
                    if f.get(k) and not x.get(k):
                        x[k] = f[k]
                if f.get("mal_score"):
                    x.setdefault("scores", {})["MAL"] = f["mal_score"]
            _save(lib)
    return len(found)


# ---------------------------------------------------------------- the release calendar
def _rel_tmdb(today):
    if not _env("TMDB_API_KEY"):
        return []
    end, out = today + timedelta(days=RELEASE_DAYS), []
    for path, kind, params in (("/movie/upcoming", "movie", {"region": _env("TMDB_REGION") or "US"}),
                               ("/discover/tv", "tv", {"first_air_date.gte": today.isoformat(), "first_air_date.lte": end.isoformat(),
                                                       "sort_by": "popularity.desc", "with_type": "2|4"})):
        for page in (1, 2):
            for r in _tmdb(path, page=page, **params).get("results", []):
                d = r.get("release_date") or r.get("first_air_date") or ""
                if r.get("poster_path") and d and today.isoformat() <= d <= end.isoformat():
                    out.append({"title": r.get("title") or r.get("name"), "kind": kind, "date": d, "pop": r.get("popularity") or 0,
                                "image": f"https://image.tmdb.org/t/p/w342{r['poster_path']}",
                                "url": f"https://www.themoviedb.org/{'movie' if kind == 'movie' else 'tv'}/{r['id']}"})
    return out


def _rel_anime(today):
    end, out = today + timedelta(days=RELEASE_DAYS), []
    for r in _get(JIKAN_BASE + "/seasons/upcoming?limit=25&sfw=true").get("data", []):
        d = str(((r.get("aired") or {}).get("from") or ""))[:10]
        if d and today.isoformat() <= d <= end.isoformat():
            out.append({"title": r.get("title_english") or r.get("title"), "kind": "anime", "date": d, "pop": r.get("members") or 0,
                        "image": ((r.get("images") or {}).get("jpg") or {}).get("large_image_url"), "url": r.get("url") or ""})
    return out


def _rel_games(today):
    key = _env("RAWG_API_KEY")
    if not key:
        return []
    end, out = today + timedelta(days=RELEASE_DAYS), []
    for r in _get(RAWG_BASE + "/games?" + urllib.parse.urlencode({"key": key, "dates": f"{today},{end}", "ordering": "-added", "page_size": "40"})).get("results", []):
        if r.get("released") and r.get("background_image"):
            out.append({"title": r.get("name"), "kind": "game", "date": r["released"], "image": r["background_image"], "pop": r.get("added") or 0,
                        "url": f"https://rawg.io/games/{r.get('slug', '')}", "platforms": sorted({p["platform"]["name"] for p in r.get("parent_platforms") or [] if p.get("platform")})})
    return out


def _today():
    from . import persona
    return persona.local_now().date()


def refresh_releases(today=None):
    today = today or _today()
    old = (db.get_setting("releases") or {}).get("by", {})
    by, errors = {}, {}
    with ThreadPoolExecutor(max_workers=3) as ex:
        futs = {n: ex.submit(fn, today) for n, fn in (("tmdb", _rel_tmdb), ("anime", _rel_anime), ("games", _rel_games))}
        for n, f in futs.items():
            try:
                by[n] = f.result(timeout=20)
            except Exception as e:  # noqa: BLE001  keep the last list
                errors[n] = str(e)[:120]
                by[n] = [x for x in old.get(n, []) if x["date"] >= today.isoformat()]
    db.set_setting("releases", {"at": time.time(), "day": today.isoformat(), "by": by, "errors": errors})
    return by, errors


def releases(today=None):
    """Upcoming releases, soonest first; `followed` names the title in your library it matches."""
    today = today or _today()
    items = [dict(x) for xs in ((db.get_setting("releases") or {}).get("by") or {}).values() for x in xs if x["date"] >= today.isoformat()]
    follow = {}
    for it in library():
        if it["status"] != "done" or it.get("beloved"):
            for k in _follow_keys(it) | {_norm_title(it["title"])}:
                follow[k] = it["title"]
    for x in items:
        t = _norm_title(x["title"])
        x["followed"] = next((v for k, v in follow.items() if k and (k == t or (len(k) >= 6 and k in t))), None)
    seen, out = set(), []
    for x in sorted(items, key=lambda x: (x["date"], x.get("followed") is None, -x.get("pop", 0))):
        key = (_norm_title(x["title"]), x["kind"])
        if key not in seen:
            seen.add(key)
            out.append(x)
    return out


def releases_text():
    rel = releases()
    if not rel:
        return "No release calendar yet: it needs TMDB_API_KEY for movies and TV (anime comes from Jikan with no key)."
    mine = [x for x in rel if x.get("followed")]
    lines = [f"{x['date']}: {x['title']} ({RELEASE_KINDS[x['kind']].rstrip('s')})" + (f", on their list as {x['followed']}" if x.get("followed") else "") for x in (mine + [x for x in rel if not x.get("followed")])[:30]]
    return "Coming out (soonest first; the ones on their list first):\n" + "\n".join(lines)


def tick(now):
    if os.environ.get("PROTOS_TICK") == "0":
        return []
    day = _today().isoformat()
    state = db.get_setting("library_daily") or {}
    sent = []
    if state.get("day") != day:
        db.set_setting("library_daily", {"day": day})
        sync_all()
        try:
            refresh_releases()
        except Exception:  # noqa: BLE001
            pass
        told = set(db.get_setting("releases_told") or [])
        due = [x for x in releases() if x["date"] == day and x.get("followed") and x["url"] not in told]
        if due:
            msg = db.add_message("theta", "assistant", "Out today, from your list:\n" + "\n".join(
                f"- **{x['title']}** ({RELEASE_KINDS[x['kind']].rstrip('s')}) {x['url']}" for x in due), {"proactive": True, "source": "library"})
            try:
                from . import push
                push.notify("Theta", "Out today: " + ", ".join(x["title"] for x in due[:3]), f"/?m={msg['id']}")
            except Exception:  # noqa: BLE001
                pass
            db.set_setting("releases_told", (list(told) + [x["url"] for x in due])[-300:])
            sent.append(msg)
    if time.localtime(now).tm_min < 2 and (db.get_setting("library_enrich_h") != time.strftime("%Y%m%d%H", time.localtime(now))):
        db.set_setting("library_enrich_h", time.strftime("%Y%m%d%H", time.localtime(now)))
        try:
            enrich(limit=6, deadline=time.time() + 20)
        except Exception:  # noqa: BLE001
            pass
    return sent
