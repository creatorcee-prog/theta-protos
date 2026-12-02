"""Vantage core: local-first storage, a cached HTTP fetch, and the region gazetteer.

Standard library only, like the rest of Theta. Everything is written to VANTAGE_DATA first
(default ~/.local/share/vantage); with no writable folder it runs from memory and says so.
"""
import gzip
import json
import math
import os
import re
import ssl
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

UA = os.environ.get("VANTAGE_UA", "Mozilla/5.0 (compatible; vantage/0.1; personal OSINT reader)")


class Store:
    """One JSON file per key. `mode` is 'file' or 'memory' (shown in the app's footer)."""

    def __init__(self, path=None):
        self._mem, self._lock = {}, threading.RLock()
        self.path = path if path is not None else os.environ.get(
            "VANTAGE_DATA", os.path.join(os.path.expanduser("~"), ".local", "share", "vantage"))
        self.mode = "memory"
        if self.path:
            try:
                os.makedirs(self.path, exist_ok=True)
                probe = os.path.join(self.path, ".probe")
                with open(probe, "w") as fh:
                    fh.write("ok")
                os.remove(probe)
                self.mode = "file"
            except OSError:
                self.mode = "memory"

    def _file(self, key):
        return os.path.join(self.path, re.sub(r"[^A-Za-z0-9_.-]", "_", key) + ".json")

    def get(self, key, default=None):
        with self._lock:
            if key in self._mem:
                return self._mem[key]
            if self.mode == "file":
                try:
                    with open(self._file(key), encoding="utf-8") as fh:
                        self._mem[key] = json.load(fh)
                        return self._mem[key]
                except (OSError, ValueError):
                    pass
            return default

    def set(self, key, value):
        with self._lock:
            self._mem[key] = value
            if self.mode == "file":
                tmp = self._file(key) + ".tmp"
                try:
                    with open(tmp, "w", encoding="utf-8") as fh:
                        json.dump(value, fh, separators=(",", ":"))
                    os.replace(tmp, self._file(key))
                except OSError:
                    pass


_STORE = None


def store():
    global _STORE
    if _STORE is None:
        _STORE = Store()
    return _STORE


def set_store(s):
    """Tests, and Theta when it mounts Vantage on its own storage."""
    global _STORE
    _STORE = s


def now():
    return time.time()


def ts(s):
    """Any feed's date string -> epoch seconds (None when unreadable). No zone means UTC."""
    if not s:
        return None
    s = s.strip()
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp()
    except ValueError:
        pass
    try:
        return parsedate_to_datetime(s).timestamp()
    except (TypeError, ValueError):
        return None


_CTX = None


def _ctx():
    global _CTX
    if _CTX is None:
        _CTX = ssl.create_default_context()
        for extra in (os.environ.get("SSL_CERT_FILE"), os.environ.get("REQUESTS_CA_BUNDLE"),
                      os.environ.get("CURL_CA_BUNDLE")):
            if extra and os.path.exists(extra):
                try:
                    _CTX.load_verify_locations(extra)
                except (OSError, ssl.SSLError):
                    pass
    return _CTX


def http_get(url, timeout=14, headers=None, data=None):
    h = {"User-Agent": UA, "Accept": "*/*"}
    h.update(headers or {})
    req = urllib.request.Request(url, headers=h, data=data)
    for attempt in (1, 2, 3):
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=_ctx()) as r:
                body = r.read()
                if (r.headers.get("Content-Encoding") or "").lower() == "gzip":   # only when a feed insists on it
                    body = gzip.decompress(body)
                return body
        except urllib.error.HTTPError:
            raise                      # the server answered; asking again is rude
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            if attempt == 3 or data is not None:
                raise                  # two retries for a dropped connection, reads only
            time.sleep(0.7 * attempt)


def get_json(url, **kw):
    return json.loads(http_get(url, **kw).decode("utf-8", "replace"))


def get_text(url, **kw):
    return http_get(url, **kw).decode("utf-8", "replace")


_FETCH_LOCKS = {}
_FETCH_GUARD = threading.Lock()


def cached(name, ttl, fetch, keep=True):
    """Run `fetch()` at most once per `ttl` seconds. A failure keeps the last good data
    (stale is better than blank) and records the error, which the Sources tab shows."""
    key = "snap:" + name
    snap = store().get(key)
    if snap and now() - snap.get("t", 0) < ttl:
        return snap.get("data")
    with _FETCH_GUARD:
        lock = _FETCH_LOCKS.setdefault(name, threading.Lock())
    with lock:
        snap = store().get(key)
        if snap and now() - snap.get("t", 0) < ttl:
            return snap.get("data")
        try:
            data = fetch()
            store().set(key, {"t": now(), "ok_t": now(), "data": data, "err": None, "fails": 0, "ttl": ttl})
            return data
        except Exception as e:  # noqa: BLE001  one feed failing must never take the page down
            old = snap or {}
            fails = (old.get("fails") or 0) + 1
            # Outage protection: back off (1, 2, 4 ... 30 min) instead of hammering a feed that is down,
            # and keep serving the last good answer, marked with its age.
            wait = min(1800, 60 * 2 ** (fails - 1))
            store().set(key, {"t": now() - ttl + wait, "ok_t": old.get("ok_t"), "fails": fails, "ttl": ttl,
                              "data": old.get("data") if keep else None,
                              "err": f"{type(e).__name__}: {str(e)[:160]}"})
            return old.get("data") if keep else None


def age_of(name):
    """Seconds since this feed last answered (None if it never has)."""
    s = store().get("snap:" + name) or {}
    return now() - s["ok_t"] if s.get("ok_t") else None


def feed_health(names):
    out = []
    for n in names:
        s = store().get("snap:" + n) or {}
        out.append({"feed": n, "ok_t": s.get("ok_t"), "err": s.get("err"), "fails": s.get("fails") or 0,
                    "stale": bool(s.get("ok_t") and s.get("ttl") and now() - s["ok_t"] > 3 * s["ttl"]),
                    "state": "error" if s.get("err") else ("ok" if s.get("ok_t") else "waiting")})
    return out


# ---- geography ----
def haversine_km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * math.asin(min(1.0, math.sqrt(a)))


# Theaters: (id, name, (lat_min, lat_max, lon_min, lon_max), keywords). An aircraft belongs to the
# first box that holds it, so narrower boxes come first. Keywords geotag news and social text.
REGIONS = [
    ("taiwan", "Taiwan Strait", (20.0, 27.5, 116.0, 124.0),
     ["taiwan", "taipei", "taiwan strait", "kinmen", "pla navy", "pla air"]),
    ("korea", "Korean Peninsula", (33.0, 43.5, 123.0, 132.0),
     ["korea", "pyongyang", "seoul", "dmz", "dprk"]),
    ("scs", "South China Sea", (3.0, 20.0, 105.0, 121.0),
     ["south china sea", "spratly", "scarborough", "paracel", "second thomas", "philippine"]),
    ("japan", "Japan and W. Pacific", (24.0, 46.0, 132.0, 150.0),
     ["japan", "okinawa", "yokosuka", "tokyo", "guam", "philippine sea"]),
    ("eastmed", "Eastern Mediterranean", (30.0, 37.5, 24.0, 37.0),
     ["eastern mediterranean", "cyprus", "lebanon", "beirut", "israel", "gaza", "tel aviv", "haifa",
      "hezbollah", "idf"]),
    ("redsea", "Red Sea and Bab-el-Mandeb", (11.0, 30.0, 37.0, 46.0),
     ["red sea", "bab-el-mandeb", "bab el-mandeb", "yemen", "houthi", "gulf of aden", "suez", "sanaa"]),
    ("gulf", "Persian Gulf and Hormuz", (22.0, 31.0, 46.0, 60.0),
     ["persian gulf", "hormuz", "iran", "tehran", "qatar", "bahrain", "kuwait", "gulf of oman", "irgc"]),
    ("levant", "Iraq and Syria", (29.0, 38.0, 37.0, 49.0),
     ["iraq", "baghdad", "syria", "damascus", "erbil", "aleppo"]),
    ("blacksea", "Black Sea", (40.5, 47.5, 27.0, 42.0),
     ["black sea", "crimea", "odesa", "odessa", "sevastopol", "novorossiysk"]),
    ("ukraine", "Ukraine", (44.0, 52.5, 22.0, 40.5),
     ["ukraine", "kyiv", "kharkiv", "donbas", "donetsk", "zaporizhzhia", "kherson", "kursk", "belgorod"]),
    ("baltic", "Baltic", (53.0, 66.0, 9.0, 30.0),
     ["baltic", "kaliningrad", "estonia", "latvia", "lithuania", "finland", "gotland", "suwalki"]),
    ("arctic", "Arctic and High North", (66.0, 84.0, -45.0, 60.0),
     ["arctic", "svalbard", "barents", "norwegian sea", "kola", "giuk", "greenland"]),
    ("southasia", "India and Pakistan", (22.0, 37.0, 60.0, 80.0),
     ["pakistan", "kashmir", "islamabad", "new delhi", "line of control"]),
    ("caribbean", "Caribbean", (8.0, 24.0, -90.0, -58.0),
     ["venezuela", "caracas", "caribbean", "cuba", "guyana"]),
    ("europe", "Europe", (35.0, 66.0, -11.0, 27.0), ["nato"]),
    ("alaska", "Alaska and N. Pacific", (50.0, 72.0, -180.0, -130.0), ["alaska", "bering", "aleutian"]),
    ("conus", "Continental US", (24.0, 50.0, -125.0, -66.0), []),
]
REGION_NAME = {r[0]: r[1] for r in REGIONS}
_THE = {"taiwan", "korea", "scs", "eastmed", "redsea", "gulf", "blacksea", "baltic", "arctic", "caribbean", "conus"}


def place(rid):
    """The theater's name as it reads in a sentence ("over the Black Sea", "over Ukraine")."""
    return ("the " if rid in _THE else "") + REGION_NAME[rid]
REGION_BOX = {r[0]: r[2] for r in REGIONS}


def region_center(rid):
    b = REGION_BOX[rid]
    return ((b[0] + b[1]) / 2, (b[2] + b[3]) / 2)


def region_of(lat, lon):
    for rid, _n, (a, b, c, d), _k in REGIONS:
        if a <= lat <= b and c <= lon <= d:
            return rid
    return None


_KW = [(rid, re.compile(r"\b(" + "|".join(re.escape(k) for k in kws) + r")\b", re.I))
       for rid, _n, _b, kws in REGIONS if kws]


def regions_in_text(text):
    """Every theater a piece of text names, strongest first (count of keyword hits)."""
    hits = []
    for rid, rx in _KW:
        n = len(rx.findall(text or ""))
        if n:
            hits.append((n, rid))
    return [rid for _n, rid in sorted(hits, reverse=True)]


MIL_WORDS = re.compile(
    r"\b(military|army|navy|naval|air ?force|troops?|soldiers?|missiles?|drones?|airstrikes?|strikes?|"
    r"warships?|carrier|destroyer|submarine|fighter jets?|bombers?|tankers?|deploy(?:s|ed|ment|ing)?|"
    r"mobili[sz]ation|exercise|drills?|artillery|invasion|incursion|ceasefire|air ?space|notam|"
    r"shelling|nuclear|ballistic|intercept(?:s|ed)?|sortie|blockade)\b", re.I)

_STOP = set("""the and for with from that this have has had are was were will would could should their
there about after before into over under than then them they said says say amid near more most
what when where which while who whom your been being also just not but its his her our out new
news live update updates latest report reports reported video watch breaking amp how why can may""".split())


def tokens(text):
    return {w for w in re.findall(r"[a-z0-9][a-z0-9'-]{2,}", (text or "").lower())
            if w not in _STOP and len(w) > 3}


def strip_html(s):
    s = re.sub(r"(?is)<(script|style).*?</\1>", " ", s or "")
    s = re.sub(r"(?i)<br\s*/?>|</p>", "\n", s)
    s = re.sub(r"<[^>]+>", " ", s)
    import html as _h
    return re.sub(r"[ \t\r\f\v]+", " ", _h.unescape(s)).strip()
