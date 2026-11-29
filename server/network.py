"""The network: the user's projects, people, places, topics, decisions and experiences, and how they connect, built
from the files and tags (server/trails.py) and growing as they talk, so Theta can see connections they might miss.

No second store: an entry's kind-prefixed tags are the nodes (person-ana, project-<id>, place-zion, topic-mortgage)
and its kind tag says what it is (decision, experience, info, relationship). Every entry also has date tags
(d-2026-11-29, m-2026-11, y-2026), so the network knows when things happened. Two nodes on one entry are linked;
a link's weight is how many entries share them, fading with age.

It grows two ways:
    network_note   Theta files a decision, experience or fact the user mentions, with who, what project, where,
                   what topic and when it happened
    the tick       every so often (at most once in MIN_GAP, and only after NEW_MIN new messages), one quick model
                   call reads the newest conversation and files what's worth keeping the same way (the worker
                   budget pays, server/subagents.py)

Connections you might miss (suggestions()):
    bridge     two things never mentioned together that share two or more links ("Ana and the Zion trip both
               connect to hiking and December")
    recurring  something that came back in three or more different months
    quiet      a project with nothing new for three weeks after real activity
    decision   an earlier decision about something that just came up again

    GET /api/network                {nodes, edges, suggestions, timeline}
    GET /api/network?node=<tag>     {node, links, entries}
Tools: network_note (write), network_look (read), network_connections (read).
"""
import json
import math
import re
import threading
import time

from . import db

KINDS = ("person", "project", "place", "topic")
ENTRY_KINDS = ("decision", "experience", "info", "relationship")
HALF_LIFE_DAYS = 120
MIN_GAP, NEW_MIN = 20 * 60, 4
_busy = threading.Lock()


def slug(kind, name):
    s = re.sub(r"[^a-z0-9]+", "-", str(name or "").lower()).strip("-")[:28]
    return f"{kind}-{s}" if s else ""


def _label(tag):
    kind, _, rest = tag.partition("-")
    if kind == "project":
        try:
            from . import projects
            p = next((x for x in projects.projects() if x["id"] == rest), None)
            if p:
                return p["title"]
        except Exception:  # noqa: BLE001
            pass
    return rest.replace("-", " ").title()


def _date_of(e):
    d = next((t["tag"][2:] for t in e["tags"] if t["tag"].startswith("d-")), "")
    return d or time.strftime("%Y-%m-%d", time.localtime(e["t"]))


def _entries(limit=2000):
    from . import trails
    rows = [trails._row(r) for r in trails._c().execute("SELECT * FROM trails ORDER BY id DESC LIMIT ?", (limit,)).fetchall()]
    return rows


def build(now=None):
    """{nodes: {tag: {...}}, edges: {(a, b): {...}}, entries: [...]} from the files and tags."""
    now = time.time() if now is None else now
    nodes, edges, entries = {}, {}, []
    for e in _entries():
        tags = [t["tag"] for t in e["tags"]]
        ns = [t for t in dict.fromkeys(tags) if t.split("-", 1)[0] in KINDS and "-" in t]
        if not ns:
            continue
        kind = next((t for t in tags if t in ENTRY_KINDS), "info")
        date = _date_of(e)
        fade = 0.5 ** (max(0, now - e["t"]) / 86400 / HALF_LIFE_DAYS)
        entries.append({"id": e["id"], "title": e["title"], "body": e["body"][:300], "kind": kind, "date": date, "nodes": ns, "author": e["author"]})
        for n in ns:
            x = nodes.setdefault(n, {"id": n, "kind": n.split("-", 1)[0], "label": _label(n), "count": 0, "first": date, "last": date, "months": set()})
            x["count"] += 1
            x["first"], x["last"] = min(x["first"], date), max(x["last"], date)
            x["months"].add(date[:7])
        for i, a in enumerate(ns):
            for b in ns[i + 1:]:
                k = tuple(sorted((a, b)))
                ed = edges.setdefault(k, {"a": k[0], "b": k[1], "w": 0.0, "n": 0, "last": date, "via": []})
                ed["w"] += fade
                ed["n"] += 1
                ed["last"] = max(ed["last"], date)
                ed["via"].append(e["id"])
    return {"nodes": nodes, "edges": edges, "entries": entries}


def neighbors(g, node):
    out = {}
    for (a, b), ed in g["edges"].items():
        if a == node:
            out[b] = ed
        elif b == node:
            out[a] = ed
    return out


def suggestions(g=None, now=None, focus=None, limit=6):
    """Connections the user might miss, each with a plain reason."""
    now = time.time() if now is None else now
    g = g or build(now)
    nb = {n: set(neighbors(g, n)) for n in g["nodes"]}
    out = []
    names = list(g["nodes"])
    for i, a in enumerate(names):  # bridges: no shared entry, two or more shared links (Adamic-Adar scored)
        for b in names[i + 1:]:
            if b in nb[a] or "topic" in (a.split("-")[0], b.split("-")[0]):  # topics are what connects; the
                continue  # surprise is two people, projects or places that share them
            common = nb[a] & nb[b]
            if len(common) < 2:
                continue
            score = sum(1 / math.log(1 + len(nb[c])) for c in common if len(nb[c]) > 1)
            via = sorted(common, key=lambda c: -g["nodes"][c]["count"])[:3]
            out.append({"type": "bridge", "a": a, "b": b, "score": score + 0.5,
                        "text": f"{g['nodes'][a]['label']} and {g['nodes'][b]['label']} have never come up together, but both connect to "
                                + " and ".join(g["nodes"][c]["label"] for c in via) + "."})
    for n, x in g["nodes"].items():
        if len(x["months"]) >= 3:
            ms = sorted(x["months"])[-4:]
            out.append({"type": "recurring", "a": n, "score": len(x["months"]) * 0.6,
                        "text": f"{x['label']} keeps coming back: " + ", ".join(time.strftime("%b", time.strptime(m, "%Y-%m")) for m in ms) + "."})
        if x["kind"] == "project" and x["count"] >= 2:
            last = time.mktime(time.strptime(x["last"], "%Y-%m-%d"))
            if now - last > 21 * 86400:
                out.append({"type": "quiet", "a": n, "score": 1.0, "text": f"{x['label']} has gone quiet since {time.strftime('%b %-d', time.localtime(last))}."})
    if focus:  # an earlier decision about something that's up now
        for e in g["entries"]:
            if e["kind"] == "decision" and focus in e["nodes"]:
                out.append({"type": "decision", "a": focus, "score": 2.0, "text": f"On {time.strftime('%b %-d', time.strptime(e['date'], '%Y-%m-%d'))} you decided: {e['title']}."})
    out.sort(key=lambda s: -s["score"])
    mix, seen = [], set()  # the best of each kind first, then the rest by score, so one kind can't crowd out the others
    for s in out:
        if s["type"] not in seen:
            seen.add(s["type"]); mix.append(s)
    mix += [s for s in out if s not in mix]
    return mix[:limit]


def file_item(item, author="theta@home", bot="theta", how="", now=None):
    """Files one decision, experience or fact with its people, projects, places, topics and date. Returns the entry."""
    from . import trails
    kind = item.get("kind") if item.get("kind") in ENTRY_KINDS else "info"
    tags = [kind]
    for k, key in (("person", "people"), ("project", "projects"), ("place", "places"), ("topic", "topics")):
        for name in (item.get(key) or [])[:4]:
            if k == "project":  # a research project by its title keeps its own id tag
                try:
                    from . import projects
                    p = projects.get(name)
                    if p:
                        tags.append(f"project-{p['id']}")
                        continue
                except Exception:  # noqa: BLE001
                    pass
            t = slug(k, name)
            if t:
                tags.append(t)
    when = None
    w = str(item.get("when") or "")
    if re.match(r"^\d{4}-\d{2}-\d{2}$", w):
        try:
            when = time.mktime(time.strptime(w, "%Y-%m-%d")) + 12 * 3600
        except ValueError:
            when = None
    return trails.file(author, str(item.get("title") or "")[:160], str(item.get("body") or "")[:1200], tags[:12], how or "from the conversation", bot=bot, now=now, when=when)


# ---------------------------------------------------------------- the tick: growing it from the conversation

def _cursor():
    v = db.get_setting("network_cursor")
    return v if isinstance(v, dict) else {"id": 0, "t": 0}


def _new_messages(after_id, limit=40):
    rows = db._conn().execute("SELECT id, role, text FROM messages WHERE id > ? ORDER BY id ASC LIMIT ?", (int(after_id), limit)).fetchall()
    return [dict(r) for r in rows]


PROMPT = ("You keep a map of the user's life for their assistant. From the conversation below, pull out only what's worth "
          "remembering later: decisions they made, things they did or that happened to them (experiences), people and "
          "how they relate to the user, projects and their progress, places, and durable facts. Skip small talk, "
          "questions, and anything the assistant only suggested. Today is {today}.\n\nAnswer with JSON only: {{\"items\": "
          "[{{\"kind\": \"decision|experience|info|relationship\", \"title\": \"one line, in third person about the user\", "
          "\"body\": \"a sentence of detail\", \"when\": \"YYYY-MM-DD when it happened, or null\", \"people\": [], "
          "\"projects\": [], \"places\": [], \"topics\": [\"1-3 short topics\"]}}]}}. At most 6 items; [] if nothing.\n\n{chat}")


def grow(now=None, msgs=None):
    """One pass over the newest conversation; returns the entries filed."""
    now = time.time() if now is None else now
    cur = _cursor()
    msgs = msgs if msgs is not None else _new_messages(cur["id"])
    if not msgs:
        return []
    chat = "\n".join(f"{'User' if m['role'] == 'user' else 'Assistant'}: {str(m.get('text') or '')[:600]}" for m in msgs if m.get("text"))
    from . import models, subagents
    provider, model = "deepseek", models.default_model("deepseek")
    r = models.call(provider, model, [{"role": "user", "content": PROMPT.format(today=time.strftime("%Y-%m-%d", time.localtime(now)), chat=chat[-9000:])}], max_tokens=900)
    try:
        subagents._spend(models.cost(model, r.get("usage") or {}, provider), now)
    except Exception:  # noqa: BLE001
        pass
    m = re.search(r"\{.*\}", str(r.get("text") or ""), re.S)
    try:
        items = (json.loads(m.group(0)) if m else {}).get("items") or []
    except ValueError:
        items = []
    out = []
    for it in items[:6]:
        if isinstance(it, dict) and str(it.get("title") or "").strip():
            out.append(file_item(it, how="read from the conversation (server/network.py)", now=now))
    db.set_setting("network_cursor", {"id": max(int(x["id"]) for x in msgs), "t": now})
    return out


def tick(now):
    cur = _cursor()
    if now - float(cur.get("t") or 0) < MIN_GAP or not _busy.acquire(blocking=False):
        return []
    try:
        new = [m for m in _new_messages(cur["id"]) if m["role"] == "user"]
    except Exception:  # noqa: BLE001
        _busy.release()
        return []
    if len(new) < NEW_MIN:
        _busy.release()
        return []
    try:  # nothing when the worker budget is spent
        from . import subagents
        if subagents.spent_today(now) >= subagents.daily_cap():
            _busy.release()
            return []
    except Exception:  # noqa: BLE001
        pass

    def go():
        try:
            grow(now)
        except Exception:  # noqa: BLE001
            db.set_setting("network_cursor", dict(cur, t=now))  # try again after the gap
        finally:
            _busy.release()
    threading.Thread(target=go, name="network", daemon=True).start()
    return []


# ---------------------------------------------------------------- tools and routes

def find(name):
    """The node a name means: an exact tag, or the node whose label matches best."""
    g = build()
    n = str(name or "").strip().lower()
    if n in g["nodes"]:
        return g, n
    words = set(re.findall(r"\w+", n))
    best = max(g["nodes"].values(), key=lambda x: (len(words & set(re.findall(r"\w+", x["label"].lower()))), x["count"]), default=None)
    if best and words & set(re.findall(r"\w+", best["label"].lower())):
        return g, best["id"]
    return g, None


def _t_note(args, ctx):
    from . import trails
    e = file_item(args, author=trails.address_of(ctx), bot=(ctx or {}).get("bot") or "theta", how="noted in the chat")
    ns = [t["tag"] for t in e["tags"] if t["tag"].split("-", 1)[0] in KINDS]
    return f"Noted #{e['id']} ({_date_of(e)})" + (f", linked to {', '.join(_label(n) for n in ns)}" if ns else "") + "."


def _t_look(args, ctx):
    g, node = find(args.get("name"))
    if not node:
        return "Nothing in the network by that name yet."
    x = g["nodes"][node]
    links = sorted(neighbors(g, node).items(), key=lambda kv: -kv[1]["w"])[:10]
    lines = [f"{x['label']} ({x['kind']}): {x['count']} entries, {x['first']} to {x['last']}."]
    if links:
        lines.append("Linked to: " + "; ".join(f"{g['nodes'][n]['label']} ({ed['n']}x, last {ed['last']})" for n, ed in links))
    ents = [e for e in g["entries"] if node in e["nodes"]][:12]
    lines += [f"- {e['date']} [{e['kind']}] {e['title']} (#{e['id']})" for e in ents]
    for s in suggestions(g, focus=node, limit=3):
        if s.get("a") == node or s.get("b") == node:
            lines.append("Might connect: " + s["text"])
    return "\n".join(lines)


def _t_connections(args, ctx):
    ss = suggestions()
    return "\n".join("- " + s["text"] for s in ss) if ss else "Nothing stands out yet; the network grows as you talk."


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    g = build()
    node = req.query.get("node")
    if node:
        if node not in g["nodes"]:
            raise HTTPError(404, "no such node")
        x = dict(g["nodes"][node], months=sorted(g["nodes"][node]["months"]))
        links = [{"id": n, "label": g["nodes"][n]["label"], "kind": g["nodes"][n]["kind"], "n": ed["n"], "last": ed["last"]}
                 for n, ed in sorted(neighbors(g, node).items(), key=lambda kv: -kv[1]["w"])]
        return respond_json(start, {"node": x, "links": links, "entries": [e for e in g["entries"] if node in e["nodes"]][:30],
                                    "suggestions": [s for s in suggestions(g, focus=node) if node in (s.get("a"), s.get("b"))]})
    nodes = sorted(g["nodes"].values(), key=lambda x: -x["count"])[:120]
    keep = {x["id"] for x in nodes}
    return respond_json(start, {"nodes": [dict(x, months=sorted(x["months"])) for x in nodes],
                                "edges": [{"a": e["a"], "b": e["b"], "w": round(e["w"], 3), "n": e["n"], "last": e["last"]}
                                          for e in g["edges"].values() if e["a"] in keep and e["b"] in keep],
                                "suggestions": suggestions(g), "timeline": g["entries"][:40]})


_S = {"type": "string"}
_L = {"type": "array", "items": _S}
TOOLS = [
    {"name": "network_note", "risk": "write", "run": _t_note,
     "description": ("Add to the user's network (their map of projects, people, places, decisions and experiences): when they tell you "
                     "a decision they made, something they did or that happened, or how someone relates to them. kind: decision, "
                     "experience, info or relationship; when: YYYY-MM-DD it happened. Example: {\"kind\": \"decision\", \"title\": "
                     "\"Chose to rent in Little Valley instead of buying\", \"when\": \"2026-11-20\", \"people\": [\"Ana\"], "
                     "\"projects\": [\"Move to St. George\"], \"places\": [\"Little Valley\"], \"topics\": [\"housing\"]}."),
     "params": {"type": "object", "properties": {"kind": _S, "title": _S, "body": _S, "when": _S, "people": _L, "projects": _L, "places": _L, "topics": _L},
                "required": ["kind", "title"]}},
    {"name": "network_look", "risk": "read", "run": _t_look,
     "description": "Everything the network knows about a person, project, place or topic: what it's linked to, a dated timeline, and connections it might have. Check it before answering about someone or something from the user's life.",
     "params": {"type": "object", "properties": {"name": _S}, "required": ["name"]}},
    {"name": "network_connections", "risk": "read", "run": _t_connections,
     "description": "Connections in the user's life they might have missed: things that share links but never came up together, things that keep recurring, projects gone quiet.",
     "params": {"type": "object", "properties": {}}},
]
RELEVANT = r"\b(decid|decision|remember|last (time|year|month)|when did|who is|connect|related|pattern|again|history|timeline|network|met|went|happened)\w*"
ROUTES = {"/api/network": route}
