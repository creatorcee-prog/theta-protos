"""Health, meetings, files and the sites with no API (server/connectors.py).
- Strava and Fitbit: the user's sign-in (STRAVA_/FITBIT_CLIENT_ID and _SECRET). Runs, rides and weekly totals;
  sleep, steps and resting heart rate.
- Zoom: the user's sign-in (ZOOM_CLIENT_ID/SECRET). Upcoming meetings.
- Dropbox: the user's sign-in (DROPBOX_CLIENT_ID/SECRET). Search and read files.
- Browser apps, with no API for people: Uber, DoorDash, Instacart, Airbnb, Venmo, PayPal, Garmin Connect, Evernote.
  The user signs in once in Theta's own browser; Theta uses the site with its browse_* tools, and ordering, booking,
  paying or sending waits for their tap as always.

Tools: strava_activities, fitbit_today, zoom_meetings, dropbox_search, dropbox_read."""
import datetime
import json
import time

from . import connectors as C
from .tools import ToolError

# ---------------------------------------------------------------- Strava

ST = "https://www.strava.com/api/v3"


def _strava_activities(args, ctx):
    c = C.need("strava")
    days = min(90, int(args.get("days") or 14))
    acts = C.http("GET", f"{ST}/athlete/activities?per_page=50&after={int(time.time() - days * 86400)}", headers=C.bearer(c)) or []
    if not acts:
        return f"No activities in the last {days} days."
    lines, total = [], {}
    for a in acts:
        mi = a.get("distance", 0) / 1609.34
        total[a.get("sport_type") or a.get("type")] = total.get(a.get("sport_type") or a.get("type"), 0) + mi
        lines.append(f"- {a.get('start_date_local', '')[:10]} {a.get('sport_type') or a.get('type')}: {a.get('name')} — {mi:.1f} mi in "
                     f"{a.get('moving_time', 0) // 60} min" + (f", {a['total_elevation_gain'] * 3.281:.0f} ft up" if a.get("total_elevation_gain") else ""))
    return f"Last {days} days: " + ", ".join(f"{k} {v:.1f} mi" for k, v in total.items()) + "\n" + "\n".join(lines[:30])


def _st_home(c, now):
    acts = C.http("GET", f"{ST}/athlete/activities?per_page=20&after={int(now - 7 * 86400)}", headers=C.bearer(c)) or []
    if not acts:
        return []
    mi = sum(a.get("distance", 0) for a in acts) / 1609.34
    return [{"title": f"{mi:.1f} mi this week", "sub": f"{len(acts)} activit{'ies' if len(acts) != 1 else 'y'} on Strava", "url": "https://www.strava.com/dashboard"}]


C.register({"id": "strava", "name": "Strava", "cat": "Health", "kind": "oauth", "what": "Your runs, rides and weekly totals",
            "auth_url": "https://www.strava.com/oauth/authorize", "token_url": "https://www.strava.com/oauth/token", "scope_sep": ",",
            "scopes": ["read", "activity:read_all"], "extra": {"approval_prompt": "auto"},
            "account": lambda c: "", "home": _st_home, "link": "https://www.strava.com/settings/api"})

# ---------------------------------------------------------------- Fitbit

FB = "https://api.fitbit.com"


def _fitbit_today(args, ctx):
    c = C.need("fitbit")
    day = str(args.get("date") or datetime.date.today().isoformat())
    h = C.bearer(c)
    out = []
    try:
        s = C.http("GET", f"{FB}/1/user/-/activities/date/{day}.json", headers=h).get("summary") or {}
        out.append(f"Steps {s.get('steps')}, resting heart rate {s.get('restingHeartRate', 'unknown')}")
    except ToolError as e:
        out.append(f"activity: {e}")
    try:
        sl = C.http("GET", f"{FB}/1.2/user/-/sleep/date/{day}.json", headers=h).get("summary") or {}
        if sl.get("totalMinutesAsleep"):
            out.append(f"slept {sl['totalMinutesAsleep'] // 60} h {sl['totalMinutesAsleep'] % 60} min")
    except ToolError:
        pass
    return f"Fitbit, {day}: " + "; ".join(out)


C.register({"id": "fitbit", "name": "Fitbit", "cat": "Health", "kind": "oauth", "what": "Sleep, steps and heart rate",
            "auth_url": "https://www.fitbit.com/oauth2/authorize", "token_url": f"{FB}/oauth2/token", "basic": True,
            "scopes": ["activity", "sleep", "heartrate", "profile"], "account": lambda c: "",
            "link": "https://dev.fitbit.com/apps/new"})

# ---------------------------------------------------------------- Zoom


def _zoom_meetings(args, ctx):
    c = C.need("zoom")
    ms = C.http("GET", "https://api.zoom.us/v2/users/me/meetings?type=upcoming&page_size=20", headers=C.bearer(c)).get("meetings") or []
    return "\n".join(f"- {m.get('start_time', '')[:16].replace('T', ' ')} UTC {m.get('topic')} ({m.get('duration')} min) {m.get('join_url')}" for m in ms) or "No upcoming Zoom meetings."


C.register({"id": "zoom", "name": "Zoom", "cat": "Productivity", "kind": "oauth", "what": "See your upcoming meetings",
            "auth_url": "https://zoom.us/oauth/authorize", "token_url": "https://zoom.us/oauth/token", "basic": True, "scopes": [],
            "account": lambda c: "", "link": "https://marketplace.zoom.us/develop/create"})

# ---------------------------------------------------------------- Dropbox

DB = "https://api.dropboxapi.com/2"


def _dropbox_search(args, ctx):
    c = C.need("dropbox")
    j = C.http("POST", f"{DB}/files/search_v2", headers=C.bearer(c), body={"query": str(args.get("query") or "")[:200], "options": {"max_results": 15}})
    ms = [m["metadata"]["metadata"] for m in j.get("matches") or [] if m.get("metadata")]
    return "\n".join(f"- {m.get('path_display')} ({m.get('.tag')}{', ' + m['server_modified'][:10] if m.get('server_modified') else ''})" for m in ms) or "Nothing matches."


def _dropbox_read(args, ctx):
    c = C.need("dropbox")
    path = str(args.get("path") or "")
    if not path.startswith("/"):
        raise ToolError("path must start with / (from dropbox_search)")
    raw = C.http("POST", "https://content.dropboxapi.com/2/files/download", raw=True,
                 headers={**C.bearer(c), "Dropbox-API-Arg": json.dumps({"path": path})})
    if b"\x00" in raw[:2000]:
        return f"{path} isn't a text file ({len(raw)} bytes)."
    return raw.decode("utf-8", "replace")[:12000]


C.register({"id": "dropbox", "name": "Dropbox", "cat": "Productivity", "kind": "oauth", "what": "Find and read your files",
            "auth_url": "https://www.dropbox.com/oauth2/authorize", "token_url": "https://api.dropboxapi.com/oauth2/token",
            "extra": {"token_access_type": "offline"}, "scopes": [],
            "account": lambda c: ((C.http("POST", f"{DB}/users/get_current_account", headers=C.bearer(c)) or {}).get("name") or {}).get("display_name", ""),
            "link": "https://www.dropbox.com/developers/apps"})

# ---------------------------------------------------------------- sites with no API: Theta's own browser

for _id, _name, _cat, _what, _site, _domains in (
        ("uber", "Uber", "Travel & food", "Price and book rides with your OK", "https://m.uber.com", ("uber.com",)),
        ("doordash", "DoorDash", "Travel & food", "Reorder favorites with your OK", "https://www.doordash.com/consumer/login/", ("doordash.com",)),
        ("instacart", "Instacart", "Travel & food", "Build and order your grocery list with your OK", "https://www.instacart.com/login", ("instacart.com",)),
        ("airbnb", "Airbnb", "Travel & food", "Search stays and track trips", "https://www.airbnb.com/login", ("airbnb.com",)),
        ("venmo", "Venmo", "Money", "Request and pay friends with your OK", "https://account.venmo.com/sign-in", ("venmo.com",)),
        ("paypal", "PayPal", "Money", "See payments and send money with your OK", "https://www.paypal.com/signin", ("paypal.com",)),
        ("garmin", "Garmin", "Health", "Workouts, sleep and training load", "https://connect.garmin.com/signin/", ("garmin.com",)),
        ("evernote", "Evernote", "Productivity", "Search and add notes", "https://www.evernote.com/Login.action", ("evernote.com",))):
    C.register({"id": _id, "name": _name, "cat": _cat, "kind": "browser", "what": _what, "site": _site, "domains": _domains,
                "how": f"{_name} has no API for people, so Theta uses its website in Theta's own browser. Sign in there once "
                       "(Theta's screen opens on the sign-in page); paying, ordering, booking or sending still waits for your OK."})

_S = {"type": "string"}
TOOLS = [
    {"name": "strava_activities", "risk": "read", "untrusted": True, "run": _strava_activities, "description": "The user's Strava activities and totals for the last N days (default 14).",
     "params": {"type": "object", "properties": {"days": {"type": "integer"}}}},
    {"name": "fitbit_today", "risk": "read", "run": _fitbit_today, "description": "Fitbit steps, resting heart rate and sleep for a day (default today, YYYY-MM-DD).",
     "params": {"type": "object", "properties": {"date": _S}}},
    {"name": "zoom_meetings", "risk": "read", "untrusted": True, "run": _zoom_meetings, "description": "The user's upcoming Zoom meetings.",
     "params": {"type": "object", "properties": {}}},
    {"name": "dropbox_search", "risk": "read", "untrusted": True, "run": _dropbox_search, "description": "Search the user's Dropbox.",
     "params": {"type": "object", "properties": {"query": _S}, "required": ["query"]}},
    {"name": "dropbox_read", "risk": "read", "untrusted": True, "run": _dropbox_read, "description": "Read a text file from Dropbox by its path.",
     "params": {"type": "object", "properties": {"path": _S}, "required": ["path"]}},
]
RELEVANT = r"\b(strava|run|ride|workout|miles|fitbit|sleep|steps|heart rate|zoom|meeting|dropbox|uber|ride|doordash|instacart|airbnb|venmo|paypal|garmin|evernote)\b"
