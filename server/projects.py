"""Research projects: a workspace for something bigger than one reply (a trip, a purchase, a job hunt, a question to
dig into), and product comparisons, which are a project with one worker per product.

    project_start {title, goal, parts?}   a workspace; each part goes to its own background worker at once
    project_note {project, text}          add a note (a decision, a constraint, something the user said)
    project_read {project}                the goal, notes, each worker's state and everything filed for it
    project_list
    compare_products {items, criteria?, budget?}   one worker per product (price with a store link, the criteria,
                                          pros and cons, what reviews agree on); when they're all done Theta posts one
                                          comparison table and its pick

Workers file what they find under the tag "project-<id>" (server/trails.py), so any agent can find it later and the
project reads it back. Projects live in setting "projects" (at most MAX). GET /api/projects lists them for the app.
A compare's merge is one quick DeepSeek call, from the workers' budget.
"""
import json
import re
import secrets
import threading
import time

from . import db
from .tools import ToolError

MAX = 40
_lock = threading.Lock()


def projects():
    v = db.get_setting("projects")
    return v if isinstance(v, list) else []


def _save(ps):
    db.set_setting("projects", ps[:MAX])


def get(pid):
    pid = str(pid or "").strip().lower()
    for p in projects():
        if p["id"] == pid or p["title"].lower() == pid:
            return p
    for p in projects():
        if pid and pid in p["title"].lower():
            return p
    return None


def _update(p):
    with _lock:
        ps = projects()
        for i, x in enumerate(ps):
            if x["id"] == p["id"]:
                ps[i] = p
        _save(ps)


def create(title, goal, kind="research", bot="theta", now=None):
    now = time.time() if now is None else now
    title = re.sub(r"\s+", " ", str(title or "")).strip()[:80]
    if not title:
        raise ToolError("title is empty")
    p = {"id": secrets.token_hex(3), "title": title, "goal": str(goal or "")[:1500], "kind": kind, "bot": bot, "t": now,
         "notes": [], "jobs": [], "state": "open", "merged": False}
    with _lock:
        _save([p] + projects())
    return p


def _start_parts(p, parts, how):
    from . import workers
    started, failed = [], []
    for part in parts:
        goal = how(part)
        try:
            j = workers.start(p["bot"], f"{p['title']}: {part}"[:80], goal, tags=[f"project-{p['id']}"])
            p["jobs"].append(j["id"])
            started.append(part)
        except Exception as e:  # noqa: BLE001  the budget or the running limit: say which parts are waiting
            failed.append(f"{part} ({str(e)[:80]})")
    _update(p)
    return started, failed


def _findings(p, limit=20):
    from . import trails
    return trails.search(tags=[f"project-{p['id']}"], limit=limit)


def _job_states(p):
    from . import workers
    by = {j["id"]: j for j in workers._jobs()}
    return [by[i] for i in p["jobs"] if i in by]


# ---------------------------------------------------------------- the compare merge


def _merge(p, now=None):
    """All of a compare's workers are done: one table and a pick, posted in the chat."""
    from . import models, subagents
    jobs = _job_states(p)
    results = []
    for j in jobs:
        m = db.get_message(j.get("message")) if j.get("message") else None
        results.append(f"## {j['title']}\n{(m or {}).get('text', '(no result)')[:2500]}")
    prompt = (f"Compare these products for the user. What matters to them: {p['goal'][:600]}\n\n" + "\n\n".join(results) +
              "\n\nAnswer with JSON only: {\"columns\": [\"\", \"Price\", ...3-5 more short criteria], \"rows\": [[product, price, ...]], "
              "\"pick\": \"one or two sentences: which one and why\", \"pick_item\": \"the product you'd pick, exactly as named above\"}. Cells under 40 characters; unknown is \"?\".")
    provider, model = "deepseek", models.default_model("deepseek")
    r = models.call(provider, model, [{"role": "user", "content": prompt}], max_tokens=900)
    try:
        subagents._spend(models.cost(model, r.get("usage") or {}, provider), time.time())
    except Exception:  # noqa: BLE001
        pass
    text = str(r.get("text") or "")
    m = re.search(r"\{.*\}", text, re.S)
    data = json.loads(m.group(0)) if m else {}
    card = {"type": "table", "title": p["title"], "columns": data.get("columns") or ["", "Notes"], "rows": data.get("rows") or [],
            "caption": "From one worker per product; details in the project."}
    from . import cards
    try:  # the same checks a table card from the model gets (server/cards.py)
        card = dict(cards._table(card), type="table")
    except Exception:  # noqa: BLE001
        pass
    pick = str(data.get("pick") or "Here's how they compare.")
    msg = db.add_message(p["bot"], "assistant", f"**{p['title']}**: {pick}", {"proactive": True, "source": "project", "project": p["id"], "cards": [card]})
    item = str(data.get("pick_item") or "").strip()
    if item:  # the winner goes on the Shop list (server/shop.py), with its price from the table when it's there
        try:
            from . import shop
            row = next((r for r in data.get("rows") or [] if r and str(r[0]).lower() in item.lower() or item.lower() in str(r[0]).lower()), None)
            shop.add([{"title": item, "why": pick[:200], "price": str(row[1]) if row and len(row) > 1 and row[1] != "?" else ""}], "pick", by=p["bot"])
        except Exception:  # noqa: BLE001
            pass
    p["merged"], p["state"] = True, "done"
    _update(p)
    try:
        from . import push
        push.notify("Theta", f"{p['title']}: {pick}"[:240], f"/?m={msg['id']}")
    except Exception:  # noqa: BLE001
        pass
    return msg


def tick(now):
    """A compare whose workers have all finished gets merged (once), in the background."""
    for p in projects():
        if p["kind"] != "compare" or p.get("merged") or not p["jobs"]:
            continue
        states = [j.get("state") for j in _job_states(p)]
        if len(states) == len(p["jobs"]) and all(s in ("done", "failed", "stopped") for s in states):
            p["merged"] = True  # claimed before the thread starts, so a slow merge isn't started twice
            _update(p)
            threading.Thread(target=lambda q=p: _safe_merge(q), name="project-merge", daemon=True).start()
            break
    return []


def _safe_merge(p):
    try:
        _merge(p)
    except Exception as e:  # noqa: BLE001
        db.add_message(p["bot"], "assistant", f"The workers on **{p['title']}** finished, but I couldn't put the table together ({str(e)[:80]}). Ask me to and I'll do it.",
                       {"proactive": True, "source": "project", "project": p["id"]})


# ---------------------------------------------------------------- tools


def _t_start(args, ctx):
    bot = (ctx or {}).get("bot") or "theta"
    p = create(args.get("title"), args.get("goal"), "research", bot)
    parts = [str(x).strip()[:200] for x in (args.get("parts") or []) if str(x).strip()][:5]
    out = f"Project {p['title']} (id={p['id']}) is open."
    if parts:
        started, failed = _start_parts(p, parts, lambda part: (f"Research project \"{p['title']}\". The whole goal: {p['goal']}\n"
                                                               f"Your part: {part}. Search what's filed first (trail_search). "
                                                               "File what you find with file_away, with how you found it."))
        out += f" Workers on: {', '.join(started) or 'none'}." + (f" Not started: {'; '.join(failed)}." if failed else "")
    return out


def _t_note(args, ctx):
    p = get(args.get("project"))
    if not p:
        raise ToolError("no such project (project_list)")
    p["notes"].append({"t": time.time(), "text": str(args.get("text") or "")[:1000]})
    p["notes"] = p["notes"][-50:]
    _update(p)
    return f"Noted in {p['title']}."


def _t_read(args, ctx):
    p = get(args.get("project"))
    if not p:
        raise ToolError("no such project (project_list)")
    lines = [f"# {p['title']} ({p['kind']}, {p['state']})", f"Goal: {p['goal']}"]
    if p["notes"]:
        lines.append("Notes:\n" + "\n".join(f"- {n['text']}" for n in p["notes"][-15:]))
    js = _job_states(p)
    if js:
        lines.append("Workers:\n" + "\n".join(f"- {j['address']} {j['title']}: {j['state']}" for j in js))
    fs = _findings(p)
    if fs:
        lines.append("Filed:\n" + "\n".join(f"- {e['title']} (by {e['author']}, id={e['id']})" for e in fs))
    return "\n".join(lines)


def _t_list(args, ctx):
    ps = projects()
    return "\n".join(f"- {p['id']}: {p['title']} ({p['kind']}, {p['state']}, {len(p['jobs'])} workers, {len(p['notes'])} notes)" for p in ps) or "No projects yet."


def _t_compare(args, ctx):
    bot = (ctx or {}).get("bot") or "theta"
    items = [str(x).strip()[:120] for x in (args.get("items") or []) if str(x).strip()]
    if not 2 <= len(items) <= 5:
        raise ToolError("compare 2 to 5 products (one worker each)")
    criteria = str(args.get("criteria") or "price, quality, what reviews agree on")[:300]
    budget = f" Budget: {args['budget']}." if args.get("budget") else ""
    p = create(args.get("title") or "Compare " + ", ".join(items)[:60], f"Criteria: {criteria}.{budget}", "compare", bot)
    started, failed = _start_parts(p, items, lambda it: (
        f"Product comparison \"{p['title']}\". Research ONE product: {it}. Find: the best current price with the store and a link; "
        f"{criteria}; real pros and cons; what reviews agree on.{budget} Check trail_search first. Be brief and factual; "
        "file what you find with file_away."))
    return (f"Comparing {len(started)} product{'s' if len(started) != 1 else ''} (project {p['id']}), one worker each; I'll post one "
            "table with my pick when they're done." + (f" Not started: {'; '.join(failed)}." if failed else ""))


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    out = []
    for p in projects():
        js = _job_states(p)
        out.append({"id": p["id"], "title": p["title"], "kind": p["kind"], "state": p["state"], "goal": p["goal"], "t": p["t"],
                    "notes": p["notes"][-10:], "jobs": [{"title": j["title"], "state": j["state"], "address": j["address"]} for j in js],
                    "files": [{"id": e["id"], "title": e["title"], "author": e["author"]} for e in _findings(p, 12)]})
    return respond_json(start, {"projects": out})


_S = {"type": "string"}
TOOLS = [
    {"name": "project_start", "risk": "write", "run": _t_start,
     "description": ("Open a research project for something bigger than one reply (a trip, a big purchase, a job hunt, a question to dig "
                     "into). parts: up to 5 pieces, each goes to its own background worker now. Findings are filed under the project."),
     "params": {"type": "object", "properties": {"title": _S, "goal": _S, "parts": {"type": "array", "items": _S}}, "required": ["title", "goal"]}},
    {"name": "project_note", "risk": "write", "run": _t_note, "description": "Add a note to a project (a decision, a constraint, what the user said).",
     "params": {"type": "object", "properties": {"project": _S, "text": _S}, "required": ["project", "text"]}},
    {"name": "project_read", "risk": "read", "run": _t_read, "description": "A project's goal, notes, workers and everything filed for it.",
     "params": {"type": "object", "properties": {"project": _S}, "required": ["project"]}},
    {"name": "project_list", "risk": "read", "run": _t_list, "description": "The user's research projects.",
     "params": {"type": "object", "properties": {}}},
    {"name": "compare_products", "risk": "write", "run": _t_compare,
     "description": ("Compare 2-5 products: one background worker per product, then one table and a pick, posted when they're all done. "
                     "Example: {\"items\": [\"Sony WH-1000XM6\", \"Bose QC Ultra\", \"AirPods Max\"], \"criteria\": \"noise canceling, comfort, battery\", \"budget\": \"under $400\"}."),
     "params": {"type": "object", "properties": {"items": {"type": "array", "items": _S}, "criteria": _S, "budget": _S, "title": _S}, "required": ["items"]}},
]
RELEVANT = r"\b(compare|comparison|versus|vs\.?|which (one|is better)|project|research|plan (a|my)|dig into|look into)\b"
ROUTES = {"/api/projects": route}
