"""Library (server/library.py, medialog.py, media_sources.py): the media log's own format, merging that never
overwrites what the user set, the actions, the tools, the release calendar's "following" and the release-day post.
No network: the sources are faked."""
import os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
for k in ("PROTOS_TICK", "TMDB_API_KEY", "RAWG_API_KEY", "MAL_CLIENT_ID", "MAL_USERNAME", "LIBRARY_DOC_URL", "LENZ_DOC_URL"):
    os.environ.pop(k, None)
from server import db, library as L, media_sources as ms


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
LOG = """Key
(AN) anime
Current
Family
* Frieren (AN) - Ep 5 (w/ Sam)
* Elden Ring -G 2x
In Queue
S-Tier
* Solo Leveling (MW)
Waiting for new seasons
* Dandadan (AN)
Overall Rankings
1. Fullmetal Alchemist: Brotherhood (AN) MAL 9.1
2. Breaking Bad (S) IMDB 9.5
"""
r = L.merge_into_library(L.parse_media_log(LOG))
lib = {x["title"]: x for x in L.library()}
check("the log's own format: sections, kinds, progress, who with, times", r["added"] == 6 and lib["Frieren"]["status"] == "current"
      and lib["Frieren"]["kind"] == "anime" and lib["Frieren"]["progress"] == "Ep 5" and lib["Frieren"]["with"] == "Sam"
      and lib["Elden Ring"]["kind"] == "game" and lib["Elden Ring"]["times"] == 2, lib)
check("rankings and scores", lib["Fullmetal Alchemist: Brotherhood"]["rank"] == 1 and lib["Breaking Bad"]["scores"] == {"IMDB": 9.5}
      and lib["Dandadan"]["status"] == "waiting" and lib["Solo Leveling"]["kind"] == "manhwa")
it = L.update_library_item(lib["Frieren"]["id"], "next")
check("+1 episode", it["progress"] == "Ep 6")
it = L.update_library_item(lib["Frieren"]["id"], "watched", 9)
check("finished with a rating", it["status"] == "done" and it["rating"] == 9 and it["done_at"])
L.merge_into_library(L.parse_media_log(LOG))
check("an older log doesn't undo what the user set", L.find("Frieren")["status"] == "done")
out = L._t_update({"title": "Chainsaw Man", "action": "watched", "value": 8, "kind": "anime"}, {})
check("the tool logs a finish it didn't know about, with where it ranks", "Chainsaw Man: 8/10" in out and "above 0 of the 1" in out, out)
check("the tool asks to rate an unrated finish", "out of 10" in L._t_update({"title": "Solo Leveling", "action": "watched"}, {}))
out = L._t_list({}, {})
check("library_list: now, waiting, favorites in order", "Waiting on new seasons: Dandadan" in out and "Favorites, in order: Fullmetal Alchemist: Brotherhood; Breaking Bad" in out, out)
check("the context names what they're on", "Elden Ring" in L.context("theta", 0))

# releases: following, soonest first, and the release-day post (once)
from datetime import date
today = date(2027, 1, 10)
ms._rel_tmdb = lambda d: [{"title": "Breaking Bad: The Movie", "kind": "movie", "date": "2027-01-10", "pop": 5, "image": "https://img/x.jpg", "url": "https://tmdb/1"},
                          {"title": "Some Film", "kind": "movie", "date": "2027-01-11", "pop": 50, "image": "", "url": "https://tmdb/2"}]
ms._rel_anime = lambda d: [{"title": "Dandadan Season 2", "kind": "anime", "date": "2027-01-12", "pop": 9, "image": "", "url": "https://mal/3"}]
ms._rel_games = lambda d: (_ for _ in ()).throw(RuntimeError("RAWG down"))
by, err = ms.refresh_releases(today)
rel = ms.releases(today)
check("a source that fails is noted, the rest still come in", "games" in err and len(rel) == 3, (err, rel))
check("titles on your list are marked following (a waiting show's new season)", next(x for x in rel if x["title"] == "Dandadan Season 2")["followed"] == "Dandadan")
check("a finished show you didn't mark beloved isn't followed", next(x for x in rel if x["title"] == "Breaking Bad: The Movie")["followed"] is None)
db.set_setting("library", [dict(x, beloved=True) if x["title"] == "Breaking Bad" else x for x in L.library()])
rel = ms.releases(today)
check("a beloved one is", next(x for x in rel if x["title"] == "Breaking Bad: The Movie")["followed"] == "Breaking Bad")
ms._today = lambda: today
ms.sync_all = lambda: {}
ms.refresh_releases = lambda today=None: ({}, {})
POSTED = []
db.add_message = lambda bot, role, text, meta=None: POSTED.append(text) or {"id": 1, "text": text}
sent = ms.tick(time.time())
check("release day: what you follow that's out today is posted", len(sent) == 1 and "Breaking Bad: The Movie" in POSTED[0] and "Some Film" not in POSTED[0], POSTED)
db.set_setting("library_daily", {})
check("once", ms.tick(time.time()) == [])
print("all library tests passed")
