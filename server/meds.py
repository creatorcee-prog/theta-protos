"""Medications (owner, Dec 3): the list, dose reminders, and a taken/skipped log. Apple Health's medications can't be read
here (iOS 26 shares them only with native apps through HealthKit, and Shortcuts offers no medication sample), so the
list lives in Theta. Theta records and reminds; it never suggests a dose, a change or a substitute. Possible interactions,
the same medicine twice, and pregnancy/breastfeeding sections come from FDA labels (server/druglabel.py), quoted with
their source, as prompts to ask a pharmacist. GET /api/meds/check has them; POST {profile: {pregnant, breastfeeding}}
saves what the user said about themselves (off unless they say).

    GET  /api/meds              {meds, today: [{med_id, name, dose, time, sched, status|null, due}], week: {med_id: {taken, skipped, missed}}}
    POST /api/meds {add: {name, dose, times: ["08:00"], notes}}  |  {remove: id}  |  {log: {med_id, sched, status}}
                   {edit: {id, name?, dose?, times?, notes?, active?}}

Setting "meds" is the list; "meds_log" is append-only [{med_id, sched "YYYY-MM-DD HH:MM", status, t}], newest last, and a
later entry for the same dose wins (a mis-tap is fixed by tapping the other button). "meds_reminded" {key: t} keeps each
dose to one reminder. A reminder goes out once its time has come, within LATE of it, as a chat message with Took/Skipped
buttons and an urgent push (quiet hours would otherwise hold a 10 PM dose until morning). Times are the user's local time.
"""
import re
import secrets
import threading
import time
from datetime import datetime, timedelta

from . import db, druglabel

LATE = 3 * 3600         # a dose more than this late (a restart, a new med) isn't announced; it still shows on the page
KEEP_LOG = 3000
_lock = threading.Lock()
_ANSWER = re.compile(r"^\s*(took|skipped)\s+(.+?)\s*\((\d{1,2}:\d{2}\s*[ap]m)\)\s*\.?\s*$", re.I)


def _local(now=None):
    from .persona import local_now
    return local_now(now)


def meds():
    v = db.get_setting("meds")
    return v if isinstance(v, list) else []


def log():
    v = db.get_setting("meds_log")
    return v if isinstance(v, list) else []


def parse_time(s):
    """'8', '8am', '8:30 pm', '20:00' -> 'HH:MM', or None."""
    m = re.fullmatch(r"\s*(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?\s*", str(s or ""), re.I)
    if not m:
        return None
    h, mi, ap = int(m.group(1)), int(m.group(2) or 0), (m.group(3) or "").lower()
    if ap:
        if not 1 <= h <= 12:
            return None
        h = h % 12 + (12 if ap == "p" else 0)
    if h > 23 or mi > 59:
        return None
    return f"{h:02d}:{mi:02d}"


def t12(hhmm):
    h, m = map(int, hhmm.split(":"))
    return f"{(h % 12) or 12}:{m:02d} {'AM' if h < 12 else 'PM'}"


def _clean(b, partial=False):
    out = {}
    if "name" in b or not partial:
        name = re.sub(r"\s+", " ", str(b.get("name") or "")).strip()[:60]
        if not name:
            raise ValueError("a medication needs a name")
        out["name"] = name
    if "dose" in b or not partial:
        out["dose"] = re.sub(r"\s+", " ", str(b.get("dose") or "")).strip()[:40]
    if "times" in b or not partial:
        raw = b.get("times")
        raw = raw if isinstance(raw, list) else re.split(r"[,;]| and ", str(raw or ""))
        times = []
        for x in raw:
            if str(x).strip():
                t = parse_time(x)
                if not t:
                    raise ValueError(f"'{x}' isn't a time (try 8:00 AM or 20:00)")
                times.append(t)
        out["times"] = sorted(set(times))[:8]
    if "notes" in b:
        out["notes"] = str(b.get("notes") or "").strip()[:200]
    if "active" in b:
        out["active"] = bool(b["active"])
    return out


def add(b, now=None):
    m = {"id": secrets.token_hex(4), "active": True, "notes": "", "added": int(now or time.time()), **_clean(b)}
    with _lock:
        db.set_setting("meds", meds() + [m])
    threading.Thread(target=_warm, args=(m["name"],), daemon=True).start()  # its FDA label, so the context line can flag it
    return m


def _warm(name):
    try:
        druglabel.label(name)
    except Exception:  # noqa: BLE001
        pass


def profile():
    """{pregnant, breastfeeding}: only what the user set on the page or told Theta. Off unless they say."""
    v = db.get_setting("meds_profile")
    return {"pregnant": bool((v or {}).get("pregnant")), "breastfeeding": bool((v or {}).get("breastfeeding"))}


def set_profile(b):
    p = profile()
    p.update({k: bool(b[k]) for k in ("pregnant", "breastfeeding") if k in b})
    db.set_setting("meds_profile", p)
    return p


def names():
    return [m["name"] for m in meds() if m.get("active", True)]


def flag_line(fetch_new=False):
    """'Sertraline + Warfarin' for each flagged pair; from cached labels unless fetch_new."""
    c = druglabel.check(names(), fetch_new=fetch_new)
    return [" + ".join(p["meds"]) for p in druglabel.pairs(c["flags"])], c


def edit(mid, b):
    with _lock:
        ms = meds()
        for m in ms:
            if m["id"] == mid:
                m.update(_clean(b, partial=True))
                db.set_setting("meds", ms)
                return m
    raise KeyError(mid)


def remove(mid):
    """Off the list; its log stays (it's history)."""
    with _lock:
        ms = meds()
        left = [m for m in ms if m["id"] != mid]
        if len(left) == len(ms):
            raise KeyError(mid)
        db.set_setting("meds", left)


def find(name):
    n = (name or "").strip().lower()
    ms = meds()
    return next((m for m in ms if m["id"] == n or m["name"].lower() == n), None) or \
        next((m for m in ms if n and n in m["name"].lower()), None)


def record(mid, sched, status, now=None):
    if status not in ("taken", "skipped"):
        raise ValueError("status is taken or skipped")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}", sched or ""):
        raise ValueError("sched is 'YYYY-MM-DD HH:MM'")
    e = {"med_id": mid, "sched": sched, "status": status, "t": int(now or time.time())}
    with _lock:
        db.set_setting("meds_log", (log() + [e])[-KEEP_LOG:])
    return e


def status_of():
    """{(med_id, sched): status}, the latest entry winning."""
    return {(e["med_id"], e["sched"]): e["status"] for e in log()}


def doses(day, now=None):
    """Every active med's doses on `day` (a date), with status and whether its time has come."""
    st, loc = status_of(), _local(now)
    out = []
    for m in meds():
        if not m.get("active", True):
            continue
        for t in m.get("times") or []:
            sched = f"{day.isoformat()} {t}"
            out.append({"med_id": m["id"], "name": m["name"], "dose": m.get("dose") or "", "time": t, "sched": sched,
                        "status": st.get((m["id"], sched)), "due": sched <= loc.strftime("%Y-%m-%d %H:%M")})
    return sorted(out, key=lambda d: (d["time"], d["name"].lower()))


def week(now=None):
    """Per med, the last 7 days (today's doses only once their time has come): taken, skipped, missed."""
    today = _local(now).date()
    out = {}
    for i in range(7):
        for d in doses(today - timedelta(days=i), now):
            m = next((x for x in meds() if x["id"] == d["med_id"]), {})
            if not d["due"] or d["sched"] < datetime.fromtimestamp(m.get("added", 0), _local(now).tzinfo).strftime("%Y-%m-%d %H:%M"):
                continue
            c = out.setdefault(d["med_id"], {"taken": 0, "skipped": 0, "missed": 0})
            c[d["status"] or "missed"] += 1
    return out


def tick(now):
    """One reminder per dose whose time has come (and isn't over LATE old, or logged already)."""
    loc = _local(now)
    sent = []
    rem = db.get_setting("meds_reminded") or {}
    added = {m["id"]: m.get("added", 0) for m in meds()}
    for d in doses(loc.date(), now):
        key = f"{d['med_id']}|{d['sched']}"
        at = datetime.strptime(d["sched"], "%Y-%m-%d %H:%M").replace(tzinfo=loc.tzinfo).timestamp()
        if not d["due"] or d["status"] or key in rem or now - at > LATE or at < added.get(d["med_id"], 0):
            continue
        rem[key] = int(now)
        db.set_setting("meds_reminded", {k: v for k, v in rem.items() if now - v < 3 * 86400})
        sent.append(remind(d))
    return sent


def remind(d):
    label = d["name"] + (f" {d['dose']}" if d["dose"] else "")
    text = f"Time for your {label} ({t12(d['time'])})."
    tag = f"{d['name']} ({t12(d['time'])})"
    msg = db.add_message("theta", "assistant", text, {"proactive": True, "source": "meds", "meds": {"med_id": d["med_id"], "sched": d["sched"]},
                                                      "actions": [{"label": "Took it", "value": f"Took {tag}"},
                                                                  {"label": "Skipped", "value": f"Skipped {tag}"}]})
    try:
        from . import push
        push.notify("Medication", text, f"/?m={msg['id']}", urgent=True)
    except Exception:  # noqa: BLE001  the message is in the chat either way
        pass
    return msg


def intercept(bot, text, user_msg):
    """A reminder's button ("Took Metformin (8:00 AM)"): logged here, no model turn."""
    if bot != "theta":
        return None
    m = _ANSWER.match(text or "")
    if not m:
        return None
    med, t = find(m.group(2)), parse_time(m.group(3))
    if not med or not t:
        return None
    rem = db.get_setting("meds_reminded") or {}
    keys = sorted((v, k) for k, v in rem.items() if k.startswith(med["id"] + "|") and k.endswith(" " + t))
    sched = keys[-1][1].split("|", 1)[1] if keys else f"{_local().date().isoformat()} {t}"
    status = "taken" if m.group(1).lower() == "took" else "skipped"
    record(med["id"], sched, status)
    reply = f"Logged: {med['name']} at {t12(t)}, {status}."
    return [db.add_message(bot, "assistant", reply, {"source": "meds"})]


def context(bot, now):
    if bot != "theta" or not meds():
        return ""
    bits = []
    for d in doses(_local(now).date(), now):
        s = d["status"] or ("not logged" if d["due"] else "later")
        bits.append(f"{d['name']} {t12(d['time'])} {s}")
    out = ("Medications today (the user's own list; Theta records and reminds, never advises on doses): " + "; ".join(bits) + ".") if bits else ""
    try:
        fl, c = flag_line()
    except Exception:  # noqa: BLE001
        return out
    if fl:
        out += " FDA labels flag possible interactions (raise with a pharmacist, don't judge them yourself; meds_check has the text): " + "; ".join(fl) + "."
    p = profile()
    if p["pregnant"] or p["breastfeeding"]:
        who = " and ".join(k for k in ("pregnant", "breastfeeding") if p[k])
        warn = [n for n, lb in c["labels"].items() if lb.get("pregnancy" if p["pregnant"] else "lactation")]
        out += f" The user said they are {who}; labels with a section on it: {', '.join(warn) or 'none cached yet'} (meds_check)."
    return out


# ---------------------------------------------------------------- routes and tools
def route(req, start):
    from .app import HTTPError, respond_json
    if req.method == "GET" and req.path.endswith("/check"):
        return respond_json(start, druglabel.report(names(), profile()))
    if req.method == "GET":
        return respond_json(start, {"meds": meds(), "today": doses(_local().date()), "week": week(), "profile": profile()})
    if req.method != "POST":
        raise HTTPError(405, "method not allowed")
    b = req.json() or {}
    try:
        if "add" in b:
            return respond_json(start, {"med": add(b["add"] or {})})
        if "edit" in b:
            e = b["edit"] or {}
            return respond_json(start, {"med": edit(str(e.get("id")), e)})
        if "remove" in b:
            remove(str(b["remove"]))
            return respond_json(start, {"ok": True})
        if "profile" in b:
            return respond_json(start, {"profile": set_profile(b["profile"] or {})})
        if "log" in b:
            g = b["log"] or {}
            if not any(m["id"] == g.get("med_id") for m in meds()):
                raise KeyError(g.get("med_id"))
            return respond_json(start, {"entry": record(g["med_id"], g.get("sched"), g.get("status"))})
    except ValueError as e:
        raise HTTPError(400, str(e)) from None
    except KeyError:
        raise HTTPError(404, "no such medication") from None
    raise HTTPError(400, "send add, edit, remove, log or profile")


def _t_list(args, ctx):
    if not meds():
        return "No medications on the list yet."
    lines = []
    w = week()
    for m in meds():
        c = w.get(m["id"], {})
        lines.append(f"- {m['name']}" + (f" {m['dose']}" if m.get("dose") else "") + " at " + ", ".join(t12(t) for t in m.get("times") or []) +
                     ("" if m.get("active", True) else " (paused)") + (f"; last 7 days: {c.get('taken', 0)} taken, {c.get('skipped', 0)} skipped, "
                                                                       f"{c.get('missed', 0)} not logged" if c else ""))
    today = [f"{d['name']} {t12(d['time'])}: {d['status'] or ('not logged' if d['due'] else 'later')}" for d in doses(_local().date())]
    return "\n".join(lines + (["Today: " + "; ".join(today)] if today else []))


def _t_add(args, ctx):
    try:
        m = add(args)
    except ValueError as e:
        return f"Error: {e}"
    out = f"Added {m['name']}" + (f" {m['dose']}" if m["dose"] else "") + (" at " + ", ".join(t12(t) for t in m["times"]) if m["times"] else " (no reminder times)") + "."
    try:
        fl, c = flag_line(fetch_new=True)
    except Exception:  # noqa: BLE001
        return out
    mine = [f for f in fl if m["name"] in f.split(" + ")]
    if mine:
        out += " FDA labels flag a possible interaction: " + "; ".join(mine) + ". Tell the user and suggest they ask a pharmacist (meds_check has the label text)."
    elif m["name"] in c["unknown"]:
        out += " openFDA has no label for it, so its interactions are unknown (not 'none')."
    return out


def _t_check(args, ctx):
    if args.get("pregnant") is not None or args.get("breastfeeding") is not None:
        set_profile({k: args[k] for k in ("pregnant", "breastfeeding") if args.get(k) is not None})
    if not names():
        return "No medications on the list."
    return druglabel.text(druglabel.report(names(), profile()))


def _t_remove(args, ctx):
    m = find(args.get("name"))
    if not m:
        return f"Error: no medication called {args.get('name')!r} on the list."
    remove(m["id"])
    return f"Took {m['name']} off the list (its log stays)."


def _t_log(args, ctx):
    m = find(args.get("name"))
    if not m:
        return f"Error: no medication called {args.get('name')!r} on the list."
    loc = _local()
    t = parse_time(args.get("time")) if args.get("time") else None
    if not t:  # the latest of its times that has come today, else its first
        past = [x for x in m.get("times") or [] if x <= loc.strftime("%H:%M")]
        t = (past or m.get("times") or [loc.strftime("%H:%M")])[-1 if past else 0]
    status = args.get("status") if args.get("status") in ("taken", "skipped") else "taken"
    record(m["id"], f"{loc.date().isoformat()} {t}", status)
    return f"Logged {m['name']} at {t12(t)} as {status}."


_S = {"type": "string"}
TOOLS = [
    {"name": "meds_list", "risk": "read", "run": _t_list,
     "description": "The user's medication list (names, doses, reminder times) and today's taken/skipped log, with 7-day counts. "
                    "Theta keeps the list and reminds; it never suggests doses, changes or substitutes.",
     "params": {"type": "object", "properties": {}}},
    {"name": "med_add", "risk": "write", "run": _t_add,
     "description": "Add a medication the user named, exactly as they gave it, with reminder times (like [\"8:00 AM\", \"9:00 PM\"]).",
     "params": {"type": "object", "properties": {"name": _S, "dose": _S, "times": {"type": "array", "items": _S}, "notes": _S},
                "required": ["name"]}},
    {"name": "meds_check", "risk": "read", "run": _t_check, "untrusted": True,
     "description": "Check the user's medications against each other's FDA labels (openFDA): possible interactions, same medicine "
                    "twice, boxed warnings, and pregnancy/breastfeeding sections. Pass pregnant or breastfeeding only when the user "
                    "has said so; it's saved. Quote what the label says and suggest a pharmacist; never judge safety yourself.",
     "params": {"type": "object", "properties": {"pregnant": {"type": "boolean"}, "breastfeeding": {"type": "boolean"}}}},
    {"name": "med_remove", "risk": "write", "run": _t_remove,
     "description": "Take a medication off the list (only when the user asks). Its log is kept.",
     "params": {"type": "object", "properties": {"name": _S}, "required": ["name"]}},
    {"name": "med_log", "risk": "write", "run": _t_log,
     "description": "Log today's dose of a medication as taken or skipped, when the user says so. time picks which dose; "
                    "without it, the latest dose whose time has come.",
     "params": {"type": "object", "properties": {"name": _S, "status": {"type": "string", "enum": ["taken", "skipped"]}, "time": _S},
                "required": ["name"]}},
]
RELEVANT = r"\b(med(s|ication|icine)?s?|pills?|dose|doses|tablet|prescription|took my|refill|interact\w*|pregnan\w*|breastfeed\w*|nursing)\b"
ROUTES = {"/api/meds": route, "/api/meds/check": route}
