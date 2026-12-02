"""Watches: Theta keeps an eye on things and speaks up only when something changed.

    news   a subject in the news (Google News' public RSS search): new headlines since the last look
    topic  the same feed for anything (a band, a law, a company, a game): new stories about it
    price  a product page: its price (read from the page's own structured data, no model), and a drop below a
           target (or any drop when there's none)

watch_add {kind, subject, url?, below?, every_hours?}, watch_list, watch_stop {id}. A check costs nothing from the
model budget: it reads a feed or a page. Only when something's new does Theta post: the headlines (each with its
picture through Home's image proxy) or "now $79, down from $95", put on Home as a find and pushed. Watches are kept
in setting "watches" (at most MAX). The tick runs at most one due watch per minute, in a background thread.
"""
import html
import json
import re
import secrets
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from . import db
from .tools import ToolError

MAX, KEEP_SEEN = 30, 60
_lock = threading.Lock()
_busy = threading.Lock()
UA = "Mozilla/5.0 (compatible; Theta/1.0; personal assistant)"


def watches():
    v = db.get_setting("watches")
    return v if isinstance(v, list) else []


def _save(ws):
    db.set_setting("watches", ws[:MAX])


def add(kind, subject, url="", below=None, every_hours=None, bot="theta", now=None):
    now = time.time() if now is None else now
    kind = str(kind or "").lower()
    if kind not in ("news", "topic", "price"):
        raise ToolError("kind must be news, topic or price")
    subject = re.sub(r"\s+", " ", str(subject or "")).strip()[:120]
    if not subject:
        raise ToolError("subject is empty: what should Theta watch?")
    if kind == "price":
        if not str(url or "").startswith("https://"):
            raise ToolError("a price watch needs the product page's https link (find it first)")
    every = float(every_hours or (6 if kind == "price" else 3))
    w = {"id": secrets.token_hex(4), "kind": kind, "subject": subject, "url": url or "", "below": float(below) if below else None,
         "every": max(1.0, min(72.0, every)), "bot": bot, "t": now, "next": now, "seen": [], "last_price": None, "on": True}
    with _lock:
        ws = watches()
        if len(ws) >= MAX:
            raise ToolError(f"that's {MAX} watches; stop one first (watch_list)")
        ws.insert(0, w)
        _save(ws)
    return w


def stop(wid):
    with _lock:
        ws = watches()
        keep = [w for w in ws if w["id"] != str(wid)]
        _save(keep)
    return len(keep) != len(ws)


# ---------------------------------------------------------------- reading


def _get(url, limit=1_500_000):
    from . import ogimage
    if not ogimage._safe(url):
        raise ToolError("that address isn't public")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html,application/xml;q=0.9,*/*;q=0.8"})
    with urllib.request.urlopen(req, timeout=12) as r:
        return r.read(limit).decode("utf-8", "replace")


def headlines(subject):
    """[{title, url, source, t}] from Google News' RSS search, newest first."""
    q = urllib.parse.quote(subject)
    xml = _get(f"https://news.google.com/rss/search?q={q}&hl=en-US&gl=US&ceid=US:en")
    out = []
    for it in ET.fromstring(xml).iter("item"):
        title = html.unescape((it.findtext("title") or "").strip())
        src = (it.find("source").text or "") if it.find("source") is not None else ""
        if src and title.endswith(" - " + src):
            title = title[: -len(src) - 3]
        out.append({"title": title[:200], "url": (it.findtext("link") or "").strip(), "source": src, "t": it.findtext("pubDate") or ""})
    return [o for o in out if o["title"] and o["url"].startswith("https://")]


def price_of(page):
    """The page's own price: JSON-LD offers.price, then product/og price meta, then itemprop=price. None if none."""
    for block in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', page, re.S | re.I):
        try:
            data = json.loads(block.strip())
        except ValueError:
            continue
        stack = [data]
        while stack:
            d = stack.pop()
            if isinstance(d, list):
                stack.extend(d)
            elif isinstance(d, dict):
                offers = d.get("offers")
                for o in (offers if isinstance(offers, list) else [offers] if isinstance(offers, dict) else []):
                    p = o.get("price") or o.get("lowPrice")
                    if p not in (None, ""):
                        try:
                            return float(str(p).replace(",", ""))
                        except ValueError:
                            pass
                stack.extend(v for v in d.values() if isinstance(v, (dict, list)))
    for pat in (r'<meta[^>]+(?:property|name)=["\'](?:product:price:amount|og:price:amount)["\'][^>]+content=["\']([\d.,]+)',
                r'<meta[^>]+content=["\']([\d.,]+)["\'][^>]+(?:property|name)=["\'](?:product:price:amount|og:price:amount)',
                r'itemprop=["\']price["\'][^>]+content=["\']([\d.,]+)'):
        m = re.search(pat, page, re.I)
        if m:
            try:
                return float(m.group(1).replace(",", ""))
            except ValueError:
                pass
    return None


# ---------------------------------------------------------------- one check


def _post(w, text, finds=(), now=None):
    msg = db.add_message(w.get("bot") or "theta", "assistant", text, {"proactive": True, "source": "watch", "watch": w["id"]})
    try:
        from . import home
        for f in finds:
            home.post(f, now)
    except Exception:  # noqa: BLE001
        pass
    return msg


def check(w, now=None):
    """Look once; returns the message posted, or None (nothing new). Updates the watch in place."""
    now = time.time() if now is None else now
    w["next"] = now + w["every"] * 3600
    w["checked"] = now
    if w["kind"] in ("news", "topic"):
        items = headlines(w["subject"])
        seen = set(w.get("seen") or [])
        new = [i for i in items if i["url"] not in seen][:5]
        w["seen"] = ([i["url"] for i in items] + list(seen))[:KEEP_SEEN]
        if not seen or not new:  # the first look only learns what's already out
            return None
        lines = "\n".join(f"- **{i['title']}** ({i['source'] or 'news'}) {i['url']}" for i in new)
        return _post(w, f"New on *{w['subject']}*:\n{lines}",
                     [{"kind": "news", "title": i["title"], "url": i["url"], "source": i["source"]} for i in new[:2]], now)
    page = _get(w["url"])
    p = price_of(page)
    if p is None:
        w["error"] = "couldn't read a price on that page"
        return None
    w.pop("error", None)
    last, w["last_price"] = w.get("last_price"), p
    if last is None:
        return None
    hit = (w.get("below") and p <= w["below"] < last) or (not w.get("below") and p < last)
    if not hit:
        return None
    try:  # a price worth acting on goes on the Shop list (server/shop.py)
        from . import shop
        shop.add([{"title": w["subject"], "why": f"Down to ${p:,.2f} from ${last:,.2f}", "price": f"${p:,.2f}", "was": f"${last:,.2f}", "url": w["url"]}], "pick", by=w.get("bot") or "theta")
    except Exception:  # noqa: BLE001
        pass
    text = f"**{w['subject']}** is now **${p:,.2f}**, down from ${last:,.2f}" + (f" (under your ${w['below']:,.0f})" if w.get("below") else "") + f". {w['url']}"
    return _post(w, text, [{"kind": "deal", "title": w["subject"], "url": w["url"], "price": f"${p:,.2f}", "source": urllib.parse.urlsplit(w["url"]).hostname or ""}], now)


def tick(now):
    """Run the most overdue watch (one per tick), in the background."""
    due = [w for w in watches() if w.get("on", True) and float(w.get("next") or 0) <= now]
    if not due or not _busy.acquire(blocking=False):
        return []
    w = min(due, key=lambda x: x.get("next") or 0)

    def go():
        try:
            check(w, now)
        except Exception as e:  # noqa: BLE001  a feed or page that's down: try again next time
            w["error"] = str(e)[:160]
            w["next"] = now + w["every"] * 3600
        finally:
            with _lock:
                ws = watches()
                for i, x in enumerate(ws):
                    if x["id"] == w["id"]:
                        ws[i] = w
                _save(ws)
            _busy.release()
    threading.Thread(target=go, name="watch", daemon=True).start()
    return []


# ---------------------------------------------------------------- tools


def _t_add(args, ctx):
    w = add(args.get("kind"), args.get("subject"), args.get("url"), args.get("below"), args.get("every_hours"), (ctx or {}).get("bot") or "theta")
    what = {"news": "the news about", "topic": "new stories about", "price": "the price of"}[w["kind"]]
    return (f"Watching {what} {w['subject']} every {w['every']:g} h (id={w['id']}). Theta says something only when it changes"
            + (f"; it'll tell you when it drops under ${w['below']:,.0f}" if w.get("below") else "") + ".")


def _t_list(args, ctx):
    ws = watches()
    if not ws:
        return "No watches yet."
    return "\n".join(f"- {w['id']}: {w['kind']} {w['subject']}" + (f" (${w['last_price']:,.2f}" + (f", alert under ${w['below']:,.0f}" if w.get('below') else "") + ")" if w.get("last_price") else "")
                     + (f" — {w['error']}" if w.get("error") else "") for w in ws)


def _t_stop(args, ctx):
    return "Stopped." if stop(args.get("id")) else "No watch with that id (watch_list)."


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method == "DELETE":
        stop(req.query.get("id"))
    elif req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, {"watches": [{k: w.get(k) for k in ("id", "kind", "subject", "url", "below", "every", "last_price", "checked", "error")}
                                            for w in watches()]})


_S = {"type": "string"}
TOOLS = [
    {"name": "watch_add", "risk": "write", "run": _t_add,
     "description": ("Keep an eye on something and tell the user only when it changes: kind news or topic (new stories about a subject) "
                     "or price (a product page's price; url required; below = alert under this price, otherwise any drop). "
                     "Costs nothing until something's new. Example: {\"kind\": \"price\", \"subject\": \"Sony WH-1000XM6\", "
                     "\"url\": \"https://...\", \"below\": 300}."),
     "params": {"type": "object", "properties": {"kind": _S, "subject": _S, "url": _S, "below": {"type": "number"},
                                                 "every_hours": {"type": "number"}}, "required": ["kind", "subject"]}},
    {"name": "watch_list", "risk": "read", "run": _t_list, "description": "The things Theta is watching (news, topics, prices).",
     "params": {"type": "object", "properties": {}}},
    {"name": "watch_stop", "risk": "write", "run": _t_stop, "description": "Stop a watch by its id.",
     "params": {"type": "object", "properties": {"id": _S}, "required": ["id"]}},
]
RELEVANT = r"\b(watch|monitor|track|keep an eye|let me know (if|when)|price drop|goes on sale|alert me|news about|follow)\b"
ROUTES = {"/api/watches": route}
