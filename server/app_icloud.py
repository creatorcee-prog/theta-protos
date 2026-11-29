"""iCloud Calendar (server/connectors.py): Apple has no app API for it, but iCloud speaks CalDAV, the standard
calendar protocol, with an app-specific password (appleid.apple.com > Sign-In and Security > App-Specific
Passwords). Theta finds the user's calendars once (when connecting) and then reads and adds events. Reminders moved
off CalDAV in iOS 13, so they aren't reachable this way.

Tools: icloud_events (read), icloud_event_add (write; undoable: icloud_event_delete removes exactly that event)."""
import base64
import datetime
import re
import secrets
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from . import connectors as C
from .tools import ToolError

ROOT = "https://caldav.icloud.com"
NS = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:caldav", "cs": "http://calendarserver.org/ns/"}


def _dav(c, method, url, body="", depth="0"):
    auth = base64.b64encode(f"{c['apple_id']}:{c['password']}".encode()).decode()
    hdrs = {"Authorization": "Basic " + auth, "User-Agent": "Theta/1.0", "Depth": depth}
    if body:
        hdrs["Content-Type"] = "text/calendar; charset=utf-8" if method == "PUT" else "application/xml; charset=utf-8"
    req = urllib.request.Request(url if url.startswith("http") else ROOT + url, data=body.encode() if body else None, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.read(4_000_000).decode("utf-8", "replace"), r.geturl()
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise ToolError("iCloud refused the sign-in: use an app-specific password, not your Apple ID password") from None
        raise ToolError(f"iCloud answered {e.code}") from None
    except (urllib.error.URLError, OSError) as e:
        raise ToolError(f"couldn't reach iCloud ({getattr(e, 'reason', e)})") from None


def _prop(c, url, prop):
    body = f'<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>{prop}</d:prop></d:propfind>'
    text, final = _dav(c, "PROPFIND", url, body)
    return ET.fromstring(text), final


def _discover(c):
    x, final = _prop(c, "/", "<d:current-user-principal/>")
    principal = x.find(".//d:current-user-principal/d:href", NS).text
    x, final = _prop(c, principal, "<c:calendar-home-set/>")
    home = x.find(".//c:calendar-home-set/d:href", NS).text
    base = "{0.scheme}://{0.netloc}".format(urllib.parse.urlsplit(home if home.startswith("http") else final))
    body = ('<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:displayname/>'
            '<d:resourcetype/><c:supported-calendar-component-set/></d:prop></d:propfind>')
    text, _ = _dav(c, "PROPFIND", home if home.startswith("http") else base + home, body, depth="1")
    cals = []
    for r in ET.fromstring(text).findall("d:response", NS):
        if r.find(".//d:resourcetype/c:calendar", NS) is None:
            continue
        comps = [e.get("name") for e in r.findall(".//c:supported-calendar-component-set/c:comp", NS)]
        if comps and "VEVENT" not in comps:
            continue
        href = r.find("d:href", NS).text
        cals.append({"href": href if href.startswith("http") else base + href, "name": (r.find(".//d:displayname", NS).text or "Calendar")})
    if not cals:
        raise ToolError("no calendars found in that iCloud account")
    return cals


def _check(c):
    c["calendars"] = _discover(c)
    return c["apple_id"]


def _ics_time(v):
    v = v.split(":")[-1].strip()
    try:
        if len(v) == 8:
            return datetime.datetime.strptime(v, "%Y%m%d").strftime("%a %b %-d (all day)")
        dt = datetime.datetime.strptime(v.rstrip("Z"), "%Y%m%dT%H%M%S")
        if v.endswith("Z"):
            from . import tools
            dt = dt.replace(tzinfo=datetime.timezone.utc).astimezone(tools._tz())
        return dt.strftime("%a %b %-d, %-I:%M %p")
    except ValueError:
        return v


def _events(c, start, end):
    s, e = start.strftime("%Y%m%dT%H%M%SZ"), end.strftime("%Y%m%dT%H%M%SZ")
    body = ('<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop>'
            f'<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="{s}" end="{e}"/>'
            '</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>')
    out = []
    for cal in c.get("calendars") or []:
        text, _ = _dav(c, "REPORT", cal["href"], body, depth="1")
        for data in ET.fromstring(text).findall(".//c:calendar-data", NS):
            ics = (data.text or "").replace("\r\n ", "")
            for ev in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", ics, re.S):
                f = {}
                for ln in ev.strip().splitlines():
                    k, _, v = ln.partition(":")
                    f.setdefault(k.split(";")[0], v)
                start_raw = f.get("DTSTART", "")
                out.append((start_raw.split(":")[-1], f"- {_ics_time(start_raw)}: {f.get('SUMMARY', '(no title)')}"
                                                      f"{' at ' + f['LOCATION'] if f.get('LOCATION') else ''} [{cal['name']}]"))
    out.sort()
    return [x[1] for x in out]


def _icloud_events(args, ctx):
    c = C.need("icloud")
    days = max(1, min(31, int(args.get("days") or 7)))
    now = datetime.datetime.now(datetime.timezone.utc)
    evs = _events(c, now - datetime.timedelta(hours=2), now + datetime.timedelta(days=days))
    return (f"iCloud Calendar, next {days} days:\n" + "\n".join(evs[:60])) if evs else f"Nothing on the iCloud calendar in the next {days} days."


def _icloud_event_add(args, ctx):
    c = C.need("icloud")
    from . import google
    title = str(args.get("title") or "").strip()[:200]
    if not title:
        raise ToolError("title is empty")
    start = google._when(args.get("start"), "start")
    if not isinstance(start, datetime.datetime):
        raise ToolError("start must be a time, like 2026-12-03T15:00")
    end = google._when(args["end"], "end") if args.get("end") else start + datetime.timedelta(hours=1)
    cals = c.get("calendars") or []
    want = str(args.get("calendar") or "").lower()
    cal = next((x for x in cals if want and want in x["name"].lower()), cals[0])
    uid = secrets.token_hex(12) + "@theta"
    z = lambda d: d.astimezone(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")  # noqa: E731
    esc = lambda s: s.replace("\\", "\\\\").replace(",", "\\,").replace(";", "\\;").replace("\n", "\\n")  # noqa: E731
    ics = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Theta//EN\r\nBEGIN:VEVENT\r\n"
           f"UID:{uid}\r\nDTSTAMP:{z(datetime.datetime.now(datetime.timezone.utc))}\r\nDTSTART:{z(start)}\r\nDTEND:{z(end)}\r\n"
           f"SUMMARY:{esc(title)}\r\n" + (f"LOCATION:{esc(str(args['location'])[:200])}\r\n" if args.get("location") else "") +
           "END:VEVENT\r\nEND:VCALENDAR\r\n")
    href = cal["href"].rstrip("/") + f"/{uid}.ics"
    _dav(c, "PUT", href, ics)
    try:
        from . import undo
        undo.offer(ctx, f"Added {title} to iCloud.", f"{title}, off your iCloud calendar", [("icloud_event_delete", {"href": href})], f"{title} is off your calendar.")
    except Exception:  # noqa: BLE001
        pass
    return f"Added to iCloud ({cal['name']}): {title}, {start.strftime('%a %b %-d, %-I:%M %p')}."


def _icloud_event_delete(args, ctx):
    c = C.need("icloud")
    href = str(args.get("href") or "")
    if not re.fullmatch(r"https://[\w.-]+\.icloud\.com(:\d+)?/[\w/.@-]+\.ics", href):
        raise ToolError("that isn't an iCloud event Theta made")
    _dav(c, "DELETE", href)
    return "Removed it from iCloud."


C.register({"id": "icloud", "name": "iCloud", "cat": "iPhone", "kind": "key", "what": "Your Apple Calendar",
            "fields": [{"key": "apple_id", "label": "Apple ID email"}, {"key": "password", "label": "App-specific password", "secret": True,
                                                                         "placeholder": "xxxx-xxxx-xxxx-xxxx"}],
            "check": _check, "link": "https://account.apple.com/account/manage",
            "how": "Make an app-specific password at account.apple.com > Sign-In and Security > App-Specific Passwords (your Apple "
                   "ID password won't work and isn't needed). Paste your Apple ID email and that password here. Theta reads and "
                   "adds Calendar events; iOS keeps Reminders where no app can reach them."})

_S = {"type": "string"}
TOOLS = [
    {"name": "icloud_events", "risk": "read", "untrusted": True, "run": _icloud_events, "description": "Events on the user's iCloud (Apple) calendars for the next N days (default 7).",
     "params": {"type": "object", "properties": {"days": {"type": "integer"}}}},
    {"name": "icloud_event_add", "risk": "write", "run": _icloud_event_add,
     "description": "Add an event to the user's iCloud calendar (no guests). start like 2026-12-03T15:00; optional end, location, calendar name.",
     "params": {"type": "object", "properties": {"title": _S, "start": _S, "end": _S, "location": _S, "calendar": _S}, "required": ["title", "start"]}},
    {"name": "icloud_event_delete", "risk": "write", "run": _icloud_event_delete, "description": "Remove an iCloud event Theta added (the undo for icloud_event_add).",
     "params": {"type": "object", "properties": {"href": _S}, "required": ["href"]}},
]
RELEVANT = r"\b(icloud|apple calendar|calendar|schedule|events?)\b"
