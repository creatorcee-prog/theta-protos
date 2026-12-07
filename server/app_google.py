"""More of Google, and maps: Google Sheets and YouTube ride the user's Google sign-in (one reconnect adds them);
maps use OpenStreetMap (Nominatim for places, OSRM for routes and drive times): free, no key, nothing to set up.

Tools: sheets_read, sheets_append (write), maps_place, maps_route. Sheet contents are outside text.
OpenStreetMap's usage policy: a real User-Agent and at most about one search a second, which a person's assistant
stays well under."""
import re
import urllib.parse

from . import connectors as C
from .tools import ToolError

SH = "https://sheets.googleapis.com/v4/spreadsheets"


def _g(service):
    from . import google
    google._need(service)
    return google


def _sid(v):
    m = re.search(r"/spreadsheets/d/([A-Za-z0-9_-]{20,})", str(v or "")) or re.fullmatch(r"([A-Za-z0-9_-]{20,})", str(v or "").strip())
    if not m:
        raise ToolError("give the sheet's link (or its id from drive_search)")
    return m.group(1)


def _sheets_read(args, ctx):
    g = _g("sheets")
    sid = _sid(args.get("sheet"))
    meta = g.api("GET", f"{SH}/{sid}", params={"fields": "properties.title,sheets.properties.title"})
    tabs = [s["properties"]["title"] for s in meta.get("sheets") or []]
    rng = str(args.get("range") or (tabs[0] if tabs else "A1:Z200"))
    vals = g.api("GET", f"{SH}/{sid}/values/{urllib.parse.quote(rng)}").get("values") or []
    rows = "\n".join(" | ".join(str(x) for x in r) for r in vals[:200])
    return f"{meta['properties']['title']} (tabs: {', '.join(tabs)}), {rng}:\n{rows or '(empty)'}"


def _sheets_append(args, ctx):
    g = _g("sheets")
    sid = _sid(args.get("sheet"))
    rows = args.get("rows") or []
    if not isinstance(rows, list) or not rows or not all(isinstance(r, list) for r in rows):
        raise ToolError("rows must be a list of rows, each a list of cells: [[\"2026-11-29\", \"Groceries\", 42.1]]")
    rng = str(args.get("range") or "A1")
    r = g.api("POST", f"{SH}/{sid}/values/{urllib.parse.quote(rng)}:append", {"values": rows[:200]},
              params={"valueInputOption": "USER_ENTERED", "insertDataOption": "INSERT_ROWS"})
    return f"Added {len(rows)} row{'s' if len(rows) != 1 else ''} ({(r.get('updates') or {}).get('updatedRange', rng)})."


# ---------------------------------------------------------------- maps (OpenStreetMap)

UA = {"User-Agent": "Theta/1.0 (personal assistant; contact via app owner)"}


def _here():
    try:
        from . import db
        loc = db.get_setting("loc")
        if isinstance(loc, dict) and loc.get("lat") is not None:
            return float(loc["lat"]), float(loc["lon"])
    except Exception:  # noqa: BLE001
        pass
    return None


def _geocode(q, near=None):
    params = {"q": q, "format": "jsonv2", "limit": 5, "addressdetails": 0}
    if near:
        lat, lon = near
        params["viewbox"] = f"{lon - .4},{lat + .3},{lon + .4},{lat - .3}"
    return C.http("GET", "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(params), headers=UA) or []


def _maps_place(args, ctx):
    q = str(args.get("query") or "").strip()
    if not q:
        raise ToolError("query is empty")
    rs = _geocode(q, _here())
    if not rs:
        return f"No place found for {q!r}."
    return "\n".join(f"- {r.get('display_name')} ({r.get('type')}) https://www.openstreetmap.org/{r.get('osm_type')}/{r.get('osm_id')}" for r in rs[:5])


def _point(v):
    v = str(v or "").strip()
    if v.lower() in ("here", "home", "my location", "") and _here():
        return _here(), "your location"
    m = re.fullmatch(r"(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)", v)
    if m:
        return (float(m.group(1)), float(m.group(2))), v
    rs = _geocode(v, _here())
    if not rs:
        raise ToolError(f"couldn't find {v!r}")
    return (float(rs[0]["lat"]), float(rs[0]["lon"])), rs[0].get("display_name", v).split(",")[0]


def _maps_route(args, ctx):
    (a, an), (b, bn) = _point(args.get("origin")), _point(args.get("destination"))
    mode = {"walk": "foot", "walking": "foot", "foot": "foot", "bike": "bike", "cycling": "bike"}.get(str(args.get("mode") or "").lower(), "driving")
    host = {"driving": "router.project-osrm.org/route/v1/driving", "foot": "routing.openstreetmap.de/routed-foot/route/v1/foot",
            "bike": "routing.openstreetmap.de/routed-bike/route/v1/bike"}[mode]
    j = C.http("GET", f"https://{host}/{a[1]},{a[0]};{b[1]},{b[0]}?overview=false&steps=false", headers=UA)
    rt = (j.get("routes") or [None])[0]
    if not rt:
        return "No route found."
    mins, km = rt["duration"] / 60, rt["distance"] / 1000
    link = f"https://www.google.com/maps/dir/?api=1&origin={a[0]},{a[1]}&destination={b[0]},{b[1]}&travelmode={'walking' if mode == 'foot' else 'bicycling' if mode == 'bike' else 'driving'}"
    return (f"{an} to {bn}: about {int(mins // 60)} h {int(mins % 60)} min" if mins >= 60 else f"{an} to {bn}: about {round(mins)} min") + \
        f" {'walking' if mode == 'foot' else 'by bike' if mode == 'bike' else 'driving'}, {km * 0.621:.1f} mi, without live traffic. Directions: {link}"


def connections():
    from . import google
    note = None if google.connected() else "Connect Google first (Apps > Gmail, Calendar or Drive)."
    out = []
    for cid, svc, name, cat, what in (("googlesheets", "sheets", "Google Sheets", "Google", "Read and update your spreadsheets"),
                                      ("youtube", "youtube", "YouTube", "Media", "Your subscriptions' new videos, and search")):
        c = {"id": cid, "name": name, "cat": cat, "what": what, "connected": google.connected(svc), "connect_url": "/api/google/start"}
        if not c["connected"]:
            c["note"] = note or "One more Google permission: tap Connect and allow everything (whoever runs Theta enables the API in Google Cloud)."
        out.append(c)
    out.append({"id": "googlemaps", "name": "Maps", "cat": "Travel & food", "connected": True,
                "what": "Places, directions and drive times (OpenStreetMap; no live traffic)"})
    return out


_S = {"type": "string"}
TOOLS = [
    {"name": "sheets_read", "risk": "read", "untrusted": True, "run": _sheets_read,
     "description": "Read a Google Sheet (its link; optional range like 'Budget!A1:F50', default the first tab).",
     "params": {"type": "object", "properties": {"sheet": _S, "range": _S}, "required": ["sheet"]}},
    {"name": "sheets_append", "risk": "write", "run": _sheets_append,
     "description": "Add rows to the end of a Google Sheet (range picks the tab, e.g. 'Budget!A1').",
     "params": {"type": "object", "properties": {"sheet": _S, "range": _S, "rows": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}}}, "required": ["sheet", "rows"]}},
    {"name": "maps_place", "risk": "read", "run": _maps_place, "description": "Find a place or address (near the user when their location is known).",
     "params": {"type": "object", "properties": {"query": _S}, "required": ["query"]}},
    {"name": "maps_route", "risk": "read", "run": _maps_route,
     "description": "Drive (or walk/bike) time and distance between two places, with a directions link. origin 'here' is the user's location. No live traffic.",
     "params": {"type": "object", "properties": {"origin": _S, "destination": _S, "mode": _S}, "required": ["destination"]}},
]
RELEVANT = r"\b(sheets?|spreadsheet|directions?|how (far|long)|drive time|route|map|address|where is|near me|commute)\b"
