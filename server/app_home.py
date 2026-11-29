"""The home (server/connectors.py): Home Assistant, with its address and a long-lived access token, and Philips Hue
through it (Hue's own remote API needs a developer app; Home Assistant's Hue integration covers it). Plex, with its
address and token, for what's on and what's next.

Tools: home_devices (read), home_control (write: lights, switches, fans, media, climate; undoable: the opposite
action), home_secure (send: locks, garage doors and alarms always wait for a tap), plex_watching (read)."""
import re

from . import connectors as C
from .tools import ToolError

EVERYDAY = ("light", "switch", "fan", "media_player", "climate", "scene", "script", "input_boolean", "vacuum")
SECURE = ("lock", "cover", "alarm_control_panel")
SHOWN = EVERYDAY + SECURE + ("sensor", "binary_sensor")


def _ha(c, path, method="GET", body=None):
    return C.http(method, c["url"] + path, headers=C.bearer(c), body=body, timeout=15)


def _ha_clean(c):
    c["url"] = C.base_url(c.get("url"))
    return c


def _ha_check(c):
    _ha(c, "/api/")
    return (_ha(c, "/api/config") or {}).get("location_name") or "Home Assistant"


def _name(s):
    return (s.get("attributes") or {}).get("friendly_name") or s["entity_id"]


def _desc(s):
    a, st = s.get("attributes") or {}, s.get("state")
    d = s["entity_id"].split(".")[0]
    extra = []
    if d == "light" and st == "on" and a.get("brightness") is not None:
        extra.append(f"{round(int(a['brightness']) / 2.55)}%")
    if d == "climate":
        extra.append(f"set {a.get('temperature')}°, now {a.get('current_temperature')}°")
    if d == "sensor" and a.get("unit_of_measurement"):
        st = f"{st} {a['unit_of_measurement']}"
    return f"{_name(s)} ({s['entity_id']}): {st}" + (f", {', '.join(str(x) for x in extra)}" if extra else "")


def _home_devices(args, ctx):
    c = C.need("homeassistant")
    want = str(args.get("kind") or "").strip().lower()
    q = str(args.get("query") or "").strip().lower()
    states = [s for s in _ha(c, "/api/states") or [] if s["entity_id"].split(".")[0] in SHOWN]
    if want:
        states = [s for s in states if s["entity_id"].startswith(want.rstrip("s") + ".")]
    if q:
        states = [s for s in states if q in _name(s).lower() or q in s["entity_id"]]
    if args.get("kind") is None and not q:  # the overview: no sensors, they're many
        states = [s for s in states if not s["entity_id"].startswith(("sensor.", "binary_sensor."))]
    if not states:
        return "No devices match."
    return f"{len(states)} device{'s' if len(states) != 1 else ''}:\n" + "\n".join("- " + _desc(s) for s in states[:80])


def _state(c, eid):
    if not re.fullmatch(r"[a-z_]+\.[a-z0-9_]+", str(eid or "")):
        raise ToolError("entity_id must be like light.kitchen (from home_devices)")
    return _ha(c, f"/api/states/{eid}")


def _call(c, eid, action, value=None):
    d = eid.split(".")[0]
    data = {"entity_id": eid}
    if action == "set":
        if d == "light":
            data["brightness_pct"] = max(1, min(100, int(value)))
            service = "turn_on"
        elif d == "climate":
            data["temperature"] = float(value)
            service = "set_temperature"
        elif d == "media_player":
            data["volume_level"] = max(0, min(100, int(value))) / 100
            service = "volume_set"
        else:
            raise ToolError("set works for lights (brightness %), climate (temperature) and media players (volume %)")
    else:
        service = {"on": "turn_on", "off": "turn_off", "toggle": "toggle", "lock": "lock", "unlock": "unlock",
                   "open": "open_cover", "close": "close_cover", "arm": "alarm_arm_away", "disarm": "alarm_disarm"}.get(action)
        if not service:
            raise ToolError("action must be on, off, toggle or set (or lock/unlock/open/close/arm/disarm for home_secure)")
        if d in ("scene", "script") and action == "on":
            service = "turn_on"
    _ha(c, f"/api/services/{d}/{service}", "POST", data)


def _home_control(args, ctx):
    c = C.need("homeassistant")
    eid, action = str(args.get("entity_id") or ""), str(args.get("action") or "").lower()
    if eid.split(".")[0] not in EVERYDAY:
        raise ToolError("that's a lock, door or alarm: use home_secure (the user approves those)")
    before = _state(c, eid)
    _call(c, eid, action, args.get("value"))
    name = _name(before)
    try:  # the way back: the state it was in
        from . import undo
        st, a = before.get("state"), before.get("attributes") or {}
        d = eid.split(".")[0]
        if d == "light" and st == "on" and a.get("brightness") is not None:
            back = {"entity_id": eid, "action": "set", "value": str(round(int(a["brightness"]) / 2.55))}
        elif d == "climate" and a.get("temperature") is not None and action == "set":
            back = {"entity_id": eid, "action": "set", "value": str(a["temperature"])}
        elif st in ("on", "off") and d not in ("scene", "script"):
            back = {"entity_id": eid, "action": st}
        else:
            back = None
        if back:
            undo.offer(ctx, f"{name}: {action}{' ' + str(args.get('value')) if args.get('value') else ''}.", f"{name}, the way it was",
                       [("home_control", back)], f"{name} is back the way it was.")
    except Exception:  # noqa: BLE001
        pass
    return f"Done: {name} {action}{' ' + str(args.get('value')) if args.get('value') else ''}."


def _secure_preview(args):
    c = C.need("homeassistant")
    s = _state(c, args.get("entity_id"))
    return f"**{str(args.get('action')).capitalize()} {_name(s)}**\nIt's {s.get('state')} now."


def _home_secure(args, ctx):
    c = C.need("homeassistant")
    eid = str(args.get("entity_id") or "")
    if eid.split(".")[0] not in SECURE:
        raise ToolError("home_secure is for locks, garage doors and alarms")
    _call(c, eid, str(args.get("action") or "").lower())
    return f"Done: {eid} {args.get('action')}."


def _ha_home(c, now):
    states = _ha(c, "/api/states") or []
    on = [s for s in states if s["entity_id"].startswith("light.") and s.get("state") == "on"]
    unlocked = [s for s in states if s["entity_id"].startswith("lock.") and s.get("state") == "unlocked"]
    out = []
    if unlocked:
        out.append({"title": f"{_name(unlocked[0])} is unlocked" + (f" (+{len(unlocked) - 1})" if len(unlocked) > 1 else ""), "sub": "Home"})
    out.append({"title": f"{len(on)} light{'s' if len(on) != 1 else ''} on", "sub": ", ".join(_name(s) for s in on[:3]) or "Home"})
    return out


C.register({"id": "homeassistant", "name": "Home Assistant", "cat": "Home", "kind": "key", "what": "Lights, locks and the thermostat",
            "fields": [{"key": "url", "label": "Home Assistant address", "placeholder": "https://xxxx.ui.nabu.casa"},
                       {"key": "token", "label": "Long-lived access token", "secret": True}],
            "clean": _ha_clean, "check": _ha_check, "home": _ha_home, "link": "https://www.home-assistant.io/docs/authentication/",
            "how": "Theta needs to reach Home Assistant from the internet: use your Nabu Casa address (Home Assistant Cloud) "
                   "or your own https address. In Home Assistant: your profile > Security > Long-lived access tokens > "
                   "Create token, then paste the address and the token here."})
C.register({"id": "philipshue", "name": "Philips Hue", "cat": "Home", "kind": "via", "via": "homeassistant",
            "what": "Turn lights on, off and dim them", "link": "https://www.home-assistant.io/integrations/hue/",
            "how": "Hue works through Home Assistant: add the Philips Hue integration there, then connect Home Assistant here."})

# ---------------------------------------------------------------- Plex


def _px(c, path):
    sep = "&" if "?" in path else "?"
    return C.http("GET", f"{c['url']}{path}{sep}X-Plex-Token={c['token']}", timeout=15)


def _px_clean(c):
    c["url"] = C.base_url(c.get("url"))
    return c


def _label(m):
    if m.get("type") == "episode":
        return f"{m.get('grandparentTitle')} S{m.get('parentIndex')}E{m.get('index')} \"{m.get('title')}\""
    return f"{m.get('title')}{' (' + str(m.get('year')) + ')' if m.get('year') else ''}"


def _plex_watching(args, ctx):
    c = C.need("plex")
    out = []
    now = (_px(c, "/status/sessions").get("MediaContainer") or {}).get("Metadata") or []
    if now:
        out.append("Playing now: " + "; ".join(f"{_label(m)} on {(m.get('Player') or {}).get('title', 'a player')}" for m in now))
    deck = (_px(c, "/library/onDeck").get("MediaContainer") or {}).get("Metadata") or []
    out.append("Up next: " + ("; ".join(_label(m) for m in deck[:8]) or "nothing"))
    new = (_px(c, "/library/recentlyAdded?X-Plex-Container-Size=8").get("MediaContainer") or {}).get("Metadata") or []
    out.append("Just added: " + ("; ".join(_label(m) for m in new[:8]) or "nothing"))
    return "\n".join(out)


def _px_home(c, now):
    deck = (_px(c, "/library/onDeck").get("MediaContainer") or {}).get("Metadata") or []
    return [{"title": _label(deck[0]), "sub": "Up next on Plex"}] if deck else []


C.register({"id": "plex", "name": "Plex", "cat": "Media", "kind": "key", "what": "What you're watching and what's next",
            "fields": [{"key": "url", "label": "Plex server address", "placeholder": "https://plex.example.com:32400"},
                       {"key": "token", "label": "Plex token", "secret": True}],
            "clean": _px_clean, "check": lambda c: (_px(c, "/").get("MediaContainer") or {}).get("friendlyName") or "Plex",
            "home": _px_home, "link": "https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/",
            "how": "Theta needs your Plex server's address from the internet (Settings > Remote Access on the server). Find your "
                   "token with Plex's guide (open an item > Get Info > View XML; it's X-Plex-Token in the address)."})

_S = {"type": "string"}
TOOLS = [
    {"name": "home_devices", "risk": "read", "run": _home_devices,
     "description": "The user's smart-home devices and their state (lights, switches, locks, thermostat, covers, media; sensors when asked). "
                    "kind filters (light, lock, climate, sensor...); query matches a name.",
     "params": {"type": "object", "properties": {"kind": _S, "query": _S}}},
    {"name": "home_control", "risk": "write", "run": _home_control,
     "description": "Turn a light, switch, fan, media player, scene or script on/off/toggle, or set a light's brightness %, the thermostat "
                    "(°) or a speaker's volume %. Example: {\"entity_id\": \"light.kitchen\", \"action\": \"set\", \"value\": \"40\"}.",
     "params": {"type": "object", "properties": {"entity_id": _S, "action": _S, "value": _S}, "required": ["entity_id", "action"]}},
    {"name": "home_secure", "risk": "send", "run": _home_secure, "preview": _secure_preview,
     "description": "Lock or unlock a door, open or close a garage door or cover, arm or disarm an alarm. Always waits for the user's tap.",
     "params": {"type": "object", "properties": {"entity_id": _S, "action": _S}, "required": ["entity_id", "action"]}},
    {"name": "plex_watching", "risk": "read", "untrusted": True, "run": _plex_watching, "description": "What's playing on Plex, what's up next, what was just added.",
     "params": {"type": "object", "properties": {}}},
]
RELEVANT = (r"\b(lights?|lamps?|switch|thermostat|heat|ac|temperature|lock(ed)?|unlock|door|garage|alarm|fan|scene|"
            r"home assistant|hue|plex|watching|movie|show|episode)\b")
