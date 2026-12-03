"""Apple Health, sent by the iPhone (owner, Dec 3). Apple has no web API for Health, so the phone posts what it read: an
iPhone Shortcut (Find Health Samples, then Get Contents of URL) or the Health Auto Export app's REST export. iOS keeps
Health locked while the phone is locked, so the Shortcut runs when the alarm stops and whenever it's tapped.

    POST /api/vitals/ingest   header x-theta-health: <token>   (public: the health-only token is its only key)
        the Shortcut's body: {date?, sleep_h|sleep_min, deep_min, bed "23:40", wake "06:28", steps, rhr, hrv, active_kcal,
                              weight_lb|weight_kg, workouts: [{type, start "06:30", min, kcal}]}
        or Health Auto Export's: {data: {metrics: [{name, units, data: [{date, qty, ...}]}], workouts: [...]}}
    GET  /api/vitals?days=7   {days: [newest last], goals, token_set, last_at, readiness}
    POST /api/vitals {goals: {sleep_h, steps, workouts}}
    POST /api/vitals/token    a new health-only token (shown once; making one retires the old)

Days are kept in setting "vitals_days" {"YYYY-MM-DD": {...}}, at most KEEP days. Sleep belongs to the day you woke up.
A later post for the same day replaces the fields it sends (steps grow through the day). A value outside a sane range is
dropped, never guessed. Readiness is Theta's own estimate from sleep, HRV and resting heart rate, and says so.
"""
import hashlib
import hmac
import re
import secrets
import threading
import time
from datetime import date, datetime, timedelta

from . import db

KEEP = 120
GOALS = {"sleep_h": 8.0, "steps": 10000, "workouts": 4}
RANGES = {"sleep_min": (30, 960), "deep_min": (0, 480), "steps": (0, 150000), "rhr": (25, 140), "hrv": (3, 300),
          "active_kcal": (0, 8000), "weight_lb": (60, 700)}
_lock = threading.Lock()


def _today(now=None):
    from .persona import local_now
    return local_now(now).date()


def days():
    v = db.get_setting("vitals_days")
    return v if isinstance(v, dict) else {}


def goals():
    g = dict(GOALS)
    g.update({k: v for k, v in (db.get_setting("vitals_goals") or {}).items() if k in GOALS and isinstance(v, (int, float)) and v > 0})
    return g


# ---------------------------------------------------------------- reading what the phone sent

def _num(v):
    try:
        n = float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None
    return n if n == n else None


def _hhmm(v):
    m = re.search(r"(\d{1,2}):(\d{2})\s*([AaPp][Mm])?", str(v or ""))
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if m.group(3):
        h = h % 12 + (12 if m.group(3).lower() == "pm" else 0)
    return f"{h:02d}:{mi:02d}" if h < 24 and mi < 60 else None


def _day(v, now=None):
    m = re.match(r"\s*(\d{4})-(\d{2})-(\d{2})", str(v or ""))
    if m:
        try:
            return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            pass
    return _today(now)


def clean(rec):
    """Keeps only known fields with sane values."""
    out = {}
    for k, (lo, hi) in RANGES.items():
        n = _num(rec.get(k))
        if n is not None and lo <= n <= hi:
            out[k] = round(n, 1) if k in ("weight_lb", "hrv") else int(round(n))
    for k in ("bed", "wake"):
        t = _hhmm(rec.get(k))
        if t:
            out[k] = t
    ws = []
    for w in rec.get("workouts") or []:
        if not isinstance(w, dict):
            continue
        mins = _num(w.get("min"))
        ws.append({"type": str(w.get("type") or "Workout")[:40], "start": _hhmm(w.get("start")),
                   "min": int(mins) if mins and 0 < mins < 1000 else None, "kcal": int(_num(w.get("kcal")) or 0) or None})
    if ws:
        out["workouts"] = ws[:10]
    return out


def from_shortcut(b):
    rec = dict(b)
    if rec.get("sleep_min") is None and _num(rec.get("sleep_h")) is not None:
        rec["sleep_min"] = _num(rec["sleep_h"]) * 60
    if rec.get("weight_lb") is None and _num(rec.get("weight_kg")) is not None:
        rec["weight_lb"] = _num(rec["weight_kg"]) * 2.20462
    return rec


HAE = {"step_count": ("steps", "sum"), "resting_heart_rate": ("rhr", "avg"), "heart_rate_variability": ("hrv", "avg"),
       "active_energy": ("active_kcal", "sum"), "weight_body_mass": ("weight_lb", "last")}


def from_auto_export(b, now=None):
    """Health Auto Export's JSON as {day: record}."""
    by = {}
    data = b.get("data") or {}
    for m in data.get("metrics") or []:
        name, units = str(m.get("name") or ""), str(m.get("units") or "").lower()
        rows = [r for r in m.get("data") or [] if isinstance(r, dict)]
        if name == "sleep_analysis":
            for r in rows:
                d = _day(r.get("date") or r.get("sleepEnd"), now).isoformat()
                tot = _num(r.get("totalSleep") or r.get("asleep"))
                rec = by.setdefault(d, {})
                if tot is not None:
                    rec["sleep_min"] = tot * 60
                if _num(r.get("deep")) is not None:
                    rec["deep_min"] = _num(r["deep"]) * 60
                rec["bed"], rec["wake"] = r.get("sleepStart") or r.get("inBedStart"), r.get("sleepEnd") or r.get("inBedEnd")
            continue
        if name not in HAE:
            continue
        key, how = HAE[name]
        acc = {}
        for r in rows:
            q = _num(r.get("qty"))
            if q is None:
                continue
            if key == "active_kcal" and units == "kj":
                q /= 4.184
            if key == "weight_lb" and units == "kg":
                q *= 2.20462
            acc.setdefault(_day(r.get("date"), now).isoformat(), []).append(q)
        for d, qs in acc.items():
            by.setdefault(d, {})[key] = sum(qs) if how == "sum" else qs[-1] if how == "last" else sum(qs) / len(qs)
    for w in data.get("workouts") or []:
        if not isinstance(w, dict):
            continue
        d = _day(w.get("start"), now).isoformat()
        dur = _num(w.get("duration"))
        kcal = w.get("activeEnergyBurned") or w.get("activeEnergy") or {}
        by.setdefault(d, {}).setdefault("workouts", []).append({
            "type": w.get("name"), "start": w.get("start"), "min": dur / 60 if dur and dur > 300 else dur,
            "kcal": _num(kcal.get("qty")) if isinstance(kcal, dict) else _num(kcal)})
    return by


def ingest(b, now=None):
    """Saves a post from the phone. Returns the days it changed."""
    now = time.time() if now is None else now
    incoming = from_auto_export(b, now) if isinstance(b.get("data"), dict) else {_day(b.get("date"), now).isoformat(): from_shortcut(b)}
    changed = []
    with _lock:
        all_days = days()
        for d, raw in incoming.items():
            rec = clean(raw)
            if not rec:
                continue
            cur = all_days.get(d, {})
            cur.update(rec)
            cur["at"] = int(now)
            all_days[d] = cur
            changed.append(d)
        if changed:
            keep = sorted(all_days)[-KEEP:]
            db.set_setting("vitals_days", {d: all_days[d] for d in keep})
            db.set_setting("vitals_last", int(now))
    return changed


# ---------------------------------------------------------------- what it means

def window(n=7, now=None):
    """The last n days, oldest first, each {day, ...record} (an empty record for a day with nothing)."""
    t, all_days = _today(now), days()
    return [dict(all_days.get((t - timedelta(days=i)).isoformat(), {}), day=(t - timedelta(days=i)).isoformat()) for i in range(n - 1, -1, -1)]


def _avg(vals):
    vals = [v for v in vals if v is not None]
    return sum(vals) / len(vals) if vals else None


def readiness(now=None):
    """{score 0-100, parts} from last night's sleep against the goal and HRV and resting HR against the 7 days before;
    None without last night's sleep."""
    w = window(8, now)
    today, before = w[-1], w[:-1]
    if not today.get("sleep_min"):
        return None
    parts = {"sleep": min(today["sleep_min"] / 60 / goals()["sleep_h"], 1.0)}
    hrv0, rhr0 = _avg([d.get("hrv") for d in before]), _avg([d.get("rhr") for d in before])
    if today.get("hrv") and hrv0 and sum(1 for d in before if d.get("hrv")) >= 3:
        parts["hrv"] = max(0.0, min((today["hrv"] / hrv0 - 0.7) / 0.45, 1.0))
    if today.get("rhr") and rhr0 and sum(1 for d in before if d.get("rhr")) >= 3:
        parts["rhr"] = max(0.0, min((rhr0 / today["rhr"] - 0.85) / 0.25, 1.0))
    weight = {"sleep": 0.5, "hrv": 0.25, "rhr": 0.25}
    total = sum(weight[k] for k in parts)
    return {"score": round(100 * sum(parts[k] * weight[k] for k in parts) / total), "parts": {k: round(v, 2) for k, v in parts.items()},
            "estimate": True, "baseline": {"hrv": round(hrv0, 1) if hrv0 else None, "rhr": round(rhr0, 1) if rhr0 else None}}


def _hm(mins):
    return f"{int(mins) // 60} h {int(mins) % 60:02d} m"


def line(now=None):
    """Theta's one line for the top of the page, from what was read (no model)."""
    w = window(8, now)
    t, g, bits = w[-1], goals(), []
    if t.get("sleep_min"):
        short = t["sleep_min"] < g["sleep_h"] * 60 - 30
        bits.append(f"{_hm(t['sleep_min'])} of sleep" + (", under your goal" if short else ""))
    hrv0 = _avg([d.get("hrv") for d in w[:-1]])
    if t.get("hrv") and hrv0:
        d = t["hrv"] - hrv0
        bits.append("HRV above your week's average" if d > 3 else "HRV below your week's average" if d < -3 else "HRV about your average")
    from . import gym
    s = gym._cache["value"] if gym.linked() else None
    if s and s.get("today"):
        bits.append(f"{s['today']} is on today")
    elif s and s.get("rest"):
        bits.append("rest day today")
    return (". ".join(b[0].upper() + b[1:] for b in bits) + ".") if bits else None


def summary_text(now=None):
    w, g = window(7, now), goals()
    t = w[-1]
    if not any(d.get("at") for d in w):
        return "No Apple Health data yet (the iPhone Shortcut hasn't sent any)."
    out = [f"Today ({t['day']}): " + (", ".join(filter(None, [
        f"slept {_hm(t['sleep_min'])}" if t.get("sleep_min") else None,
        f"{t['steps']:,} steps" if t.get("steps") is not None else None,
        f"resting HR {t['rhr']}" if t.get("rhr") else None, f"HRV {t['hrv']} ms" if t.get("hrv") else None,
        f"{t['active_kcal']} active kcal" if t.get("active_kcal") is not None else None,
        f"weight {t['weight_lb']} lb" if t.get("weight_lb") else None])) or "nothing yet")]
    for k, label, fmt in (("sleep_min", "sleep", _hm), ("steps", "steps", lambda v: f"{int(v):,}"), ("rhr", "resting HR", lambda v: f"{v:.0f}"),
                          ("hrv", "HRV", lambda v: f"{v:.0f} ms")):
        a = _avg([d.get(k) for d in w])
        if a is not None:
            out.append(f"7-day average {label}: {fmt(a)}")
    nw = sum(len(d.get("workouts") or []) for d in w)
    out.append(f"Workouts in Apple Health this week: {nw} (goal {g['workouts']}).")
    r = readiness(now)
    if r:
        out.append(f"Readiness estimate: {r['score']}/100 (Theta's own blend of sleep, HRV and resting HR, not a medical measure).")
    last = db.get_setting("vitals_last")
    if last:
        out.append("Last sync: " + datetime.fromtimestamp(last).strftime("%b %d %H:%M"))
    return "\n".join(out)


# ---------------------------------------------------------------- token, routes, tools, context

def _hash(tok):
    return hashlib.sha256(tok.encode()).hexdigest()


def new_token():
    tok = "hlth_" + secrets.token_urlsafe(24)
    db.set_setting("vitals_token", _hash(tok))
    return tok


def token_ok(got):
    want = db.get_setting("vitals_token")
    return bool(got and isinstance(want, str) and hmac.compare_digest(_hash(got), want))


def route(req, start):
    from .app import HTTPError, respond_json
    if req.path == "/api/vitals/token":
        if req.method != "POST":
            raise HTTPError(405, "method not allowed")
        return respond_json(start, {"token": new_token()})
    if req.method == "POST":
        g = (req.json() or {}).get("goals") or {}
        cur = db.get_setting("vitals_goals") or {}
        for k in GOALS:
            n = _num(g.get(k))
            if n is not None and n > 0:
                cur[k] = n
        db.set_setting("vitals_goals", cur)
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    try:
        n = max(1, min(int(req.query.get("days") or 7), KEEP))
    except ValueError:
        n = 7
    return respond_json(start, {"days": window(n), "goals": goals(), "token_set": bool(db.get_setting("vitals_token")),
                                "last_at": db.get_setting("vitals_last"), "readiness": readiness(), "line": line()})


def ingest_route(req, start):
    from .app import HTTPError, respond_json
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    if not token_ok(req.header("x-theta-health") or ""):
        raise HTTPError(401, "that health token isn't right; make a new one on the Health page")
    b = req.json()
    if not isinstance(b, dict):
        raise HTTPError(400, "send a JSON object")
    got = ingest(b)
    if not got:
        raise HTTPError(400, "nothing in that post was a health value Theta reads")
    return respond_json(start, {"ok": True, "days": got})


def _t_health(args, ctx):
    return summary_text()


def context(bot, now):
    if bot != "theta":
        return ""
    t = days().get(_today(now).isoformat())
    if not t:
        return ""
    bits = [f"slept {_hm(t['sleep_min'])}" if t.get("sleep_min") else None, f"{t['steps']:,} steps so far" if t.get("steps") is not None else None,
            f"resting HR {t['rhr']}" if t.get("rhr") else None, f"HRV {t['hrv']} ms" if t.get("hrv") else None]
    bits = [b for b in bits if b]
    return ("Apple Health today: " + ", ".join(bits) + ".") if bits else ""


def connections():
    return [{"id": "applehealth", "name": "Apple Health", "connected": bool(db.get_setting("vitals_token")), "cat": "Health",
             "what": "Sleep, steps, heart rate and HRV, sent by an iPhone Shortcut"}]


TOOLS = [{"name": "health_today", "risk": "read", "run": _t_health,
          "description": "The user's Apple Health numbers (sent by their iPhone): last night's sleep, steps, resting heart rate, HRV, "
                         "active energy, weight and workouts, with 7-day averages and Theta's readiness estimate.",
          "params": {"type": "object", "properties": {}}}]
RELEVANT = r"\b(sleep|slept|steps|heart rate|hrv|resting|readiness|tired|recovery|weight|apple health|health)\b"
ROUTES = {"/api/vitals": route, "/api/vitals/token": route}
PUBLIC_ROUTES = {"/api/vitals/ingest": ingest_route}
