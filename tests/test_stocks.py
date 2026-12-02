"""Stocks (server/stocks.py): quotes behind the stock card, the watchlist and holdings, the heads-up on a big move and
the Sunday note. No network: Yahoo and Finnhub are faked."""
import json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp())
os.environ.pop("FINNHUB_API_KEY", None)
os.environ.pop("PROTOS_TICK", None)
from server import db, stocks
from server.tools import ToolError


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        sys.exit(1)


db.init()
PX = {"AAPL": [100.0] * 15 + [100, 101, 102, 103, 104, 105, 106, 107, 108, 100, 110.0], "VTI": [200.0] * 20 + [197, 200.0], "SPY": [500.0] * 20 + [490, 500.0]}
CALLS = []


def fake_get(url, headers=None, timeout=15):
    CALLS.append(url)
    if "finnhub" in url:
        return {"c": 111.0, "pc": 100.0, "t": 1796245201}
    sym = url.split("/chart/")[1].split("?")[0].replace("%5E", "^")
    if sym not in PX:
        raise ToolError("no such ticker")
    c = PX[sym]
    return {"chart": {"result": [{"meta": {"symbol": sym, "longName": sym + " Inc.", "currency": "USD", "regularMarketPrice": c[-1], "regularMarketTime": 1796245201},
                                  "indicators": {"quote": [{"close": c[:-2] + [None] + c[-2:]}]}}]}}


stocks._get = fake_get
q = stocks.quote("aapl", now=1000)
check("a quote: price, the day's change against the last close, a month of closes", q["price"] == 110 and q["change_pct"] == 10.0 and len(q["closes"]) == 26, q)
stocks.quote("AAPL", now=1030)
check("cached a minute", sum("AAPL" in u for u in CALLS) == 1)
check("index tickers are fine; nonsense isn't", stocks._sym("^gspc") == "^GSPC" and stocks._sym("BRK-B") == "BRK-B")
try:
    stocks._sym("DROP TABLE")
    check("a bad ticker is refused", False)
except ToolError:
    check("a bad ticker is refused", True)
ctx = {}
out = stocks._t_quote({"symbols": ["AAPL", "NOPE"]}, ctx)
check("the tool: a line per ticker, the error for a missing one, and never buy or sell", "AAPL (AAPL Inc.): 110.00 USD, +10.00% today" in out
      and "NOPE: no such ticker" in out and "never tell the user to buy or sell" in out, out)
check("it attaches a stock card with the month's line", ctx["cards"][0]["type"] == "stock" and ctx["cards"][0]["points"][-1] == 110 and ctx["cards"][0]["change_pct"] == 10.0, ctx)
os.environ["FINNHUB_API_KEY"] = "k"
stocks._cache.clear()
q = stocks.quote("AAPL", now=2000)
check("with a Finnhub key, its price; Yahoo still draws the line", q["price"] == 111 and q["src"] == "Finnhub" and len(q["closes"]) == 26, q)
os.environ.pop("FINNHUB_API_KEY")
stocks._cache.clear()
out = stocks._t_watch({"add": ["aapl"], "hold": {"vti": 10}}, {})
check("the watchlist and holdings", stocks.settings()["watch"] == ["AAPL", "VTI"] and stocks.settings()["hold"] == {"VTI": 10.0}, out)
check("Theta knows what's watched", "AAPL, VTI" in stocks.context("theta", 0))
# a weekday, after the close (21:15 UTC)
t = time.mktime(time.strptime("2026-12-02 22:00", "%Y-%m-%d %H:%M")) - time.timezone
db.add_message = lambda bot, role, text, meta=None: {"id": 1, "text": text}
sent = stocks.tick(t)
check("after the close: a heads-up on the 10% move, not on VTI's 1.5%", len(sent) == 1 and "AAPL" in sent[0]["text"] and "+10.0%" in sent[0]["text"], sent)
check("once a day", stocks.tick(t + 600) == [])
sun = time.mktime(time.strptime("2026-12-06 17:00", "%Y-%m-%d %H:%M"))
sent = stocks.tick(sun)
check("Sunday afternoon: the week for the holdings against the S&P 500", len(sent) == 1 and "S&P 500" in sent[0]["text"] and "VTI" in sent[0]["text"], sent)
check("and only once that week", stocks.tick(sun + 3600) == [])
out = stocks._t_watch({"remove": ["VTI"]}, {})
check("removing a ticker drops its holding too", stocks.settings()["hold"] == {} and stocks.settings()["watch"] == ["AAPL"], out)
print("all stocks tests passed")
