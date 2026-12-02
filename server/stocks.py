"""Stocks (owner, Dec 2; from theta-app's "Glass"): real quotes behind the stock card, a watchlist and holdings, a
heads-up on a big move, and a Sunday note on the week. Theta reports; it never trades or says buy or sell.

Quotes come from Yahoo Finance's chart endpoint (no key; the same one Vantage reads for its fear gauge), or from
Finnhub when FINNHUB_API_KEY is set (free at finnhub.io). The month of daily closes for the card's line always comes
from Yahoo. Quotes are cached a minute in memory.

Kept in setting "stocks": {"watch": ["AAPL", ...], "hold": {"VTI": 25.5}, "alerted": {"AAPL": "2026-12-02"},
"week_note": "2026-W48"}. MOVE_ALERT is the day's move, in percent, that is worth a message.

Tools: stock_quote {symbols}, stock_watch {add?, remove?, hold?: {SYM: shares}}.
    GET /api/stocks        {watch, hold, quotes}
"""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from . import db
from .tools import ToolError

UA = "Mozilla/5.0 (compatible; theta-protos/1.0; personal assistant)"
MOVE_ALERT = 5.0
BENCHMARK = "SPY"          # an S&P 500 fund, for the Sunday note
SYMBOL = re.compile(r"^\^?[A-Z0-9][A-Z0-9.\-=]{0,14}$")
_cache, _lock = {}, threading.Lock()


def _get(url, headers=None, timeout=15):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise ToolError("no such ticker") from None
        raise ToolError(f"the quote service answered {e.code}" + (" (check FINNHUB_API_KEY)" if e.code in (401, 403) and "finnhub" in url else "")) from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise ToolError(f"the quote service didn't answer ({type(e).__name__})") from None


def settings():
    v = db.get_setting("stocks")
    v = v if isinstance(v, dict) else {}
    v.setdefault("watch", [])
    v.setdefault("hold", {})
    return v


def _sym(s):
    s = str(s or "").strip().upper()
    if not SYMBOL.match(s):
        raise ToolError(f"{s or 'that'} isn't a ticker; use one like AAPL, BRK-B or ^GSPC")
    return s


def history(sym):
    """Yahoo: {name, currency, price, prev, closes (a month, oldest first), t}."""
    d = _get("https://query1.finance.yahoo.com/v8/finance/chart/%s?range=1mo&interval=1d" % urllib.parse.quote(sym))
    res = ((d.get("chart") or {}).get("result") or [None])[0]
    if not res:
        raise ToolError(f"no quote for {sym}")
    m = res.get("meta") or {}
    closes = [c for c in ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or [] if c is not None]
    price = m.get("regularMarketPrice") or (closes[-1] if closes else None)
    if price is None:
        raise ToolError(f"no price for {sym}")
    prev = closes[-2] if len(closes) > 1 else m.get("chartPreviousClose")
    return {"symbol": m.get("symbol") or sym, "name": m.get("longName") or m.get("shortName") or sym, "currency": m.get("currency") or "USD",
            "price": float(price), "prev": float(prev) if prev else None, "closes": [round(float(c), 4) for c in closes[-30:]],
            "t": m.get("regularMarketTime"), "src": "Yahoo Finance"}


def quote(sym, now=None):
    """A quote with its day change; Finnhub's price when there's a key, Yahoo's otherwise. Cached a minute."""
    sym, now = _sym(sym), now or time.time()
    with _lock:
        hit = _cache.get(sym)
        if hit and now - hit[0] < 60:
            return hit[1]
    q = history(sym)
    key = os.environ.get("FINNHUB_API_KEY", "").strip()
    if key:
        try:
            f = _get("https://finnhub.io/api/v1/quote?symbol=" + urllib.parse.quote(sym), {"X-Finnhub-Token": key})
            if f.get("c"):
                q.update(price=float(f["c"]), prev=float(f.get("pc") or q["prev"] or 0) or q["prev"], t=f.get("t") or q["t"], src="Finnhub")
        except ToolError:
            pass   # Yahoo's price stands
    q["change"] = round(q["price"] - q["prev"], 4) if q.get("prev") else None
    q["change_pct"] = round(100 * (q["price"] / q["prev"] - 1), 2) if q.get("prev") else None
    with _lock:
        _cache[sym] = (now, q)
    return q


def card(q):
    """The stock card (server/cards.py's "stock" type) for a quote."""
    when = time.strftime("%b %-d, %-I:%M %p", time.localtime(q["t"])) if q.get("t") else ""
    return {"symbol": q["symbol"], "name": q["name"][:60], "price": round(q["price"], 2), "change_pct": q.get("change_pct"),
            "change": round(q["change"], 2) if q.get("change") is not None else None, "currency": q["currency"],
            "points": q["closes"], "as_of": (when + " · " if when else "") + q["src"]}


def _line(q, shares=None):
    pct = q.get("change_pct")
    s = f"{q['symbol']} ({q['name']}): {q['price']:,.2f} {q['currency']}" + (f", {pct:+.2f}% today" if pct is not None else "")
    if len(q["closes"]) > 5:
        s += f", {100 * (q['price'] / q['closes'][0] - 1):+.1f}% over the month"
    if shares:
        s += f"; the user holds {shares:g} shares, worth {shares * q['price']:,.2f}"
    return s


# ---------------------------------------------------------------- tools
def _t_quote(args, ctx):
    syms = args.get("symbols") or ([args["symbol"]] if args.get("symbol") else [])
    if isinstance(syms, str):
        syms = re.split(r"[,\s]+", syms)
    syms = [s for s in syms if str(s).strip()][:6] or settings()["watch"][:6]
    if not syms:
        raise ToolError("say which tickers, e.g. {\"symbols\": [\"AAPL\", \"VTI\"]}")
    hold = settings()["hold"]
    out, cards_added = [], 0
    from . import cards
    for s in syms:
        try:
            q = quote(s)
        except ToolError as e:
            out.append(f"{str(s).upper()}: {e}")
            continue
        out.append(_line(q, hold.get(q["symbol"])))
        try:
            if cards.attach(ctx, cards.validate("stock", card(q))):
                cards_added += 1
        except Exception:  # noqa: BLE001  the text still answers
            pass
    tail = (" A stock card for each is attached, so keep the reply short." if cards_added else "")
    return "\n".join(out) + "\nSource: " + ("Finnhub and " if os.environ.get("FINNHUB_API_KEY") else "") + \
        "Yahoo Finance; prices can lag up to 15 minutes. Report; never tell the user to buy or sell." + tail


def _t_watch(args, ctx):
    with _lock:
        v = settings()
        for s in args.get("add") or []:
            s = _sym(s)
            if s not in v["watch"]:
                v["watch"].append(s)
        rm = {_sym(s) for s in args.get("remove") or []}
        v["watch"] = [s for s in v["watch"] if s not in rm][:30]
        for s in rm:
            v["hold"].pop(s, None)
        for s, n in (args.get("hold") or {}).items():
            s = _sym(s)
            try:
                n = float(n)
            except (TypeError, ValueError):
                raise ToolError(f"shares for {s} must be a number") from None
            if n > 0:
                v["hold"][s] = n
                if s not in v["watch"]:
                    v["watch"].append(s)
            else:
                v["hold"].pop(s, None)
        db.set_setting("stocks", v)
    return f"Watching: {', '.join(v['watch']) or 'nothing'}." + (
        " Holdings: " + ", ".join(f"{k} {n:g}" for k, n in v["hold"].items()) + "." if v["hold"] else "")


# ---------------------------------------------------------------- heads-ups
def _post(text, now):
    msg = db.add_message("theta", "assistant", text, {"proactive": True, "source": "stocks"})
    try:
        from . import push
        push.notify("Theta", text[:240], f"/?m={msg['id']}")
    except Exception:  # noqa: BLE001
        pass
    return msg


def tick(now):
    """After the US close on weekdays: a message for a move of MOVE_ALERT% or more (once a day per stock). On
    Sunday afternoon: the week for the holdings against the S&P 500. Quiet when nothing is watched."""
    v = settings()
    syms = list(dict.fromkeys(list(v["hold"]) + v["watch"]))
    if not syms or os.environ.get("PROTOS_TICK") == "0":
        return []
    lt, utc = time.localtime(now), time.gmtime(now)
    day, sent = time.strftime("%Y-%m-%d", lt), []
    if utc.tm_wday < 5 and (utc.tm_hour, utc.tm_min) >= (21, 15) and v.get("checked") != day:
        v["checked"] = day
        db.set_setting("stocks", v)
        for s in syms[:20]:
            try:
                q = quote(s, now)
            except ToolError:
                continue
            if q.get("change_pct") is not None and abs(q["change_pct"]) >= MOVE_ALERT and (v.get("alerted") or {}).get(s) != day:
                v.setdefault("alerted", {})[s] = day
                db.set_setting("stocks", v)
                sent.append(_post(f"Heads-up: {q['name']} ({s}) moved {q['change_pct']:+.1f}% today, to {q['price']:,.2f}.", now))
    wk = time.strftime("%G-W%V", lt)
    if lt.tm_wday == 6 and lt.tm_hour >= 16 and v["hold"] and v.get("week_note") != wk:
        v["week_note"] = wk
        db.set_setting("stocks", v)
        try:
            lines, total0, total1 = [], 0.0, 0.0
            for s, n in v["hold"].items():
                q = quote(s, now)
                past = q["closes"][-6] if len(q["closes"]) >= 6 else q["closes"][0]
                total0, total1 = total0 + n * past, total1 + n * q["price"]
                lines.append(f"{s} {100 * (q['price'] / past - 1):+.1f}%")
            b = quote(BENCHMARK, now)
            bpast = b["closes"][-6] if len(b["closes"]) >= 6 else b["closes"][0]
            sent.append(_post(f"Your holdings this week: {100 * (total1 / total0 - 1):+.1f}% ({total1:,.0f} now), against "
                              f"{100 * (b['price'] / bpast - 1):+.1f}% for the S&P 500. " + ", ".join(lines) + ".", now))
        except (ToolError, ZeroDivisionError):
            pass
    return sent


def context(bot, now):
    v = settings()
    if not v["watch"]:
        return ""
    return "Stocks the user watches: " + ", ".join(v["watch"][:15]) + (" (holds " + ", ".join(f"{k} {n:g}" for k, n in v["hold"].items()) + ")" if v["hold"] else "") + "."


def route(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    v, quotes = settings(), []
    for s in v["watch"][:15]:
        try:
            quotes.append(card(quote(s)))
        except ToolError as e:
            quotes.append({"symbol": s, "error": str(e)})
    return respond_json(start, {"watch": v["watch"], "hold": v["hold"], "quotes": quotes})


_S = {"type": "string"}
TOOLS = [
    {"name": "stock_quote", "risk": "read", "run": _t_quote,
     "description": ("Live stock, fund or index quotes with today's change and a month of prices, and a stock card for each. "
                     "Use it for any price question instead of web search. With no symbols it quotes the user's watchlist. "
                     "Example: {\"symbols\": [\"AAPL\", \"VTI\", \"^GSPC\"]}. Report; never tell the user to buy or sell."),
     "params": {"type": "object", "properties": {"symbols": {"type": "array", "items": _S}}, "required": []}},
    {"name": "stock_watch", "risk": "write", "run": _t_watch,
     "description": ("The user's watchlist and holdings, which Theta checks after each market close (a heads-up on a "
                     f"{MOVE_ALERT:g}%+ move) and sums up on Sundays. Example: {{\"add\": [\"NVDA\"], \"hold\": {{\"VTI\": 25}}}}; "
                     "remove takes tickers; hold with 0 shares drops a holding."),
     "params": {"type": "object", "properties": {"add": {"type": "array", "items": _S}, "remove": {"type": "array", "items": _S},
                                                 "hold": {"type": "object"}}, "required": []}},
]
RELEVANT = r"\b(stock|stocks|shares|ticker|nasdaq|s&p|dow|portfolio|holdings|etf|index fund|market|[A-Z]{2,5} price)\b"
ROUTES = {"/api/stocks": route}
