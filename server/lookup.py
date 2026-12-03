"""Lookup (owner, Dec 3): the Library as an IMDb of its own. Search movies, TV, people, anime, manga, books and games;
open a title (poster, plot, genres, runtime or episodes, ratings, cast with photos, trailer, where to watch in the US,
more like it) or a person (photo, bio, what they're known for); put anything in the Library in one tap.

    TMDB         movies, TV, people, where to watch (its data from JustWatch). Free for personal use, TMDB_API_KEY: the
                 v4 read access token (sent as a Bearer header) or the v3 key. TMDB asks for a credit wherever its data
                 shows; the pages carry it. https://www.themoviedb.org/api-terms-of-use
    AniList      anime and manga, no key (GraphQL, about 90 requests a minute)
    Open Library books, no key
    RAWG         games, RAWG_API_KEY (free for personal use)

Ids say where a thing comes from: tmdb:movie:693134, tmdb:tv:1396, tmdb:person:1190668, anilist:ANIME:154587,
anilist:MANGA:30013, ol:OL893414W, rawg:elden-ring. Answers are cached 6 hours in memory.

    GET /api/lookup/search?q=&kind=all|movie|tv|anime|manga|book|game|person   {results, sources}
    GET /api/lookup/title?id=                                                   one title
    GET /api/lookup/person?id=                                                  one person
"""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from .tools import ToolError

UA = "theta-protos/1.0 (personal assistant)"
TMDB, IMG = "https://api.themoviedb.org/3", "https://image.tmdb.org/t/p/"
TTL, CACHE_MAX = 6 * 3600, 600
CREDIT = "This product uses the TMDB API but is not endorsed or certified by TMDB. Where to watch: JustWatch, via TMDB."
_cache, _lock = {}, threading.Lock()
KIND_OF = {"movie": "movie", "tv": "show", "anime": "anime", "manga": "manga", "book": "book", "game": "game"}


def _http(url, headers=None, data=None, timeout=12):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        host = urllib.parse.urlsplit(url).netloc
        if e.code == 404:
            raise ToolError("not found") from None
        if e.code in (401, 403) and "themoviedb" in host:
            raise ToolError("TMDB refused the key (TMDB_API_KEY)") from None
        raise ToolError(f"{host} answered {e.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise ToolError(f"{urllib.parse.urlsplit(url).netloc} didn't answer ({type(e).__name__})") from None


def cached(key, fn):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < TTL:
            return hit[1]
    v = fn()
    with _lock:
        _cache[key] = (now, v)
        if len(_cache) > CACHE_MAX:
            for k, _ in sorted(_cache.items(), key=lambda kv: kv[1][0])[:CACHE_MAX // 5]:
                _cache.pop(k, None)
    return v


def sources():
    return {"tmdb": bool(os.environ.get("TMDB_API_KEY", "").strip()), "anilist": True, "books": True, "rawg": bool(os.environ.get("RAWG_API_KEY", "").strip())}


# ---------------------------------------------------------------- TMDB
def _tmdb(path, **params):
    key = os.environ.get("TMDB_API_KEY", "").strip()
    if not key:
        raise ToolError("movies and TV need TMDB_API_KEY")
    headers = None
    if key.startswith("eyJ") or len(key) > 40:
        headers = {"Authorization": f"Bearer {key}"}
    else:
        params["api_key"] = key
    return _http(TMDB + path + ("?" + urllib.parse.urlencode(params) if params else ""), headers)


def _img(path, size="w342"):
    return IMG + size + path if path else ""


def _year(d):
    return (d or "")[:4] or None


def _tmdb_hit(r):
    mt = r.get("media_type")
    if mt == "person":
        known = ", ".join((k.get("title") or k.get("name") or "") for k in (r.get("known_for") or [])[:2])
        return {"id": f"tmdb:person:{r['id']}", "kind": "person", "title": r.get("name"), "img": _img(r.get("profile_path"), "w185"),
                "sub": (r.get("known_for_department") or "") + (f" · {known}" if known else ""), "pop": r.get("popularity") or 0}
    if mt not in ("movie", "tv"):
        return None
    return {"id": f"tmdb:{mt}:{r['id']}", "kind": mt, "title": r.get("title") or r.get("name"), "year": _year(r.get("release_date") or r.get("first_air_date")),
            "img": _img(r.get("poster_path")), "sub": "Movie" if mt == "movie" else "TV", "pop": r.get("popularity") or 0,
            "rating": round(r["vote_average"], 1) if r.get("vote_count", 0) >= 20 and r.get("vote_average") else None}


def _tmdb_search(q):
    return [h for h in (_tmdb_hit(r) for r in _tmdb("/search/multi", query=q, include_adult="false").get("results", [])) if h]


def _providers(wp):
    us = (wp or {}).get("results", {}).get("US") or {}
    out = {}
    for k, label in (("flatrate", "Stream"), ("free", "Free"), ("ads", "With ads"), ("rent", "Rent"), ("buy", "Buy")):
        xs = [{"name": p.get("provider_name"), "logo": _img(p.get("logo_path"), "w92")} for p in us.get(k) or []]
        if xs:
            out[label] = xs[:8]
    return {"link": us.get("link"), "options": out} if out else None


def _tmdb_title(mt, tid):
    d = _tmdb(f"/{mt}/{tid}", append_to_response="credits,videos,watch/providers,recommendations,external_ids,content_ratings,release_dates")
    trailer = next((v for v in (d.get("videos") or {}).get("results", []) if v.get("site") == "YouTube" and v.get("type") in ("Trailer", "Teaser")), None)
    cast = [{"id": f"tmdb:person:{c['id']}", "name": c.get("name"), "role": c.get("character") or (c.get("roles") or [{}])[0].get("character"),
             "img": _img(c.get("profile_path"), "w185")} for c in (d.get("credits") or {}).get("cast", [])[:18]]
    crew = (d.get("credits") or {}).get("crew", [])
    makers = [c.get("name") for c in crew if c.get("job") in ("Director", "Creator", "Showrunner")][:3] or [c.get("name") for c in d.get("created_by") or []][:3]
    ext = d.get("external_ids") or {}
    rating = None
    if mt == "movie":
        us = next((r for r in (d.get("release_dates") or {}).get("results", []) if r.get("iso_3166_1") == "US"), None)
        rating = next((x.get("certification") for x in (us or {}).get("release_dates", []) if x.get("certification")), None)
    else:
        rating = next((r.get("rating") for r in (d.get("content_ratings") or {}).get("results", []) if r.get("iso_3166_1") == "US"), None)
    return {
        "id": f"tmdb:{mt}:{tid}", "kind": mt, "title": d.get("title") or d.get("name"), "original": d.get("original_title") or d.get("original_name"),
        "year": _year(d.get("release_date") or d.get("first_air_date")), "img": _img(d.get("poster_path"), "w500"), "backdrop": _img(d.get("backdrop_path"), "w780"),
        "tagline": d.get("tagline") or "", "overview": d.get("overview") or "", "genres": [g["name"] for g in d.get("genres") or []],
        "runtime": d.get("runtime") or ((d.get("episode_run_time") or [None])[0]), "seasons": d.get("number_of_seasons"), "episodes": d.get("number_of_episodes"),
        "status": d.get("status"), "certification": rating, "makers": makers,
        "scores": {k: v for k, v in (("TMDB", round(d["vote_average"], 1) if d.get("vote_count", 0) >= 20 and d.get("vote_average") else None),) if v},
        "votes": d.get("vote_count"), "cast": cast, "trailer": f"https://www.youtube.com/watch?v={trailer['key']}" if trailer else None,
        "watch": _providers(d.get("watch/providers")),
        "similar": [h for h in (_tmdb_hit(dict(r, media_type=r.get("media_type") or mt)) for r in (d.get("recommendations") or {}).get("results", [])[:12]) if h],
        "links": {k: v for k, v in (("IMDb", f"https://www.imdb.com/title/{ext['imdb_id']}/" if ext.get("imdb_id") else None),
                                    ("TMDB", f"https://www.themoviedb.org/{mt}/{tid}")) if v},
        "library_kind": KIND_OF[mt], "credit": CREDIT}


def _tmdb_person(pid):
    d = _tmdb(f"/person/{pid}", append_to_response="combined_credits,external_ids")
    cc = d.get("combined_credits") or {}
    seen, works = set(), []
    for c in sorted((cc.get("cast") or []) + (cc.get("crew") or []), key=lambda c: -(c.get("vote_count") or 0)):
        if c.get("media_type") not in ("movie", "tv") or c["id"] in seen:
            continue
        seen.add(c["id"])
        works.append({"id": f"tmdb:{c['media_type']}:{c['id']}", "kind": c["media_type"], "title": c.get("title") or c.get("name"),
                      "year": _year(c.get("release_date") or c.get("first_air_date")), "img": _img(c.get("poster_path")),
                      "sub": c.get("character") or c.get("job") or ""})
    ext = d.get("external_ids") or {}
    return {"id": f"tmdb:person:{pid}", "kind": "person", "name": d.get("name"), "img": _img(d.get("profile_path"), "w500"),
            "bio": d.get("biography") or "", "known_for": d.get("known_for_department"), "born": d.get("birthday"), "died": d.get("deathday"),
            "place": d.get("place_of_birth"), "works": works[:40],
            "links": {k: v for k, v in (("IMDb", f"https://www.imdb.com/name/{ext['imdb_id']}/" if ext.get("imdb_id") else None),
                                        ("TMDB", f"https://www.themoviedb.org/person/{pid}")) if v}, "credit": CREDIT}


# ---------------------------------------------------------------- AniList
def _anilist(query, variables):
    d = _http("https://graphql.anilist.co", {"Content-Type": "application/json"}, json.dumps({"query": query, "variables": variables}).encode())
    if d.get("errors"):
        raise ToolError("AniList: " + str(d["errors"][0].get("message"))[:100])
    return d["data"]


_AL_SEARCH = "query($q:String,$t:MediaType){Page(perPage:10){media(search:$q,type:$t,isAdult:false,sort:SEARCH_MATCH){id type format title{english romaji} coverImage{large} startDate{year} averageScore popularity}}}"
_AL_ONE = ("query($id:Int){Media(id:$id){id type format status title{english romaji native} description(asHtml:false) coverImage{extraLarge} bannerImage "
           "startDate{year} episodes duration chapters volumes genres averageScore popularity studios(isMain:true){nodes{name}} "
           "staff(perPage:4,sort:RELEVANCE){edges{role node{name{full}}}} characters(perPage:12,sort:ROLE){edges{role node{name{full} image{medium}} "
           "voiceActors(language:JAPANESE){id name{full} image{medium}}}} trailer{id site} externalLinks{site url type} "
           "recommendations(perPage:10,sort:RATING_DESC){nodes{mediaRecommendation{id type title{english romaji} coverImage{large} startDate{year}}}} siteUrl idMal}}")


_FORMAT = {"TV": "Anime \u00b7 TV series", "TV_SHORT": "Anime \u00b7 shorts", "MOVIE": "Anime \u00b7 movie", "OVA": "Anime \u00b7 OVA",
           "ONA": "Anime \u00b7 web series", "SPECIAL": "Anime \u00b7 special", "MUSIC": "Anime \u00b7 music video", "MANGA": "Manga",
           "ONE_SHOT": "Manga \u00b7 one-shot", "NOVEL": "Light novel"}


def _al_title(t):
    return t.get("english") or t.get("romaji") or t.get("native") or ""


def _anilist_search(q, kind):
    out = []
    for t in (("ANIME", "MANGA") if kind == "all" else (kind.upper(),)):
        for m in _anilist(_AL_SEARCH, {"q": q, "t": t})["Page"]["media"]:
            k = "anime" if m["type"] == "ANIME" else "manga"
            out.append({"id": f"anilist:{m['type']}:{m['id']}", "kind": k, "title": _al_title(m["title"]), "year": (m.get("startDate") or {}).get("year"),
                        "img": (m.get("coverImage") or {}).get("large") or "", "sub": _FORMAT.get(m.get("format") or "", k.title()),
                        "pop": (m.get("popularity") or 0) / 50, "rating": round(m["averageScore"] / 10, 1) if m.get("averageScore") else None})
    return out


def _anilist_title(mtype, aid):
    m = _anilist(_AL_ONE, {"id": int(aid)})["Media"]
    k = "anime" if m["type"] == "ANIME" else ("manhwa" if (m.get("format") or "") == "MANHWA" else "manga")
    desc = re.sub(r"<[^>]+>", "", m.get("description") or "").replace("&quot;", '"').replace("&#039;", "'").strip()
    tr = m.get("trailer") or {}
    cast = []
    for e in (m.get("characters") or {}).get("edges", []):
        va = (e.get("voiceActors") or [None])[0]
        cast.append({"id": None, "name": (va or {}).get("name", {}).get("full") or e["node"]["name"]["full"], "role": e["node"]["name"]["full"],
                     "img": ((va or {}).get("image") or {}).get("medium") or (e["node"].get("image") or {}).get("medium") or ""})
    stream = [{"name": x["site"], "url": x["url"]} for x in m.get("externalLinks") or [] if x.get("type") == "STREAMING"]
    return {"id": f"anilist:{m['type']}:{m['id']}", "kind": "anime" if m["type"] == "ANIME" else "manga", "title": _al_title(m["title"]),
            "original": m["title"].get("native"), "year": (m.get("startDate") or {}).get("year"), "img": (m.get("coverImage") or {}).get("extraLarge") or "",
            "backdrop": m.get("bannerImage") or "", "tagline": "", "overview": desc[:1500], "genres": m.get("genres") or [],
            "runtime": m.get("duration"), "episodes": m.get("episodes"), "chapters": m.get("chapters"), "volumes": m.get("volumes"),
            "status": (m.get("status") or "").replace("_", " ").title(), "certification": None,
            "makers": [n["name"] for n in (m.get("studios") or {}).get("nodes", [])][:2] or [e["node"]["name"]["full"] for e in (m.get("staff") or {}).get("edges", [])][:2],
            "scores": {k2: v for k2, v in (("AniList", round(m["averageScore"] / 10, 1) if m.get("averageScore") else None),) if v},
            "cast": cast, "trailer": f"https://www.youtube.com/watch?v={tr['id']}" if tr.get("site") == "youtube" and tr.get("id") else None,
            "watch": {"link": None, "options": {"Stream": [{"name": s["name"], "logo": "", "url": s["url"]} for s in stream[:8]]}} if stream else None,
            "similar": [{"id": f"anilist:{r['type']}:{r['id']}", "kind": "anime" if r["type"] == "ANIME" else "manga", "title": _al_title(r["title"]),
                         "year": (r.get("startDate") or {}).get("year"), "img": (r.get("coverImage") or {}).get("large") or ""}
                        for r in ((n.get("mediaRecommendation") for n in (m.get("recommendations") or {}).get("nodes", [])) ) if r],
            "links": {k2: v for k2, v in (("AniList", m.get("siteUrl")), ("MyAnimeList", f"https://myanimelist.net/{m['type'].lower()}/{m['idMal']}" if m.get("idMal") else None)) if v},
            "library_kind": k, "credit": "Anime and manga data from AniList."}


# ---------------------------------------------------------------- Open Library and RAWG
def _ol_search(q):
    d = _http("https://openlibrary.org/search.json?" + urllib.parse.urlencode({"q": q, "limit": "10", "fields": "key,title,author_name,first_publish_year,cover_i,edition_count"}))
    return [{"id": "ol:" + x["key"].split("/")[-1], "kind": "book", "title": x.get("title"), "year": x.get("first_publish_year"),
             "img": f"https://covers.openlibrary.org/b/id/{x['cover_i']}-M.jpg" if x.get("cover_i") else "",
             "sub": ", ".join((x.get("author_name") or [])[:2]) or "Book", "pop": (x.get("edition_count") or 0) * 3} for x in d.get("docs", [])]


def _ol_title(wid):
    d = _http(f"https://openlibrary.org/works/{urllib.parse.quote(wid)}.json")
    desc = d.get("description")
    desc = desc.get("value") if isinstance(desc, dict) else (desc or "")
    authors = []
    for a in (d.get("authors") or [])[:3]:
        key = ((a.get("author") or {}).get("key") or "")
        try:
            authors.append(_http(f"https://openlibrary.org{key}.json").get("name"))
        except ToolError:
            pass
    cov = (d.get("covers") or [None])[0]
    return {"id": f"ol:{wid}", "kind": "book", "title": d.get("title"), "year": (d.get("first_publish_date") or "")[-4:] or None,
            "img": f"https://covers.openlibrary.org/b/id/{cov}-L.jpg" if cov and cov > 0 else "", "backdrop": "", "tagline": "",
            "overview": re.sub(r"\s+", " ", desc)[:1500], "genres": (d.get("subjects") or [])[:6], "makers": [a for a in authors if a],
            "scores": {}, "cast": [], "trailer": None, "watch": None, "similar": [],
            "links": {"Open Library": f"https://openlibrary.org/works/{wid}"}, "library_kind": "book", "credit": "Book data from Open Library."}


def _rawg(path, **params):
    key = os.environ.get("RAWG_API_KEY", "").strip()
    if not key:
        raise ToolError("games need RAWG_API_KEY")
    return _http("https://api.rawg.io/api" + path + "?" + urllib.parse.urlencode(dict(params, key=key)))


def _rawg_search(q):
    return [{"id": f"rawg:{g['slug']}", "kind": "game", "title": g.get("name"), "year": _year(g.get("released")), "img": g.get("background_image") or "",
             "sub": ", ".join(sorted({p["platform"]["name"] for p in g.get("parent_platforms") or []})[:3]) or "Game", "pop": (g.get("added") or 0) / 100,
             "rating": round(g["metacritic"] / 10, 1) if g.get("metacritic") else None} for g in _rawg("/games", search=q, page_size="10").get("results", [])]


def _rawg_title(slug):
    g = _rawg(f"/games/{slug}")
    return {"id": f"rawg:{slug}", "kind": "game", "title": g.get("name"), "year": _year(g.get("released")), "img": g.get("background_image") or "",
            "backdrop": g.get("background_image_additional") or "", "tagline": "", "overview": re.sub(r"\s+", " ", g.get("description_raw") or "")[:1500],
            "genres": [x["name"] for x in g.get("genres") or []], "runtime": None, "makers": [x["name"] for x in g.get("developers") or []][:3],
            "scores": {k: v for k, v in (("Metacritic", g.get("metacritic")),) if v}, "cast": [], "trailer": None,
            "watch": {"link": None, "options": {"On": [{"name": p["platform"]["name"], "logo": ""} for p in g.get("platforms") or []][:8]}} if g.get("platforms") else None,
            "similar": [], "links": {"RAWG": f"https://rawg.io/games/{slug}"}, "library_kind": "game", "credit": "Game data from RAWG."}


# ---------------------------------------------------------------- the API
def search(q, kind="all"):
    q = " ".join(str(q or "").split())[:100]
    if len(q) < 2:
        return {"results": [], "errors": {}, "sources": sources()}
    jobs = {}
    if kind in ("all", "movie", "tv", "person") and sources()["tmdb"]:
        jobs["tmdb"] = lambda: _tmdb_search(q)
    if kind in ("all", "anime", "manga"):
        jobs["anilist"] = lambda: _anilist_search(q, kind)
    if kind in ("all", "book"):
        jobs["books"] = lambda: _ol_search(q)
    if kind in ("all", "game") and sources()["rawg"]:
        jobs["rawg"] = lambda: _rawg_search(q)
    results, errors = [], {}
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = {n: ex.submit(cached, f"s:{n}:{kind}:{q.lower()}", fn) for n, fn in jobs.items()}
        for n, f in futs.items():
            try:
                results += f.result(timeout=15)
            except Exception as e:  # noqa: BLE001  one source down: the others still answer
                errors[n] = str(e)[:120]
    if kind not in ("all", "anime", "manga"):
        results = [r for r in results if r["kind"] == kind]
    norm = lambda x: re.sub(r"[^a-z0-9]", "", str(x or "").lower())
    ql = norm(q)
    results.sort(key=lambda r: (-(1 if norm(r.get("title")) == ql else 0), -min(r.get("pop") or 0, 500)))
    return {"results": results[:30], "errors": errors, "sources": sources()}


def title(tid):
    parts = str(tid or "").split(":")
    if parts[0] == "tmdb" and len(parts) == 3 and parts[1] in ("movie", "tv") and parts[2].isdigit():
        return cached(tid, lambda: _tmdb_title(parts[1], parts[2]))
    if parts[0] == "anilist" and len(parts) == 3 and parts[1] in ("ANIME", "MANGA") and parts[2].isdigit():
        return cached(tid, lambda: _anilist_title(parts[1], parts[2]))
    if parts[0] == "ol" and len(parts) == 2 and re.fullmatch(r"OL\d+W", parts[1]):
        return cached(tid, lambda: _ol_title(parts[1]))
    if parts[0] == "rawg" and len(parts) == 2 and re.fullmatch(r"[a-z0-9-]{1,100}", parts[1]):
        return cached(tid, lambda: _rawg_title(parts[1]))
    raise ToolError("that isn't a title id")


def person(pid):
    parts = str(pid or "").split(":")
    if parts[:2] == ["tmdb", "person"] and len(parts) == 3 and parts[2].isdigit():
        return cached(pid, lambda: _tmdb_person(parts[2]))
    raise ToolError("that isn't a person id")


def _t_lookup(args, ctx):
    q, kind = str(args.get("query") or "").strip(), str(args.get("kind") or "all")
    hits = search(q, kind)["results"]
    if not hits:
        return f"Nothing found for {q!r}."
    top = hits[0]
    if top["kind"] == "person":
        p = person(top["id"])
        return (f"{p['name']} ({p.get('known_for') or ''}{', born ' + p['born'] if p.get('born') else ''}). Known for: "
                + "; ".join(f"{w['title']} ({w['year'] or '?'})" for w in p["works"][:10]) + ". " + p["bio"][:400])
    t = title(top["id"])
    bits = [f"{t['title']} ({t.get('year') or '?'}, {t['kind']})", ", ".join(t["genres"][:4])]
    if t.get("makers"):
        bits.append("by " + ", ".join(t["makers"]))
    if t.get("scores"):
        bits.append(", ".join(f"{k} {v}" for k, v in t["scores"].items()))
    if t.get("episodes"):
        bits.append(f"{t['episodes']} episodes")
    if t.get("cast"):
        bits.append("cast: " + ", ".join(f"{c['name']} ({c['role']})" if c.get("role") else c["name"] for c in t["cast"][:6]))
    if t.get("watch"):
        bits.append("in the US: " + "; ".join(f"{k}: {', '.join(x['name'] for x in v[:5])}" for k, v in t["watch"]["options"].items()))
    others = [f"{h['title']} ({h.get('year') or '?'}, {h['kind']})" for h in hits[1:4]]
    return (". ".join(b for b in bits if b) + ". " + t["overview"][:500] + (f"\nOther matches: {'; '.join(others)}" if others else "")
            + "\nThe user can open it in the Library's search for the full page.")


def route(req, start):
    from .app import HTTPError, respond_json
    from . import ogimage

    def arg(k):
        return req.query.get(k) or ""
    px = lambda u: ogimage.proxied(u) if u else ""
    try:
        if req.path == "/api/lookup/search":
            r = search(arg("q"), arg("kind") or "all")
            for x in r["results"]:
                x["img"] = px(x.get("img"))
            return respond_json(start, r)
        if req.path == "/api/lookup/title":
            t = json.loads(json.dumps(title(arg("id"))))
            t["img"], t["backdrop"] = px(t.get("img")), px(t.get("backdrop"))
            for c in t["cast"]:
                c["img"] = px(c.get("img"))
            for s in t["similar"]:
                s["img"] = px(s.get("img"))
            for opts in ((t.get("watch") or {}).get("options") or {}).values():
                for o in opts:
                    o["logo"] = px(o.get("logo"))
            from . import library
            have = library.find_ref(t["id"]) or library.find(t["title"])
            t["in_library"] = {"id": have["id"], "status": have["status"], "rating": have.get("rating"), "progress": have.get("progress")} if have else None
            return respond_json(start, t)
        if req.path == "/api/lookup/person":
            p = json.loads(json.dumps(person(arg("id"))))
            p["img"] = px(p.get("img"))
            for w in p["works"]:
                w["img"] = px(w.get("img"))
            return respond_json(start, p)
    except ToolError as e:
        raise HTTPError(404 if "not found" in str(e) or "isn't" in str(e) else 502, str(e))
    raise HTTPError(404, "not found")


TOOLS = [{"name": "media_lookup", "risk": "read", "run": _t_lookup,
          "description": ("Look up a movie, TV show, anime, manga, book, game or person: year, genres, who made it, ratings, cast, "
                          "episodes, where to watch it in the US and the plot. Use it for any question about a title or an actor "
                          "instead of web search. Example: {\"query\": \"Frieren\"}, {\"query\": \"Pedro Pascal\", \"kind\": \"person\"}. "
                          "kind: all, movie, tv, anime, manga, book, game or person."),
          "params": {"type": "object", "properties": {"query": {"type": "string"}, "kind": {"type": "string"}}, "required": ["query"]}}]
ROUTES = {"/api/lookup/search": route, "/api/lookup/title": route, "/api/lookup/person": route}
