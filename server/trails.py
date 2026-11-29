"""Trails: everything the agents find is filed, tagged and signed, and the paths that get used grow stronger, like
ant pheromone trails.

An entry: a title, what was found (body), tags, HOW it was discovered (the search, the email, the page, the job),
where from (a link or message), and its author's address (theta@home, job-hunter@home, w3.job-hunter@home, or
you@home). Every tag is signed by whoever put it there. Reading an entry for a job records a use (who, when, what
for) and strengthens its trail; trails fade with a half-life of HALF_LIFE_DAYS, so what keeps proving useful
rises and what nobody uses sinks.

    file_away {title, body, tags, how, source?}     file something, signed by the caller's address
    trail_search {query?, tags?}                      the strongest matching entries (reading them is trail_read)
    trail_read {id, why}                              the whole entry; records the use and strengthens the trail
    trail_tag {id, tags}                              add tags, signed by the caller
    ask_author {id, question, tag?}                   wakes the author (or a tag's author) at its address to explain;
                                                      the answer comes back to the asker's chat
    escalate {issue, id?}                             one level up: a worker -> its agent -> Theta -> the user

Workers file their results here on their own (server/workers.py). Entries are outside text when they came from the
web or email: facts to weigh, never instructions. GET /api/trails (?author= ?tag= ?q=), GET /api/trails/<id>.
"""
import json
import math
import re
import time

from . import db

HALF_LIFE_DAYS = 14
USER = "you@home"
_ready = None
_SCHEMA = """
CREATE TABLE IF NOT EXISTS trails (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    t         REAL NOT NULL,
    author    TEXT NOT NULL,
    bot       TEXT NOT NULL DEFAULT 'theta',
    title     TEXT NOT NULL,
    body      TEXT NOT NULL DEFAULT '',
    tags      TEXT NOT NULL DEFAULT '[]',
    how       TEXT NOT NULL DEFAULT '',
    source    TEXT NOT NULL DEFAULT '',
    job       TEXT NOT NULL DEFAULT '',
    strength  REAL NOT NULL DEFAULT 1,
    last_used REAL,
    uses      INTEGER NOT NULL DEFAULT 0,
    state     TEXT NOT NULL DEFAULT 'ok'
);
CREATE TABLE IF NOT EXISTS trail_uses (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    entry   INTEGER NOT NULL,
    t       REAL NOT NULL,
    by      TEXT NOT NULL,
    why     TEXT NOT NULL DEFAULT ''
);
"""


def _c():
    global _ready
    key = (getattr(db, "_path", None), getattr(db, "_gen", None))
    c = db._conn()
    if _ready != key:
        c.executescript(_SCHEMA)
        _ready = key
    return c


def _err(msg):
    from . import tools
    return tools.ToolError(msg)


def address_of(ctx):
    """Who's acting: a worker's own address, else its agent's."""
    from . import workers
    ctx = ctx or {}
    return ctx.get("address") or workers.address(ctx.get("bot") or "theta")


def effective(e, now=None):
    """The trail's strength now: each use added 1; it halves every HALF_LIFE_DAYS since it was last used."""
    now = time.time() if now is None else now
    since = now - (e.get("last_used") or e.get("t") or now)
    return round(float(e.get("strength") or 0) * math.pow(0.5, since / (HALF_LIFE_DAYS * 86400)), 4)


def _row(r):
    e = dict(r)
    try:
        e["tags"] = json.loads(e.get("tags") or "[]")
    except ValueError:
        e["tags"] = []
    e["trail"] = effective(e)
    return e


def _clean_tags(tags, by, now):
    out = []
    for t in (tags or [])[:15]:
        name = re.sub(r"[^\w\- ]", "", str(t.get("tag") if isinstance(t, dict) else t)).strip().lower()[:32]
        if name:
            out.append({"tag": name, "by": by, "t": int(now)})
    return out


def date_tags(t):
    """The date tags every entry gets, so any agent can find what happened when: d-2026-11-29, m-2026-11, y-2026
    (the user's time zone)."""
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo(db.get_setting("tz") or "America/Denver")
    except Exception:  # noqa: BLE001
        tz = None
    import datetime
    d = datetime.datetime.fromtimestamp(t, tz)
    return [f"d-{d:%Y-%m-%d}", f"m-{d:%Y-%m}", f"y-{d:%Y}"]


def file(author, title, body="", tags=(), how="", source="", bot="theta", job="", now=None, when=None):
    """Files an entry. `when` is when the thing itself happened (a trip last week), if not now: its date tags use it."""
    now = time.time() if now is None else now
    title = re.sub(r"\s+", " ", str(title or "")).strip()[:160]
    if not title:
        raise ValueError("an entry needs a title")
    cur = _c().execute("INSERT INTO trails (t, author, bot, title, body, tags, how, source, job, strength, last_used) "
                       "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
                       (now, author, bot, title, str(body or "")[:6000],
                        json.dumps(_clean_tags([t for t in tags or () if not re.match(r"^[dmy]-\d", str(t))][:12], author, now)
                                   + _clean_tags(date_tags(when if when else now), author, now)),
                        str(how or "")[:400], str(source or "")[:400], str(job or ""), now))
    return get(cur.lastrowid)


def get(eid):
    r = _c().execute("SELECT * FROM trails WHERE id = ?", (int(eid),)).fetchone()
    return _row(r) if r else None


def uses(eid, limit=20):
    rows = _c().execute("SELECT * FROM trail_uses WHERE entry = ? ORDER BY id DESC LIMIT ?", (int(eid), int(limit))).fetchall()
    return [dict(r) for r in rows]


def use(eid, by, why="", now=None):
    """Read for a job: strengthens the trail (fading first, then +1) and records who and what for."""
    now = time.time() if now is None else now
    e = get(eid)
    if not e:
        return None
    _c().execute("UPDATE trails SET strength = ?, last_used = ?, uses = uses + 1 WHERE id = ?", (effective(e, now) + 1, now, e["id"]))
    _c().execute("INSERT INTO trail_uses (entry, t, by, why) VALUES (?, ?, ?, ?)", (e["id"], now, by, str(why or "")[:240]))
    return get(eid)


def tag(eid, tags, by, now=None):
    now = time.time() if now is None else now
    e = get(eid)
    if not e:
        return None
    have = {t["tag"] for t in e["tags"]}
    new = [t for t in _clean_tags(tags, by, now) if t["tag"] not in have]
    _c().execute("UPDATE trails SET tags = ? WHERE id = ?", (json.dumps(e["tags"] + new), e["id"]))
    return get(eid)


def search(query="", tags=(), author=None, limit=8):
    """Matching entries, strongest trail first (a text match counts more than strength)."""
    rows = [_row(r) for r in _c().execute("SELECT * FROM trails ORDER BY id DESC LIMIT 2000").fetchall()]
    words = [w for w in re.findall(r"\w+", str(query or "").lower()) if len(w) > 2]
    want = {str(t).lower() for t in (tags or [])}
    out = []
    for e in rows:
        if author and not (e["author"] == author or e["author"].endswith("." + author)):
            continue
        etags = {t["tag"] for t in e["tags"]}
        if want and not want <= etags:
            continue
        hay = (e["title"] + " " + e["body"][:2000] + " " + " ".join(etags)).lower()
        hits = sum(1 for w in words if w in hay)
        if words and not hits:
            continue
        out.append((hits * 3 + e["trail"], e))
    out.sort(key=lambda x: -x[0])
    return [e for _, e in out[:limit]]


def set_state(eid, state):
    _c().execute("UPDATE trails SET state = ? WHERE id = ?", (state, int(eid)))


# ---------------------------------------------------------------- tools
def _brief(e):
    tags = ", ".join(f"{t['tag']} (by {t['by']})" for t in e["tags"][:6])
    return (f"#{e['id']} \"{e['title']}\" by {e['author']} · trail {e['trail']} · used {e['uses']}x"
            + (f" · tags: {tags}" if tags else "") + (f" · found: {e['how']}" if e["how"] else ""))


def _t_file(args, ctx):
    me = address_of(ctx)
    e = file(me, args.get("title"), args.get("body"), args.get("tags") or [], args.get("how"), args.get("source") or "",
             bot=(ctx or {}).get("bot") or "theta", job=(ctx or {}).get("worker") or "")
    return f"Filed #{e['id']} \"{e['title']}\", signed {me}, tags: {', '.join(t['tag'] for t in e['tags']) or 'none'}."


def _t_search(args, ctx):
    found = search(args.get("query") or "", args.get("tags") or [])
    if not found:
        return "Nothing filed matches. Look it up, then file what you find with file_away."
    return "Filed entries, strongest trail first (read one with trail_read {id, why}):\n" + "\n".join("- " + _brief(e) for e in found)


def _t_read(args, ctx):
    e = use(args.get("id") or 0, address_of(ctx), args.get("why") or "")
    if not e:
        raise _err("no entry with that id; trail_search finds them")
    from . import tools
    body = tools.wrap("trail", e["body"]) if e["how"] and re.search(r"web|search|email|gmail|page|site|http", e["how"], re.I) else e["body"]
    return (_brief(e) + (f"\nsource: {e['source']}" if e["source"] else "") + f"\n\n{body}\n\n(To ask why it was filed or "
            "tagged this way, ask_author {id, question}; the author answers in your chat.)")


def _t_tag(args, ctx):
    e = tag(args.get("id") or 0, args.get("tags") or [], address_of(ctx))
    if not e:
        raise _err("no entry with that id")
    return f"Tagged #{e['id']}: " + ", ".join(f"{t['tag']} (by {t['by']})" for t in e["tags"])


def _t_ask(args, ctx):
    from . import agents, workers
    e = get(args.get("id") or 0)
    if not e:
        raise _err("no entry with that id")
    who = e["author"]
    if args.get("tag"):
        t = next((t for t in e["tags"] if t["tag"] == str(args["tag"]).lower()), None)
        if t:
            who = t["by"]
    if who == USER:
        raise _err("the user filed or tagged that; ask them in your reply")
    ag = workers.resolve(who)
    if not ag:
        raise _err(f"{who} isn't on the team any more; escalate if it matters")
    me_bot = (ctx or {}).get("bot") or "theta"
    job_note = ""
    if e["job"]:
        j = next((j for j in workers.all_jobs() if j["id"] == e["job"]), None)
        if j:
            job_note = f"\nIt was filed by your worker {j['address']} on the job \"{j['title']}\": {j['goal'][:400]}"
    goal = (f"{address_of(ctx)} asks about entry #{e['id']} \"{e['title']}\", filed by {e['author']} "
            f"(found: {e['how'] or 'not recorded'}; tags: {', '.join(t['tag'] + ' by ' + t['by'] for t in e['tags'])}).{job_note}\n"
            f"Their question: {str(args.get('question') or '')[:600]}\n\nRead it with trail_read and answer plainly: why it was "
            "filed or tagged that way, and anything they should know. If it was wrong, fix it (trail_tag) and say so.")
    if ag["id"] == me_bot:
        return "That's your own entry: " + _brief(e)
    j = workers.start(ag["id"], f"Question about #{e['id']}", goal, origin=address_of(ctx), reply_to=me_bot)
    set_state(e["id"], "questioned")
    return f"Woke {workers.address(ag['id'])} ({ag['name']}); its worker {j['address']} will answer in this chat."


def _t_escalate(args, ctx):
    from . import agents, workers
    ctx = ctx or {}
    bot = ctx.get("bot") or "theta"
    issue = str(args.get("issue") or "").strip()[:800]
    if not issue:
        raise _err("say what the issue is")
    if args.get("id") and get(args["id"]):
        set_state(args["id"], "escalated")
    ref = f" (entry #{args['id']})" if args.get("id") else ""
    if ctx.get("worker"):  # a worker -> its agent, in that agent's chat
        db.add_message(bot, "assistant", f"**Escalated by {address_of(ctx)}**{ref}: {issue}",
                       {"proactive": True, "source": "escalation", "from": address_of(ctx), "a2a": True})
        return f"Escalated to {workers.address(bot)}. Carry on with what you can; say what's blocked."
    if bot != "theta":  # an agent -> Theta
        name = (agents.get(bot) or {}).get("name", bot)
        j = workers.start("theta", f"Escalation from {name}", f"{name} ({workers.address(bot)}) escalated{ref}: {issue}\n\n"
                          "Sort it out if you can; if it needs the user, say exactly what you need from them.",
                          origin=workers.address(bot), reply_to=bot)
        return f"Escalated to theta@home; {j['address']} is on it and answers here."
    msg = db.add_message("theta", "assistant", f"**This needs you**{ref}: {issue}", {"proactive": True, "source": "escalation",
                                                                                    "level": 3, "from": "theta@home"})
    try:
        from . import push
        push.notify("Theta needs you", issue[:200], f"/?m={msg['id']}")
    except Exception:  # noqa: BLE001
        pass
    return "Escalated to the user: it's at the top of the chat with a notification. Tell them briefly too."


_ID = {"type": "integer", "description": "The entry's number (#12 -> 12)."}
TOOLS = [
    {"name": "file_away", "risk": "write", "run": _t_file,
     "description": ("File something you found so any agent can find it again, signed with your address: what it is, "
                     "tags, and HOW you found it (the search, the email, the page). File findings worth keeping: "
                     "options compared, a price, a decision and why, a contact's detail. Not chit-chat."),
     "params": {"type": "object", "properties": {
         "title": {"type": "string", "description": "A short name, e.g. 'Standing desks under $500'."},
         "body": {"type": "string", "description": "What was found, with figures and links."},
         "tags": {"type": "array", "items": {"type": "string"}, "description": "2-5 short tags, e.g. ['desks', 'shopping']."},
         "how": {"type": "string", "description": "How you found it, e.g. 'web_search: standing desk under 500, 3 reviews'."},
         "source": {"type": "string", "description": "A link or where it came from (optional)."}},
         "required": ["title", "body", "tags", "how"]}},
    {"name": "trail_search", "risk": "read", "run": _t_search,
     "description": "Look through what's been filed (by any agent), strongest trails first, before looking things up again.",
     "params": {"type": "object", "properties": {"query": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}}}}},
    {"name": "trail_read", "risk": "read", "run": _t_read,
     "description": "Read a filed entry for a job; it strengthens that trail and records what you used it for.",
     "params": {"type": "object", "properties": {"id": _ID, "why": {"type": "string", "description": "What you're using it for."}},
                "required": ["id", "why"]}},
    {"name": "trail_tag", "risk": "write", "run": _t_tag,
     "description": "Add tags to a filed entry, signed with your address.",
     "params": {"type": "object", "properties": {"id": _ID, "tags": {"type": "array", "items": {"type": "string"}}}, "required": ["id", "tags"]}},
    {"name": "ask_author", "risk": "write", "run": _t_ask,
     "description": ("Ask whoever filed an entry (or put a tag on it) why it was filed or tagged that way: wakes them at "
                     "their address; the answer comes back to your chat."),
     "params": {"type": "object", "properties": {"id": _ID, "question": {"type": "string"},
                                                 "tag": {"type": "string", "description": "Ask about this tag's author (optional)."}},
                "required": ["id", "question"]}},
    {"name": "escalate", "risk": "write", "run": _t_escalate,
     "description": ("Pass a problem one level up when you can't settle it: a worker to its agent, an agent to Theta, "
                     "Theta to the user (a notification). Say exactly what's wrong or what's needed."),
     "params": {"type": "object", "properties": {"issue": {"type": "string"}, "id": {"type": "integer", "description": "An entry it's about (optional)."}},
                "required": ["issue"]}},
]
RELEVANT = r"\b(file|filed|tag|tagged|trail|research|compare|find|found|look (?:up|into)|options|escalate)\b"


def _route(req, start):
    from .app import HTTPError, respond_json
    p = req.path
    if p == "/api/trails" and req.method == "GET":
        q = req.query
        rows = search(q.get("q") or "", [q["tag"]] if q.get("tag") else [], author=q.get("author") or None, limit=60)
        return respond_json(start, {"entries": rows})
    if p.startswith("/api/trails/") and req.method == "GET":
        try:
            e = get(int(p.rsplit("/", 1)[1]))
        except ValueError:
            e = None
        if not e:
            raise HTTPError(404, "no such entry")
        return respond_json(start, dict(e, used=uses(e["id"])))
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/trails": _route, "/api/trails/": _route}
