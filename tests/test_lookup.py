"""Lookup (server/lookup.py): one search over TMDB, AniList, Open Library and RAWG; title and person pages; the
library link; the tool. No network: each source's answer is faked in the shape the real API gives."""
import json, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_TICK="0", TMDB_API_KEY="eyJtest")
os.environ.pop("RAWG_API_KEY", None)
from server import db, library, lookup
from server.tools import ToolError


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
CALLS = []


def fake(url, headers=None, data=None, timeout=12):
    CALLS.append((url, headers))
    if "themoviedb" in url:
        if "/search/multi" in url:
            return {"results": [{"media_type": "movie", "id": 693134, "title": "Dune: Part Two", "release_date": "2024-02-27", "poster_path": "/p.jpg", "popularity": 300, "vote_average": 8.2, "vote_count": 6000},
                                {"media_type": "person", "id": 1190668, "name": "Timothée Chalamet", "profile_path": "/t.jpg", "known_for_department": "Acting", "known_for": [{"title": "Dune"}], "popularity": 90},
                                {"media_type": "tv", "id": 1, "name": "Dune: Prophecy", "first_air_date": "2024-11-17", "poster_path": None, "popularity": 50, "vote_average": 7.0, "vote_count": 5}]}
        if "/movie/693134" in url:
            return {"title": "Dune: Part Two", "release_date": "2024-02-27", "poster_path": "/p.jpg", "backdrop_path": "/b.jpg", "runtime": 167, "overview": "Paul unites with the Fremen.",
                    "genres": [{"name": "Science Fiction"}], "vote_average": 8.2, "vote_count": 6000, "tagline": "Long live the fighters.",
                    "credits": {"cast": [{"id": 1190668, "name": "Timothée Chalamet", "character": "Paul Atreides", "profile_path": "/t.jpg"}], "crew": [{"name": "Denis Villeneuve", "job": "Director"}]},
                    "videos": {"results": [{"site": "YouTube", "type": "Trailer", "key": "abc"}]},
                    "watch/providers": {"results": {"US": {"link": "https://www.themoviedb.org/movie/693134/watch", "flatrate": [{"provider_name": "Max", "logo_path": "/m.png"}], "rent": [{"provider_name": "Apple TV", "logo_path": "/a.png"}]}}},
                    "recommendations": {"results": [{"id": 438631, "title": "Dune", "release_date": "2021-09-15", "poster_path": "/d.jpg", "media_type": "movie"}]},
                    "external_ids": {"imdb_id": "tt15239678"}, "release_dates": {"results": [{"iso_3166_1": "US", "release_dates": [{"certification": "PG-13"}]}]}}
        if "/person/1190668" in url:
            return {"name": "Timothée Chalamet", "profile_path": "/t.jpg", "biography": "An actor.", "birthday": "1995-12-27", "place_of_birth": "New York", "known_for_department": "Acting",
                    "combined_credits": {"cast": [{"id": 693134, "media_type": "movie", "title": "Dune: Part Two", "release_date": "2024-02-27", "character": "Paul", "vote_count": 6000},
                                                  {"id": 693134, "media_type": "movie", "title": "Dune: Part Two", "vote_count": 6000}], "crew": []},
                    "external_ids": {"imdb_id": "nm3154303"}}
    if "anilist" in url:
        q = json.loads(data)
        if "search:" in q["query"]:
            return {"data": {"Page": {"media": [{"id": 154587, "type": "ANIME", "format": "TV", "title": {"english": "Frieren: Beyond Journey's End", "romaji": "Sousou no Frieren"},
                                                 "coverImage": {"large": "https://s4.anilist.co/c.jpg"}, "startDate": {"year": 2023}, "averageScore": 90, "popularity": 500000}] if q["variables"]["t"] == "ANIME" else []}}}
        return {"data": {"Media": {"id": 154587, "type": "ANIME", "format": "TV", "status": "FINISHED", "title": {"english": "Frieren", "romaji": "Sousou no Frieren", "native": "葬送のフリーレン"},
                                   "description": "An elf <i>mage</i>.", "coverImage": {"extraLarge": "https://s4.anilist.co/c.jpg"}, "bannerImage": None, "startDate": {"year": 2023},
                                   "episodes": 28, "duration": 24, "genres": ["Fantasy"], "averageScore": 90, "studios": {"nodes": [{"name": "MADHOUSE"}]}, "staff": {"edges": []},
                                   "characters": {"edges": [{"role": "MAIN", "node": {"name": {"full": "Frieren"}, "image": {"medium": ""}}, "voiceActors": [{"id": 1, "name": {"full": "Atsumi Tanezaki"}, "image": {"medium": "https://x/a.jpg"}}]}]},
                                   "trailer": {"id": "qgQ", "site": "youtube"}, "externalLinks": [{"site": "Crunchyroll", "url": "https://www.crunchyroll.com/x", "type": "STREAMING"}],
                                   "recommendations": {"nodes": [{"mediaRecommendation": None}]}, "siteUrl": "https://anilist.co/anime/154587", "idMal": 52991}}}
    if "openlibrary.org/works/" in url:
        return {"title": "Dune", "description": {"value": "Arrakis."}, "covers": [11481354], "authors": [], "subjects": ["Science fiction"]}
    if "openlibrary" in url:
        return {"docs": [{"key": "/works/OL893414W", "title": "Dune", "author_name": ["Frank Herbert"], "first_publish_year": 1965, "cover_i": 11481354, "edition_count": 300}]}
    raise ToolError("no fake for " + url)


lookup._http = fake
r = lookup.search("dune")
kinds = {x["kind"] for x in r["results"]}
check("one search over every source with a key", {"movie", "person", "tv", "book"} <= kinds and not r["errors"], r)
check("an exact title match comes first, then popularity", r["results"][0]["title"].lower() == "dune", [x["title"] for x in r["results"]])
check("TMDB is asked with the token as a Bearer header", any(h and h.get("Authorization") == "Bearer eyJtest" for u, h in CALLS if "themoviedb" in u))
check("a rating only with enough votes", next(x for x in r["results"] if x["kind"] == "tv")["rating"] is None)
check("kind filters", {x["kind"] for x in lookup.search("dune", "person")["results"]} == {"person"})
n = len(CALLS)
lookup.search("dune")
check("searches are cached", len(CALLS) == n)
t = lookup.title("tmdb:movie:693134")
check("a movie: runtime, rating, makers, cast, trailer", t["runtime"] == 167 and t["certification"] == "PG-13" and t["makers"] == ["Denis Villeneuve"]
      and t["cast"][0] == {"id": "tmdb:person:1190668", "name": "Timothée Chalamet", "role": "Paul Atreides", "img": "https://image.tmdb.org/t/p/w185/t.jpg"}
      and t["trailer"] == "https://www.youtube.com/watch?v=abc", t)
check("where to watch in the US, and the IMDb link", t["watch"]["options"]["Stream"][0]["name"] == "Max" and "Rent" in t["watch"]["options"] and t["links"]["IMDb"].endswith("tt15239678/"))
check("TMDB's credit is on the page", "not endorsed or certified by TMDB" in t["credit"])
p = lookup.person("tmdb:person:1190668")
check("a person: born, bio, and each work once", p["born"] == "1995-12-27" and len(p["works"]) == 1 and p["links"]["IMDb"].endswith("nm3154303/"), p)
a = lookup.title("anilist:ANIME:154587")
check("anime from AniList: episodes, score out of 10, voice actors, where to stream, no HTML", a["episodes"] == 28 and a["scores"] == {"AniList": 9.0}
      and a["cast"][0]["name"] == "Atsumi Tanezaki" and a["cast"][0]["role"] == "Frieren" and a["watch"]["options"]["Stream"][0]["name"] == "Crunchyroll"
      and "<i>" not in a["overview"] and a["links"]["MyAnimeList"].endswith("/52991"), a)
for bad in ("tmdb:movie:x", "nope", "anilist:NOVEL:1", "ol:../x", "rawg:../../x"):
    try:
        lookup.title(bad)
        check(f"{bad} is refused", False)
    except ToolError:
        pass
check("ids that aren't ids are refused", True)
os.environ["TMDB_API_KEY"] = ""
r = lookup.search("frieren")
check("without TMDB, anime and books still answer, and the page is told", r["results"][0]["kind"] == "anime" and r["sources"]["tmdb"] is False and r["results"][0]["sub"] == "Anime · TV series")
os.environ["TMDB_API_KEY"] = "eyJtest"
it, _ = library.add_library_item("Dune: Part Two", "movie", "queue", "tmdb:movie:693134", "https://image.tmdb.org/t/p/w500/p.jpg")
check("punctuation doesn't stop an exact match", lookup.search("dune part two")["results"][0]["title"] == "Dune: Part Two")
check("the library keeps the lookup id and the poster", library.find_ref("tmdb:movie:693134")["id"] == it["id"] and it["image"].endswith("/p.jpg"))
lookup._cache.clear()
out = lookup._t_lookup({"query": "dune part two"}, {})
check("the tool: the top title with makers, cast, where to watch, and the other matches", "Dune: Part Two (2024, movie)" in out and "Denis Villeneuve" in out
      and "Stream: Max" in out and "Other matches" in out, out)
print("all lookup tests passed")
