"""Social outlets: public posts from Bluesky, Mastodon, Reddit, Telegram and (with a token) X.

Read-only and public-only: no logins, no private groups, nothing posted. Every platform is an
adapter that returns the same post shape, so a new outlet is one function. What is followed is a
plain config (store key `social_cfg`), editable from the Sources tab or VANTAGE_SOCIAL (JSON).

How social counts (the calm rule): a post is a lead, not a fact. Posts alone make a "rumored"
item, however many accounts repeat it. It becomes "reported" when an account on the trusted list
carries it or one outlet does, and "confirmed" only through independent outlets (feeds.cluster).
"""
import json
import os
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote

from core import MIL_WORDS, cached, get_json, get_text, now, regions_in_text, store, strip_html
from core import ts as _ts

DEFAULT_CFG = {
    "bluesky": {
        "on": True,
        # Accounts checked to exist on 2026-11-14. "trusted" = has a public verification method or
        # an editorial process; the owner can change this list.
        "accounts": ["bellingcat.com", "osinttechnical.bsky.social", "auroraintel.bsky.social",
                     "intelcrab.bsky.social", "usni.org", "kyivindependent.com", "reuters.com", "apnews.com"],
        "trusted": ["bellingcat.com", "usni.org", "kyivindependent.com", "reuters.com", "apnews.com"],
        "queries": ["airspace closed", "NOTAM military", "tanker aircraft orbit", "carrier strike group"],
    },
    "mastodon": {"on": True, "instance": "mastodon.social", "tags": ["osint", "geopolitics"]},
    "reddit": {"on": True, "subs": ["worldnews", "CredibleDefense", "geopolitics"]},
    "telegram": {"on": True, "channels": ["kyivindependent_official"], "trusted": ["kyivindependent_official"]},
    # X has no free read API. With X_BEARER_TOKEN set (a paid X API plan), this runs a recent search.
    "x": {"on": False, "queries": ["(NOTAM OR airspace) closed -is:retweet lang:en"]},
}
PLATFORMS = {"bluesky": "Bluesky", "mastodon": "Mastodon", "reddit": "Reddit", "telegram": "Telegram", "x": "X"}
LISTS = {"bluesky": ("accounts", "queries", "trusted"), "mastodon": ("tags",), "reddit": ("subs",),
         "telegram": ("channels", "trusted"), "x": ("queries",)}


def config():
    cfg = json.loads(json.dumps(DEFAULT_CFG))
    env = os.environ.get("VANTAGE_SOCIAL")
    for layer in ([json.loads(env)] if env else []) + [store().get("social_cfg") or {}]:
        for k, v in layer.items():
            if k in cfg and isinstance(v, dict):
                cfg[k].update(v)
    return cfg


def update_config(platform, key, value):
    """Sources tab: turn a platform on or off, or replace one of its lists."""
    if platform not in DEFAULT_CFG:
        raise ValueError("unknown platform")
    saved = dict(store().get("social_cfg") or {})
    p = dict(saved.get(platform) or {})
    if key == "on":
        p["on"] = bool(value)
    elif key in LISTS[platform]:
        items = [re.sub(r"^[@#]|^r/", "", str(v).strip()) for v in (value or [])]
        p[key] = [v for v in dict.fromkeys(items) if v and len(v) <= 120][:30]
    elif key == "instance" and platform == "mastodon":
        if not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", str(value)):
            raise ValueError("instance must be a host name")
        p[key] = str(value)
    else:
        raise ValueError("unknown setting")
    saved[platform] = p
    store().set("social_cfg", saved)
    for name in list(_FEEDS_SEEN):
        store().set("snap:" + name, None)  # refetch with the new lists
    return config()


def _post(platform, handle, text, url, t, **kw):
    text = re.sub(r"\s+", " ", text or "").strip()
    return dict({"platform": platform, "handle": handle, "text": text[:600], "url": url, "t": t or now()}, **kw)


# ---- Bluesky (AT Protocol public AppView, no login) ----
def _bsky_view(p, trusted, repost=False):
    rec = p.get("record") or {}
    h = (p.get("author") or {}).get("handle", "")
    rkey = (p.get("uri") or "").rsplit("/", 1)[-1]
    return _post("bluesky", h, rec.get("text"), "https://bsky.app/profile/%s/post/%s" % (h, rkey),
                 _ts(rec.get("createdAt")), trusted=h in trusted, repost=repost,
                 reach=(p.get("repostCount") or 0) + (p.get("likeCount") or 0))


def bluesky(cfg):
    trusted, out = set(cfg.get("trusted", [])), []
    for a in cfg.get("accounts", []):
        d = get_json("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=%s&limit=15"
                     "&filter=posts_no_replies" % quote(a))
        for f in d.get("feed", []):
            out.append(_bsky_view(f["post"], trusted, repost=bool(f.get("reason"))))
    for q in cfg.get("queries", []):
        d = get_json("https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%s&limit=20&sort=latest&lang=en"
                     % quote(q))
        out += [_bsky_view(p, trusted) for p in d.get("posts", [])]
    return out


# ---- Mastodon (public hashtag timelines) ----
def mastodon(cfg):
    out = []
    for tag in cfg.get("tags", []):
        d = get_json("https://%s/api/v1/timelines/tag/%s?limit=20" % (cfg.get("instance", "mastodon.social"),
                                                                     quote(tag)))
        for s in d:
            acct = s.get("account") or {}
            out.append(_post("mastodon", acct.get("acct", ""), strip_html(s.get("content")), s.get("url") or s.get("uri"),
                             _ts(s.get("created_at")), reach=(s.get("reblogs_count") or 0) + (s.get("favourites_count") or 0),
                             repost=bool(s.get("reblog")), bot=bool(acct.get("bot"))))
    return out


# ---- Reddit (public subreddit Atom feeds) ----
def reddit(cfg):
    out = []
    for n, sub in enumerate(cfg.get("subs", [])):
        if n:
            time.sleep(2)  # Reddit answers 429 to back-to-back anonymous requests
        x = get_text("https://www.reddit.com/r/%s/new/.rss?limit=25" % quote(sub))
        root = ET.fromstring(x.encode("utf-8"))
        ns = {"a": "http://www.w3.org/2005/Atom"}
        for e in root.findall("a:entry", ns):
            link = e.find("a:link", ns)
            author = e.findtext("a:author/a:name", "", ns).lstrip("/")
            out.append(_post("reddit", "r/%s %s" % (sub, author), e.findtext("a:title", "", ns),
                             link.get("href") if link is not None else "",
                             _ts(e.findtext("a:published", "", ns) or e.findtext("a:updated", "", ns))))
    return out


# ---- Telegram (a public channel's web preview page; private chats are out of reach, by design) ----
_TG_MSG = re.compile(r'data-post="([^"]+)".*?(?=data-post="|\Z)', re.S)
_TG_TEXT = re.compile(r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>', re.S)
_TG_TIME = re.compile(r'<time datetime="([^"]+)"')


def parse_telegram(page, trusted=()):
    out = []
    for m in _TG_MSG.finditer(page):
        post, block = m.group(1), m.group(0)
        tx, tm = _TG_TEXT.search(block), _TG_TIME.search(block)
        if not tx or not tm:
            continue
        ch = post.split("/")[0]
        out.append(_post("telegram", ch, strip_html(tx.group(1)), "https://t.me/" + post, _ts(tm.group(1)),
                         trusted=ch.lower() in {t.lower() for t in trusted},
                         repost="tgme_widget_message_forwarded_from" in block))
    return out


def telegram(cfg):
    out = []
    for ch in cfg.get("channels", []):
        out += parse_telegram(get_text("https://t.me/s/" + quote(ch)), cfg.get("trusted", []))
    return out


# ---- X (only with a paid API token; untested against the live API) ----
def x(cfg):
    tok = os.environ.get("X_BEARER_TOKEN")
    if not tok:
        raise RuntimeError("X_BEARER_TOKEN is not set (X has no free read API)")
    out = []
    for q in cfg.get("queries", []):
        d = get_json("https://api.x.com/2/tweets/search/recent?max_results=25&tweet.fields=created_at,"
                     "public_metrics&expansions=author_id&user.fields=username&query=" + quote(q),
                     headers={"Authorization": "Bearer " + tok})
        users = {u["id"]: u["username"] for u in (d.get("includes") or {}).get("users", [])}
        for t in d.get("data", []):
            h = users.get(t.get("author_id"), "")
            out.append(_post("x", h, t.get("text"), "https://x.com/%s/status/%s" % (h, t["id"]),
                             _ts(t.get("created_at")), reach=(t.get("public_metrics") or {}).get("retweet_count", 0)))
    return out


ADAPTERS = {"bluesky": bluesky, "mastodon": mastodon, "reddit": reddit, "telegram": telegram, "x": x}
_FEEDS_SEEN = set()


def posts():
    """Every enabled platform's recent posts that read as military or security news, tagged by theater."""
    cfg = config()
    on = [p for p in ADAPTERS if cfg[p].get("on")]

    def one(p):
        _FEEDS_SEEN.add("social:" + p)
        return cached("social:" + p, 600, lambda: ADAPTERS[p](cfg[p])) or []
    with ThreadPoolExecutor(5) as ex:
        got = list(ex.map(one, on))
    cutoff, seen, out = now() - 48 * 3600, set(), []
    for p in (p for ps in got for p in ps):
        key = (p["platform"], p["url"])
        if p["t"] < cutoff or key in seen or len(p["text"]) < 25:
            continue
        seen.add(key)
        regs = regions_in_text(p["text"])
        if not (MIL_WORDS.search(p["text"]) and (regs or p.get("trusted"))) or p.get("bot"):
            continue  # off-topic for this app; the platform itself is the place to read the rest
        p = dict(p, region=regs[0] if regs else None)
        out.append(p)
    out.sort(key=lambda p: p["t"], reverse=True)
    return out


def status():
    cfg = config()
    out = []
    for p, label in PLATFORMS.items():
        s = store().get("snap:social:" + p) or {}
        out.append({"id": p, "name": label, "on": bool(cfg[p].get("on")), "err": s.get("err"), "ok_t": s.get("ok_t"),
                    "fetched": len(s.get("data") or []),
                    "lists": {k: cfg[p].get(k, []) for k in LISTS[p]},
                    "instance": cfg[p].get("instance"),
                    "needs": "X_BEARER_TOKEN (paid X API)" if p == "x" and not os.environ.get("X_BEARER_TOKEN") else None})
    return out
