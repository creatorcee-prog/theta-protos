"""Shop: one list of things worth buying, kept by Theta and its agents, ready for the user to order.

Two kinds of items:
    pick         something an agent decided is a good choice (a comparison's winner, a price that dropped under the
                 user's target, a suggestion with a reason), with its price and store link when known
    ingredient   what a meal Theta planned needs, grouped by meal, so every planned meal can be ordered at once

Kept in setting "shop": [{id, kind, title, qty, why, by, price, was, prices, image, url, store, meal, t, have, n, cart}], at
most MAX, newest last. n is how many (1 unless the user changes it); cart is whether it's in the cart (new items are);
prices is [{store, price}] when an agent compared stores; was is the price before a drop. The page (web/features/shop.js,
owner Dec 2: a storefront and a cart) gets each item's aisle, its price as a number and its picture (the product page's
share image, through the image proxy in server/ogimage.py), and the price watches as a shelf.
Nothing is bought here: ordering goes through the chat ("order these from Instacart"), where Theta fills the cart in
its browser and checkout waits for the user's yes (server/approvals.py), like any purchase.

Tools: shop_add {items: [{title, qty?, why?, price?, was?, prices?, url?}], meal?, kind?}, shop_list, shop_remove {ids|meal}.
compare_products (server/projects.py) adds its pick and a price watch (server/watches.py) adds a deal on its own.

    GET    /api/shop                {items, stores, watching}
    POST   /api/shop {id, have}     mark one as already had (or not); {id, n} how many; {id, cart} in the cart or not;
                                    {meal, cart} a whole meal in or out; {order: store, ids?} the chat message that orders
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
            prices = [{"store": str(p.get("store") or "")[:30], "price": price_num(p.get("price"))}
                      for p in (e.get("prices") or []) if isinstance(p, dict) and price_num(p.get("price")) is not None][:6]
            img = str(e.get("image") or "")
            it = {"kind": kind, "title": title, "qty": str(e.get("qty") or "")[:30], "why": str(e.get("why") or "")[:200], "by": by,
                  "price": str(e.get("price") or "")[:20], "was": str(e.get("was") or "")[:20], "prices": prices,
                  "image": img if img.startswith("https://") else "",
                  "url": url if url.startswith("https://") else "", "store": str(e.get("store") or "")[:40],
                  "meal": meal, "t": int(now), "have": False, "n": 1, "cart": True}
            same = next((x for x in xs if x["title"].lower() == title.lower() and x.get("meal", "") == meal), None)
            if same:
                same.update({k: v for k, v in it.items() if v not in ("", None, []) and k not in ("have", "title", "n", "cart")})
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


def update(iid="", meal="", n=None, cart=None):
    """How many of one item, or whether it (or a whole meal) is in the cart."""
    with _lock:
        xs = items()
        for x in xs:
            if (iid and x["id"] == str(iid)) or (meal and x.get("meal", "").lower() == str(meal).lower()):
                if n is not None:
                    x["n"] = max(1, min(99, int(n)))
                if cart is not None:
                    x["cart"] = bool(cart)
        _save(xs)


def price_num(v):
    """$1,299.99 / "348" / 34.5 -> a number, or None."""
    if isinstance(v, (int, float)):
        return float(v) if v >= 0 else None
    m = re.search(r"\d[\d,]*(?:\.\d+)?", str(v or ""))
    return float(m.group(0).replace(",", "")) if m else None


# the aisle an ingredient is in, from its name (first match wins, so "frozen broccoli" is Frozen); picks are "Picked for you"
AISLES = [("Frozen", r"\b(frozen|ice cream)"),
          ("Produce", r"\b(apple|avocado|banana|berr|lime|lemon|onion|garlic|ginger|tomato(?!es? (sauce|paste))|potato|lettuce|spinach|kale|cilantro|parsley|basil|pepper(s)?\b(?! flakes)|carrot|celery|cucumber|zucchini|mushroom|broccoli|cabbage|corn on|herb|scallion|fruit|vegetable|squash|jalape)"),
          ("Meat & seafood", r"\b(chicken|beef|pork|steak|turkey|lamb|bacon|sausage|ham|salmon|shrimp|fish|tuna|cod|ground)"),
          ("Dairy & eggs", r"\b(milk|cheese|yogurt|butter|cream|egg|sour cream|parmesan|mozzarella|cheddar|ghee)"),
          ("Bakery", r"\b(bread|tortilla|bun|bagel|pita|naan|roll|croissant)"),
          ("Drinks", r"\b(juice|soda|coffee|tea|water|wine|beer)"),
          ("Pantry", r".")]


def aisle(x):
    if x.get("kind") != "ingredient":
        return "Picked for you"
    t = x.get("title", "").lower()
    return next(a for a, rx in AISLES if re.search(rx, t))


def view(xs=None):
    """The list as the page draws it: aisles, numbers, pictures (through the image proxy), and the price watches."""
    xs = items() if xs is None else xs
    out, want = [], []
    try:
        from . import ogimage
        cache = db.get_setting("og_cache") or {}
    except Exception:  # noqa: BLE001
        ogimage, cache = None, {}
    for x in xs:
        y = dict(x, n=x.get("n") or 1, cart=x.get("cart", True), aisle=aisle(x), price_n=price_num(x.get("price")), was_n=price_num(x.get("was")))
        img = x.get("image") or (cache.get(x["url"]) or [""])[0] if x.get("url") else x.get("image") or ""
        if not img and x.get("url") and x["url"] not in cache:
            want.append(x["url"])
        y["img"] = ogimage.proxied(img) if ogimage and img else ""
        out.append(y)
    if want and ogimage:
        ogimage.warm(want[:12])   # pictures arrive on the next load; the page never waits for a store's site
    watching = []
    try:
        from . import watches
        for w in watches.watches():
            if w.get("kind") == "price":
                watching.append({"id": w.get("id"), "title": w.get("subject"), "url": w.get("url"), "below": w.get("below"),
                                 "last": w.get("last"), "t": w.get("t")})
    except Exception:  # noqa: BLE001
        pass
    return {"items": out, "stores": [{"key": k, "name": n} for k, n, _ in STORES], "watching": watching}


def order_text(store, xs):
    """The chat message that orders a list: Theta fills the cart; checkout waits for the user's yes."""
    name = next((n for k, n, _ in STORES if k == store), store or "a store")
    lines = [f"- {x['title']}" + (f" ({x['qty']})" if x.get("qty") else "") + (f" x{x['n']}" if (x.get("n") or 1) > 1 else "") for x in xs]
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
            xs = [x for x in items() if x["id"] in ids] if ids else [x for x in items() if not x.get("have") and x.get("cart", True)]
            if not xs:
                raise HTTPError(400, "The cart is empty.")
            return respond_json(start, {"text": order_text(str(b.get("order") or ""), xs)})
        if "have" in b:
            set_have(b.get("id"), b.get("have"))
        if "n" in b or "cart" in b:
            try:
                n = int(b["n"]) if b.get("n") is not None else None
            except (TypeError, ValueError):
                raise HTTPError(400, "n is a number")
            update(b.get("id") or "", b.get("meal") or "", n, b["cart"] if "cart" in b else None)
    elif req.method == "DELETE":
        remove([req.query.get("id")] if req.query.get("id") else [], req.query.get("meal") or "", req.query.get("have") == "1")
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, view())


_S = {"type": "string"}
TOOLS = [
    {"name": "shop_add", "risk": "write", "run": _t_add,
     "description": ("Put things on the user's Shop list (Home > Shop) so they can order them in one go. Use it for a product you'd "
                     "pick for them (why = one line, with price and link when you have them), and for every ingredient of a meal "
                     "you plan (meal = the dish; qty = how much). When you compared stores, add prices: [{store, price}] and was (the "
                     "price before a drop). It buys nothing. Example: {\"meal\": \"Chicken tikka masala\", "
                     "\"items\": [{\"title\": \"Chicken thighs\", \"qty\": \"2 lb\"}, {\"title\": \"Garam masala\"}]}."),
     "params": {"type": "object", "properties": {"items": {"type": "array", "items": {"type": "object"}}, "meal": _S, "kind": _S}, "required": ["items"]}},
    {"name": "shop_list", "risk": "read", "run": _t_list, "description": "The user's Shop list: picks and each planned meal's ingredients.",
     "params": {"type": "object", "properties": {}}},
    {"name": "shop_remove", "risk": "write", "run": _t_remove, "description": "Take items off the Shop list: by ids, a whole meal, or had=true for everything they already have.",
     "params": {"type": "object", "properties": {"ids": {"type": "array", "items": _S}, "meal": _S, "had": {"type": "boolean"}}}},
]
RELEVANT = r"\b(buy|order|shop|shopping|grocer|ingredient|recipe|meal|dinner|cook|cart|instacart|walmart|amazon|target|list)\b"
ROUTES = {"/api/shop": route}
