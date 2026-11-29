"""Media and the web (server/connectors.py): Spotify (the user's sign-in; SPOTIFY_CLIENT_ID/SECRET), YouTube (the
Google sign-in, with YouTube read access), Reddit (public feeds of the subreddits the user lists; no account needed).
Netflix has no API; it's a browser app.

Tools: spotify_now, spotify_control (write), spotify_find_play (write), youtube_new (latest from subscriptions),
youtube_search, reddit_feed. Spotify playback control needs Spotify Premium (Spotify's rule)."""
import html
import re
import time
import urllib.parse

from . import connectors as C
from .tools import ToolError

# ---------------------------------------------------------------- Spotify

SP = "https://api.spotify.com/v1"


def _sp(c, path, method="GET", body=None):
    return C.http(method, SP + path, headers=C.bearer(c), body=body)


def _track(t):
    return f"{t.get('name')} by {', '.join(a['name'] for a in t.get('artists') or [])}" if t else ""


def _spotify_now(args, ctx):
    c = C.need("spotify")
    try:
        p = _sp(c, "/me/player")
    except ToolError:
        p = None
    if p and p.get("item"):
        return f"Playing{' (paused)' if not p.get('is_playing') else ''}: {_track(p['item'])} on {(p.get('device') or {}).get('name', 'a device')}."
    rec = (_sp(c, "/me/player/recently-played?limit=5") or {}).get("items") or []
    return "Nothing playing. Recently: " + "; ".join(_track(i.get("track")) for i in rec)


def _spotify_control(args, ctx):
    c = C.need("spotify")
    a = str(args.get("action") or "").lower()
    path = {"play": ("/me/player/play", "PUT"), "pause": ("/me/player/pause", "PUT"), "next": ("/me/player/next", "POST"),
            "previous": ("/me/player/previous", "POST")}.get(a)
    if not path:
        raise ToolError("action must be play, pause, next or previous")
    _sp(c, path[0], path[1], {} if path[1] == "PUT" else None)
    return f"Spotify: {a}."


def _spotify_find_play(args, ctx):
    c = C.need("spotify")
    q, kind = str(args.get("query") or "").strip(), str(args.get("kind") or "track")
    if kind not in ("track", "album", "playlist", "artist"):
        kind = "track"
    items = ((_sp(c, f"/search?type={kind}&limit=1&q=" + urllib.parse.quote(q)) or {}).get(kind + "s") or {}).get("items") or []
    if not items:
        return f"Nothing on Spotify for {q!r}."
    it = items[0]
    body = {"uris": [it["uri"]]} if kind == "track" else {"context_uri": it["uri"]}
    if args.get("queue") and kind == "track":
        _sp(c, "/me/player/queue?uri=" + urllib.parse.quote(it["uri"]), "POST")
        return f"Queued {_track(it)}."
    _sp(c, "/me/player/play", "PUT", body)
    return f"Playing {_track(it) if kind == 'track' else it.get('name')}."


def _sp_home(c, now):
    try:
        p = _sp(c, "/me/player/currently-playing")
    except ToolError:
        return []
    t = (p or {}).get("item")
    if not t:
        return []
    imgs = (t.get("album") or {}).get("images") or []
    return [{"title": t.get("name"), "sub": ", ".join(a["name"] for a in t.get("artists") or []), "image": imgs[0]["url"] if imgs else "",
             "url": (t.get("external_urls") or {}).get("spotify", "")}]


C.register({"id": "spotify", "name": "Spotify", "cat": "Media", "kind": "oauth", "what": "Play, queue and find music",
            "auth_url": "https://accounts.spotify.com/authorize", "token_url": "https://accounts.spotify.com/api/token", "basic": True,
            "scopes": ["user-read-playback-state", "user-modify-playback-state", "user-read-currently-playing", "user-read-recently-played"],
            "account": lambda c: (_sp(c, "/me") or {}).get("display_name", ""), "home": _sp_home,
            "link": "https://developer.spotify.com/dashboard"})

# ---------------------------------------------------------------- YouTube (the Google sign-in)

YT = "https://www.googleapis.com/youtube/v3"


def _yt(path, **params):
    from . import google
    google._need("youtube")
    return google.api("GET", YT + path, params=params)


def _youtube_new(args, ctx):
    subs = (_yt("/subscriptions", mine="true", part="snippet", maxResults=30, order="relevance").get("items") or [])
    vids = []
    for s in subs[:12]:
        ch = s["snippet"]["resourceId"]["channelId"]
        up = "UU" + ch[2:]
        for v in (_yt("/playlistItems", playlistId=up, part="snippet", maxResults=2).get("items") or []):
            sn = v["snippet"]
            vids.append((sn.get("publishedAt", ""), f"{sn.get('channelTitle')}: {sn.get('title')} https://youtu.be/{sn['resourceId']['videoId']}"))
    vids.sort(reverse=True)
    return "Newest from your subscriptions:\n" + "\n".join(f"- {v[1]} ({v[0][:10]})" for v in vids[:15]) if vids else "No new videos."


def _youtube_search(args, ctx):
    r = _yt("/search", q=str(args.get("query") or ""), part="snippet", type="video", maxResults=8).get("items") or []
    return "\n".join(f"- {html.unescape(i['snippet']['title'])} ({i['snippet']['channelTitle']}) https://youtu.be/{i['id']['videoId']}" for i in r) or "Nothing found."


# ---------------------------------------------------------------- Reddit, public feeds


def _subs(c):
    return [s for s in re.split(r"[,\s]+", str(c.get("subreddits") or "").replace("r/", "")) if re.fullmatch(r"\w{2,21}", s)]


def _rd(sub, sort="hot", n=10):
    j = C.http("GET", f"https://www.reddit.com/r/{sub}/{sort}.json?limit={n}&raw_json=1", headers={"User-Agent": "Theta/1.0 (personal assistant)"})
    out = []
    for p in ((j or {}).get("data") or {}).get("children") or []:
        d = p.get("data") or {}
        if d.get("stickied"):
            continue
        img = ""
        prev = ((d.get("preview") or {}).get("images") or [{}])[0].get("source") or {}
        if str(prev.get("url", "")).startswith("https://"):
            img = prev["url"]
        elif str(d.get("thumbnail", "")).startswith("https://"):
            img = d["thumbnail"]
        out.append({"title": d.get("title", ""), "url": "https://www.reddit.com" + d.get("permalink", ""), "score": d.get("score", 0),
                    "comments": d.get("num_comments", 0), "image": img, "sub": sub})
    return out


def _rd_check(c):
    subs = _subs(c)
    if not subs:
        raise ValueError("list at least one subreddit, like 'denver, homelab'")
    _rd(subs[0], n=1)
    return ", ".join("r/" + s for s in subs[:5])


def _reddit_feed(args, ctx):
    c = C.need("reddit")
    subs = [str(args["subreddit"]).replace("r/", "")] if args.get("subreddit") else _subs(c)
    posts = []
    for s in subs[:8]:
        posts += _rd(s, "top" if args.get("top") else "hot", 8)
    posts.sort(key=lambda p: -p["score"])
    return "\n".join(f"- r/{p['sub']}: {p['title']} ({p['score']} points, {p['comments']} comments) {p['url']}" for p in posts[:25]) or "Nothing."


def _rd_home(c, now):
    subs = _subs(c)
    posts = []
    for s in subs[:3]:
        posts += _rd(s, "top", 3)
    posts.sort(key=lambda p: (not p["image"], -p["score"]))
    return [{"title": p["title"][:90], "sub": f"r/{p['sub']}", "image": p["image"], "url": p["url"]} for p in posts[:2]]


C.register({"id": "reddit", "name": "Reddit", "cat": "Web", "kind": "key", "what": "Catch up on the subreddits you follow",
            "fields": [{"key": "subreddits", "label": "Subreddits", "placeholder": "denver, homelab, buildapcsales"}],
            "check": _rd_check, "home": _rd_home, "link": "https://www.reddit.com/subreddits/mine",
            "how": "No account needed: type the subreddits you want Theta to follow, separated by commas."})

C.register({"id": "netflix", "name": "Netflix", "cat": "Media", "kind": "browser", "what": "Track what you're watching",
            "site": "https://www.netflix.com/login", "domains": ("netflix.com",),
            "how": "Netflix has no API, so Theta uses netflix.com in its own browser: sign in there once."})

_S = {"type": "string"}
TOOLS = [
    {"name": "spotify_now", "risk": "read", "run": _spotify_now, "description": "What's playing on Spotify (or what played recently).",
     "params": {"type": "object", "properties": {}}},
    {"name": "spotify_control", "risk": "write", "run": _spotify_control, "description": "Spotify: play, pause, next or previous (needs Premium).",
     "params": {"type": "object", "properties": {"action": _S}, "required": ["action"]}},
    {"name": "spotify_find_play", "risk": "write", "run": _spotify_find_play,
     "description": "Find something on Spotify and play it (or queue a track with queue=true). kind: track, album, playlist or artist.",
     "params": {"type": "object", "properties": {"query": _S, "kind": _S, "queue": {"type": "boolean"}}, "required": ["query"]}},
    {"name": "youtube_new", "risk": "read", "untrusted": True, "run": _youtube_new, "description": "The newest videos from the user's YouTube subscriptions.",
     "params": {"type": "object", "properties": {}}},
    {"name": "youtube_search", "risk": "read", "untrusted": True, "run": _youtube_search, "description": "Search YouTube videos.",
     "params": {"type": "object", "properties": {"query": _S}, "required": ["query"]}},
    {"name": "reddit_feed", "risk": "read", "untrusted": True, "run": _reddit_feed,
     "description": "Hot (or top=true) posts from the user's subreddits, or one subreddit.",
     "params": {"type": "object", "properties": {"subreddit": _S, "top": {"type": "boolean"}}}},
]
RELEVANT = r"\b(spotify|music|song|playlist|album|play|pause|skip|queue|youtube|videos?|subscriptions?|reddit|subreddit|netflix)\b"
