"""Shop: one list of things worth buying, kept by Theta and its agents, ready for the user to order.

Two kinds of items:
    pick         something an agent decided is a good choice (a comparison's winner, a price that dropped under the
                 user's target, a suggestion with a reason), with its price and store link when known
    ingredient   what a meal Theta planned needs, grouped by meal, so every planned meal can be ordered at once

Kept in setting "shop": [{id, kind, title, qty, why, by, price, url, store, meal, t, have}], at most MAX, newest last.
Nothing is bought here: ordering goes through the chat ("order these from Instacart"), where Theta fills the cart in
its browser and checkout waits for the user's yes (server/approvals.py), like any purchase.

Tools: shop_add {items: [{title, qty?, why?, price?, url?}], meal?, kind?}, shop_list, shop_remove {ids|meal}.
compare_products (server/projects.py) adds its pick and a price watch (server/watches.py) adds a deal on its own.

    GET    /api/shop                {items, stores}
    POST   /api/shop {id, have}     mark one as already had (or not)
    DELETE /api/shop?id=...|meal=...|have=1
"""
import re
import secrets
import threading
import time
import urllib.parse

from . import db
from .tools import ToolError

MAX = 120
_lock = threading.Lock()
# where an order can go: (key, name, search URL for one item)
STORES = [("instacart", "Instacart", "https://www.instacart.com/store/s?k={q}"), ("walmart", "Walmart", "https://www.walmart.com/search?q={q}"),
          ("amazon", "Amazon", "https://www.amazon.com/s?k={q}"), ("target", "Target", "https://www.target.com/s?searchTerm={q}")]


def items():
    v = db.get_setting("shop")
    return [i for i in v if isinstance(i, dict) and i.get("id")] if isinstance(v, list) else []


def _save(xs):
    db.set_setting("shop", xs[-MAX:])


def search_url(store, title):
    for k, _, u in STORES:
        if k == store:
            return u.format(q=urllib.parse.quote_plus(title))
    return ""


def add(entries, kind="pick", meal="", by="theta", now=None):
    """Adds items; one already on the list (same title, same meal) is updated instead of doubled. Returns the added."""
    now = time.time() if now is None else now
    kind = "ingredient" if str(kind) == "ingredient" or meal else "pick"
    meal = re.sub(r"\s+", " ", str(meal or "")).strip()[:60]
    out = []
    with _lock:
        xs = items()
        for e in entries or []:
            e = e if isinstance(e, dict) else {"title": e}
            title = re.sub(r"\s+", " ", str(e.get("title") or "")).strip()[:100]
            if not title:
                continue
            url = str(e.get("url") or "")
            it = {"kind": kind, "title": title, "qty": str(e.get("qty") or "")[:30], "why": str(e.get("why") or "")[:200], "by": by,
                  "price": str(e.get("price") or "")[:20], "url": url if url.startswith("https://") else "", "store": str(e.get("store") or "")[:40],
                  "meal": meal, "t": int(now), "have": False}
            same = next((x for x in xs if x["title"].lower() == title.lower() and x.get("meal", "") == meal), None)
            if same:
                same.update({k: v for k, v in it.items() if v not in ("", None) and k not in ("have", "title")})
                out.append(same)
            else:
                it["id"] = secrets.token_hex(3)
                xs.append(it)
                out.append(it)
        _save(xs)
    return out


def remove(ids=(), meal="", had=False):
    ids = {str(i) for i in ids or ()}
    with _lock:
        xs = items()
        keep = [x for x in xs if not (x["id"] in ids or (meal and x.get("meal", "").lower() == str(meal).lower()) or (had and x.get("have")))]
        _save(keep)
    return len(xs) - len(keep)


def set_have(iid, have):
    with _lock:
        xs = items()
        for x in xs:
            if x["id"] == str(iid):
                x["have"] = bool(have)
        _save(xs)


def order_text(store, xs):
    """The chat message that orders a list: Theta fills the cart; checkout waits for the user's yes."""
    name = next((n for k, n, _ in STORES if k == store), store or "a store")
    lines = [f"- {x['title']}" + (f" ({x['qty']})" if x.get("qty") else "") for x in xs]
    return (f"Order these from {name}. Fill the cart in your browser, show me the total, and wait for my OK before "
            f"checkout:\n" + "\n".join(lines))


# ---------------------------------------------------------------- tools

def _t_add(args, ctx):
    entries = args.get("items") or []
    if not isinstance(entries, list) or not entries:
        raise ToolError("items is a list like [{\"title\": \"Basmati rice\", \"qty\": \"2 lb\"}]")
    got = add(entries, args.get("kind") or "pick", args.get("meal") or "", (ctx or {}).get("bot") or "theta")
    where = f" for {args['meal']}" if args.get("meal") else ""
    return f"Added {len(got)} to the Shop list{where} (Home > Shop). The user orders from there, or asks you to."


def _t_list(args, ctx):
    xs = items()
    if not xs:
        return "The Shop list is empty."
    picks = [x for x in xs if x["kind"] == "pick"]
    meals = {}
    for x in xs:
        if x["kind"] == "ingredient":
            meals.setdefault(x.get("meal") or "Other", []).append(x)
    out = []
    if picks:
        out.append("Picks:\n" + "\n".join(f"- {x['id']}: {x['title']}" + (f" {x['price']}" if x["price"] else "") + (f" — {x['why']}" if x["why"] else "")
                                          + (" (have it)" if x.get("have") else "") for x in picks))
    for m, ys in meals.items():
        out.append(f"{m}:\n" + "\n".join(f"- {x['id']}: {x['title']}" + (f" ({x['qty']})" if x["qty"] else "") + (" (have it)" if x.get("have") else "") for x in ys))
    return "\n".join(out)


def _t_remove(args, ctx):
    n = remove(args.get("ids") or [], args.get("meal") or "", bool(args.get("had")))
    return f"Removed {n}." if n else "Nothing matched (shop_list shows the ids)."


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method == "POST":
        b = req.json() or {}
        if "order" in b:  # the message to send in the chat for an order (built here, so the wording is one place)
            ids = set(b.get("ids") or [])
            xs = [x for x in items() if x["id"] in ids] if ids else [x for x in items() if not x.get("have")]
            return respond_json(start, {"text": order_text(str(b.get("order") or ""), xs)})
        set_have(b.get("id"), b.get("have"))
    elif req.method == "DELETE":
        remove([req.query.get("id")] if req.query.get("id") else [], req.query.get("meal") or "", req.query.get("have") == "1")
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, {"items": items(), "stores": [{"key": k, "name": n} for k, n, _ in STORES]})


_S = {"type": "string"}
TOOLS = [
    {"name": "shop_add", "risk": "write", "run": _t_add,
     "description": ("Put things on the user's Shop list (Home > Shop) so they can order them in one go. Use it for a product you'd "
                     "pick for them (why = one line, with price and link when you have them), and for every ingredient of a meal "
                     "you plan (meal = the dish; qty = how much). It buys nothing. Example: {\"meal\": \"Chicken tikka masala\", "
                     "\"items\": [{\"title\": \"Chicken thighs\", \"qty\": \"2 lb\"}, {\"title\": \"Garam masala\"}]}."),
     "params": {"type": "object", "properties": {"items": {"type": "array", "items": {"type": "object"}}, "meal": _S, "kind": _S}, "required": ["items"]}},
    {"name": "shop_list", "risk": "read", "run": _t_list, "description": "The user's Shop list: picks and each planned meal's ingredients.",
     "params": {"type": "object", "properties": {}}},
    {"name": "shop_remove", "risk": "write", "run": _t_remove, "description": "Take items off the Shop list: by ids, a whole meal, or had=true for everything they already have.",
     "params": {"type": "object", "properties": {"ids": {"type": "array", "items": _S}, "meal": _S, "had": {"type": "boolean"}}}},
]
RELEVANT = r"\b(buy|order|shop|shopping|grocer|ingredient|recipe|meal|dinner|cook|cart|instacart|walmart|amazon|target|list)\b"
ROUTES = {"/api/shop": route}
