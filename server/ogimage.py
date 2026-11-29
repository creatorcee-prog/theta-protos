"""Pictures for Home: the image a page shows when it's shared (og:image, twitter:image, image_src), so news stories,
deals and finds show their picture, and an image proxy so the app never loads them from the site itself (no tracking
pixel sees the user's address, no mixed content, no hotlink blocks).

    find(url)        -> https image URL or "" (cached in setting "og_cache"; only public addresses, browser.check_url)
    warm(items)      look up the missing ones in the background (Home never waits on a site)
    proxied(url)     -> "/api/img?u=..." for the app
    GET /api/img?u=  the image, fetched once and kept on disk (IMG_KEEP files), signed-in only
"""
import hashlib
import html
import os
import re
import threading
import time
import urllib.parse
import urllib.request

from . import db

UA = "Mozilla/5.0 (compatible; Theta/1.0; personal assistant)"
CACHE_MAX, IMG_KEEP, IMG_MAX = 800, 400, 5_000_000
_lock = threading.Lock()
_busy = set()
_META = re.compile(r"<meta\b[^>]*>", re.I)
_ATTR = re.compile(r'([\w:-]+)\s*=\s*("([^"]*)"|\'([^\']*)\')')


def _safe(url):
    if not str(url or "").startswith("https://"):
        return False
    try:
        from . import browser
        return not browser.check_url(url)
    except Exception:  # noqa: BLE001
        return False


def _get(url, limit, accept="text/html"):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=8) as r:
        return r.read(limit), r.headers.get("Content-Type", ""), r.geturl()


def parse(page, base):
    """The share image named in a page's head, as an absolute https URL, or ""."""
    found = {}
    for tag in _META.findall(page):
        a = {m.group(1).lower(): html.unescape(m.group(3) if m.group(3) is not None else m.group(4)) for m in _ATTR.finditer(tag)}
        key = (a.get("property") or a.get("name") or "").lower()
        if key in ("og:image", "og:image:secure_url", "og:image:url", "twitter:image", "twitter:image:src") and a.get("content"):
            found.setdefault(key, a["content"])
    m = re.search(r'<link\b[^>]*rel=["\']image_src["\'][^>]*href=["\']([^"\']+)', page, re.I)
    if m:
        found.setdefault("image_src", html.unescape(m.group(1)))
    for key in ("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src", "image_src"):
        if found.get(key):
            u = urllib.parse.urljoin(base, found[key].strip())
            if u.startswith("http://"):
                u = "https://" + u[7:]
            if u.startswith("https://"):
                return u
    return ""


def find(url):
    cache = db.get_setting("og_cache") or {}
    if url in cache:
        return cache[url][0]
    img = ""
    if _safe(url):
        try:
            page, ctype, final = _get(url, 600_000)
            if "html" in ctype or not ctype:
                img = parse(page.decode("utf-8", "replace"), final)
        except Exception:  # noqa: BLE001  a site that won't answer: no picture, try again in a day
            img = ""
    with _lock:
        cache = db.get_setting("og_cache") or {}
        cache[url] = [img, time.time()]
        if len(cache) > CACHE_MAX:
            for k in sorted(cache, key=lambda k: cache[k][1])[:len(cache) - CACHE_MAX]:
                cache.pop(k, None)
        db.set_setting("og_cache", cache)
    return img


def cached(url):
    v = (db.get_setting("og_cache") or {}).get(url)
    return v[0] if v else None


def fill(items, limit=12):
    """Give items without an image the cached one (now), and look up the rest in the background."""
    cache = db.get_setting("og_cache") or {}
    todo = []
    for it in items:
        if it.get("image") or not it.get("url"):
            continue
        if it["url"] in cache:
            it["image"] = cache[it["url"]][0]
        elif len(todo) < limit:
            todo.append(it["url"])
    if todo:
        warm(todo)
    return items


def warm(urls):
    urls = [u for u in urls if u not in _busy]
    if not urls or os.environ.get("PROTOS_TICK") == "0" and not os.environ.get("PROTOS_OG"):
        return
    _busy.update(urls)

    def go():
        try:
            for u in urls:
                find(u)
        finally:
            _busy.difference_update(urls)
    threading.Thread(target=go, name="og-image", daemon=True).start()


def proxied(url):
    return "/api/img?u=" + urllib.parse.quote(url, safe="") if str(url or "").startswith("https://") else (url or "")


def _dir():
    d = os.path.join(db.data_dir(), "imgcache")
    os.makedirs(d, exist_ok=True)
    return d


def _prune(d):
    fs = sorted((os.path.join(d, f) for f in os.listdir(d)), key=lambda p: os.path.getmtime(p))
    for p in fs[:max(0, len(fs) - IMG_KEEP)]:
        try:
            os.remove(p)
        except OSError:
            pass


def route(req, start):
    from .app import HTTPError
    if req.method not in ("GET", "HEAD"):
        raise HTTPError(405, "method not allowed")
    url = str(req.query.get("u") or "")
    if not _safe(url):
        raise HTTPError(400, "not an image Theta can fetch")
    d = _dir()
    key = hashlib.sha256(url.encode()).hexdigest()[:40]
    path = os.path.join(d, key)
    if os.path.isfile(path):
        with open(path, "rb") as f:
            raw = f.read()
        ctype = (open(path + ".type").read() if os.path.isfile(path + ".type") else "image/jpeg")
    else:
        try:
            raw, ctype, _ = _get(url, IMG_MAX + 1, accept="image/avif,image/webp,image/*")
        except Exception:  # noqa: BLE001
            raise HTTPError(502, "the image didn't load") from None
        ctype = ctype.split(";")[0].strip().lower()
        if not ctype.startswith("image/") or ctype == "image/svg+xml" or len(raw) > IMG_MAX:
            raise HTTPError(415, "not an image")
        with open(path, "wb") as f:
            f.write(raw)
        with open(path + ".type", "w") as f:
            f.write(ctype)
        _prune(d)
    start("200 OK", [("Content-Type", ctype), ("Content-Length", str(len(raw))), ("Cache-Control", "private, max-age=86400"),
                     ("X-Content-Type-Options", "nosniff")])
    return [raw] if req.method == "GET" else [b""]


ROUTES = {"/api/img": route}
