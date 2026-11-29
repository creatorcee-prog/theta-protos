"""Places: where home, work and the user's other places are, and a log of where they've been.

Places are kept in setting "places": [{id, kind ("home"|"work"|"other"), label, address, lat, lon, radius_m}], at
most MAX. An address is found on OpenStreetMap's public geocoder (Nominatim, its usage policy: one request at a time,
a real User-Agent); the app can also send the phone's own position for a place ("I'm here now"). Home also fills
the profile's Home field, so weather and travel times keep working as before.

The location log (setting "loc_log", newest last, at most LOG_MAX) is where the user has been, from two sources:
    app       the rounded spot the app shares for alerts near you (about 10 km: good for trips, not for commutes)
    shortcut  an iPhone Shortcut that posts the exact spot (on arriving or leaving a place, or every few hours),
              with a location-only token: POST /api/places/ping {lat, lon} and header x-theta-loc: <token>.
              The token can post a location and nothing else; making a new one retires the old.

Apple's Find My has no API for other apps (people, devices and AirTags stay inside Apple's apps), so the Shortcut
is the supported way to give Theta precise location from an iPhone.

    GET    /api/places                  {places, log_size, token_set, last}
    POST   /api/places {kind, label, address?|lat+lon}   add or replace (home and work are one each)
    DELETE /api/places?id=...
    POST   /api/places/token            a new location-only token (shown once)
"""
import hashlib
import hmac
import json
import math
import re
import secrets
import threading
import time
import urllib.parse
import urllib.request

from . import db
from .tools import ToolError

MAX, LOG_MAX = 20, 4000
KINDS = ("home", "work", "other")
UA = "Theta/1.0 (personal assistant; places)"
_lock = threading.Lock()


def places():
    v = db.get_setting("places")
    return [p for p in v if isinstance(p, dict) and p.get("id")] if isinstance(v, list) else []


def km(a_lat, a_lon, b_lat, b_lon):
    p = math.pi / 180
    h = math.sin((b_lat - a_lat) * p / 2) ** 2 + math.cos(a_lat * p) * math.cos(b_lat * p) * math.sin((b_lon - a_lon) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(min(1, h)))


def geocode(address):
    """(lat, lon, display) for an address, from OpenStreetMap's Nominatim, or None."""
    q = urllib.parse.urlencode({"q": address, "format": "json", "limit": 1})
    req = urllib.request.Request("https://nominatim.openstreetmap.org/search?" + q, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            got = json.loads(r.read(400_000).decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001  offline or refused: the place is kept without a position
        return None
    if not got:
        return None
    return float(got[0]["lat"]), float(got[0]["lon"]), str(got[0].get("display_name") or "")[:160]


def add(kind, label="", address="", lat=None, lon=None, radius_m=None):
    kind = str(kind or "other").lower()
    if kind not in KINDS:
        raise ToolError("kind must be home, work or other")
    label = re.sub(r"\s+", " ", str(label or "")).strip()[:40] or kind.title()
    address = re.sub(r"\s+", " ", str(address or "")).strip()[:200]
    if lat is None or lon is None:
        if not address:
            raise ToolError("give an address, or send where you are now")
        g = geocode(address)
        lat, lon = (g[0], g[1]) if g else (None, None)
    else:
        lat, lon = float(lat), float(lon)
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ToolError("that position is out of range")
    p = {"id": secrets.token_hex(3), "kind": kind, "label": label, "address": address,
         "lat": round(lat, 5) if lat is not None else None, "lon": round(lon, 5) if lon is not None else None,
         "radius_m": int(radius_m or (150 if kind != "other" else 120))}
    with _lock:
        ps = [x for x in places() if not (kind in ("home", "work") and x["kind"] == kind)]
        if len(ps) >= MAX:
            raise ToolError(f"that's {MAX} places; remove one first")
        db.set_setting("places", ps + [p])
    if kind == "home" and address:
        try:
            from . import account
            account.save_profile({"home": address[:80]})
        except Exception:  # noqa: BLE001
            pass
    return p


def remove(pid):
    with _lock:
        ps = places()
        keep = [p for p in ps if p["id"] != str(pid)]
        db.set_setting("places", keep)
    return len(keep) != len(ps)


def where(lat, lon):
    """The saved place this position is in (nearest within its radius), or None."""
    best = None
    for p in places():
        if p.get("lat") is None:
            continue
        d = km(lat, lon, p["lat"], p["lon"]) * 1000
        if d <= max(p.get("radius_m") or 150, 60) and (best is None or d < best[0]):
            best = (d, p)
    return best[1] if best else None


# ---------------------------------------------------------------- the location log

def log():
    v = db.get_setting("loc_log")
    return v if isinstance(v, list) else []


def record(lat, lon, src="app", now=None):
    """Adds a point to the log (a repeat of the last spot within 30 minutes is skipped)."""
    now = time.time() if now is None else now
    lat, lon = round(float(lat), 5), round(float(lon), 5)
    with _lock:
        lg = log()
        if lg and lg[-1]["src"] == src and now - lg[-1]["t"] < 1800 and km(lat, lon, lg[-1]["lat"], lg[-1]["lon"]) < 0.05:
            return False
        lg.append({"t": int(now), "lat": lat, "lon": lon, "src": src})
        db.set_setting("loc_log", lg[-LOG_MAX:])
    return True


def _hash(tok):
    return hashlib.sha256(tok.encode()).hexdigest()


def new_token():
    tok = "loc_" + secrets.token_urlsafe(24)
    db.set_setting("loc_token", _hash(tok))
    return tok


def token_ok(got):
    want = db.get_setting("loc_token")
    return bool(got and isinstance(want, str) and hmac.compare_digest(_hash(got), want))


# ---------------------------------------------------------------- for Theta

def prompt_lines():
    ps = places()
    if not ps:
        return ""
    return "Their places: " + "; ".join(f"{p['label']}" + (f" ({p['address']})" if p.get("address") else "") for p in ps) + "."


def context(bot, now):
    line = prompt_lines()
    lg = log()
    if lg and now - lg[-1]["t"] < 6 * 3600 and lg[-1]["src"] == "shortcut":
        at = where(lg[-1]["lat"], lg[-1]["lon"])
        if at:
            line = (line + " " if line else "") + f"Last seen at {at['label']}."
    return line


def _t_list(args, ctx):
    ps = places()
    if not ps:
        return "No places saved yet. The user can add home, work and others in Settings > Places."
    return "\n".join(f"- {p['label']} ({p['kind']}): {p.get('address') or 'pinned on the map'}" for p in ps)


def _t_add(args, ctx):
    p = add(args.get("kind"), args.get("label"), args.get("address"))
    return f"Saved {p['label']}" + (" (found it on the map)." if p.get("lat") is not None else " (couldn't find it on the map; it's saved by name).")


# ---------------------------------------------------------------- routes

def route(req, start):
    from .app import HTTPError, respond_json
    if req.path == "/api/places/token":
        if req.method != "POST":
            raise HTTPError(405, "method not allowed")
        return respond_json(start, {"token": new_token()})
    if req.method == "POST":
        b = req.json() or {}
        try:
            add(b.get("kind"), b.get("label"), b.get("address"), b.get("lat"), b.get("lon"))
        except ToolError as e:
            raise HTTPError(400, str(e)) from None
    elif req.method == "DELETE":
        remove(req.query.get("id"))
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    lg = log()
    return respond_json(start, {"places": places(), "log_size": len(lg), "token_set": bool(db.get_setting("loc_token")),
                                "last": lg[-1] if lg else None})


def ping(req, start):
    """The iPhone Shortcut's location post; the location-only token is its only key."""
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    if not token_ok(req.header("x-theta-loc") or ""):
        raise HTTPError(401, "that location token isn't right; make a new one in Settings > Places")
    b = req.json() or {}
    try:
        lat, lon = float(b["lat"]), float(b["lon"])
    except (TypeError, KeyError, ValueError):
        raise HTTPError(400, "send {lat, lon}") from None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPError(400, "out of range")
    record(lat, lon, "shortcut")
    at = where(lat, lon)
    return respond_json(start, {"ok": True, "at": at["label"] if at else None})


_S = {"type": "string"}
TOOLS = [
    {"name": "places_list", "risk": "read", "run": _t_list, "description": "The user's saved places (home, work and others) with their addresses.",
     "params": {"type": "object", "properties": {}}},
    {"name": "place_add", "risk": "write", "run": _t_add,
     "description": "Save one of the user's places when they tell you where it is. kind: home, work or other; label like \"Gym\" or \"Mom's\".",
     "params": {"type": "object", "properties": {"kind": _S, "label": _S, "address": _S}, "required": ["kind", "address"]}},
]
RELEVANT = r"\b(home|work|office|gym|address|where (do|is|am)|my place|commute|places?)\b"
ROUTES = {"/api/places": route, "/api/places/token": route}
PUBLIC_ROUTES = {"/api/places/ping": ping}
