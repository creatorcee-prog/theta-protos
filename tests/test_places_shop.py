"""Places, the location log, the Shop list and the spending and travel log (server/places.py, server/shop.py,
server/habits.py), with the network faked: home and work are one each, and home fills the profile's Home; the iPhone
Shortcut posts with a location-only token and nothing else gets in; the shop list keeps meals' ingredients and
agents' picks, updates instead of doubling, and builds the order message; a comparison's pick lands on it; spending
groups by month and category and spots subscriptions; travel finds trips away from home and visits to places."""
import io, json, os, sys, tempfile, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
from server import account, app, bank, db, ext, habits, places, shop, tools  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


def call(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else b""
    path, _, qs = path.partition("?")
    env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": qs, "CONTENT_LENGTH": str(len(data)),
           "CONTENT_TYPE": "application/json", "wsgi.input": io.BytesIO(data)}
    env.update(headers if headers is not None else {"HTTP_X_PROTOS_KEY": "k"})
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]))))
    return got["s"], json.loads(out)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
GEO = {"1 Main St, St. George, UT": (37.0965, -113.5684, "1 Main St"), "200 Tech Dr, St. George, UT": (37.1100, -113.5300, "200 Tech Dr")}
places.geocode = lambda a: GEO.get(a)
habits.name_of = lambda lat, lon: "Las Vegas, Nevada" if lon < -114.5 else "St. George, Utah"

# ---------------------------------------------------------------- places
s, j = call("POST", "/api/places", {"kind": "home", "address": "1 Main St, St. George, UT"})
check("home is saved and found on the map", s == 200 and j["places"][0]["lat"] == 37.0965, j)
check("and it fills the profile's Home (weather, travel times)", account.profile()["home"].startswith("1 Main St"))
call("POST", "/api/places", {"kind": "work", "address": "200 Tech Dr, St. George, UT"})
s, j = call("POST", "/api/places", {"kind": "other", "label": "Gym", "lat": 37.12, "lon": -113.6})
check("another place can be pinned where you are", s == 200 and any(p["label"] == "Gym" for p in j["places"]), j)
s, j = call("POST", "/api/places", {"kind": "home", "address": "1 Main St, St. George, UT"})
check("home is one place: saving it again replaces it", sum(p["kind"] == "home" for p in j["places"]) == 1, j)
check("Theta knows them", "Their places:" in places.prompt_lines() and "Gym" in places.prompt_lines())
s, j = call("POST", "/api/places", {"kind": "boat", "address": "x"})
check("a made-up kind is refused", s == 400, j)

# ---------------------------------------------------------------- the Shortcut's precise pings
s, j = call("POST", "/api/places/ping", {"lat": 37.0965, "lon": -113.5684}, headers={"HTTP_X_THETA_LOC": "nope"})
check("a ping without the location token is refused", s == 401, j)
s, j = call("POST", "/api/places/token", {})
tok = j["token"]
s, j = call("POST", "/api/places/ping", {"lat": 37.0966, "lon": -113.5685}, headers={"HTTP_X_THETA_LOC": tok})
check("with it, the spot is logged and matched to a place", s == 200 and j["at"] == "Home", j)
s, j = call("GET", "/api/bots", headers={"HTTP_X_THETA_LOC": tok})
check("and the location token opens nothing else", s in (401, 403), s)
s, j = call("POST", "/api/settings", {"loc": {"lat": 37.1, "lon": -113.6}})
check("the app's rounded spot goes in the log too", places.log()[-1]["src"] == "app", places.log()[-1])

# ---------------------------------------------------------------- the Shop list
ok, out = tools.execute("shop_add", {"meal": "Chicken tikka masala", "items": [{"title": "Chicken thighs", "qty": "2 lb"}, {"title": "Garam masala"}]}, {"bot": "theta"})
check("a planned meal's ingredients go on the list", ok and len([x for x in shop.items() if x["meal"] == "Chicken tikka masala"]) == 2, out)
tools.execute("shop_add", {"meal": "Chicken tikka masala", "items": [{"title": "chicken thighs", "qty": "3 lb"}]}, {"bot": "theta"})
check("the same ingredient is updated, not doubled", [x["qty"] for x in shop.items() if x["title"].lower() == "chicken thighs"] == ["3 lb"])
tools.execute("shop_add", {"items": [{"title": "Sony WH-1000XM6", "why": "Best battery", "price": "$348", "url": "https://shop.example/sony"}]}, {"bot": "money"})
pick = next(x for x in shop.items() if x["kind"] == "pick")
check("an agent's pick keeps its why, price, link and who picked it", pick["why"] == "Best battery" and pick["by"] == "money" and pick["url"].startswith("https://"), pick)
s, j = call("POST", "/api/shop", {"id": next(x["id"] for x in shop.items() if x["title"] == "Garam masala"), "have": True})
s, j = call("POST", "/api/shop", {"order": "instacart"})
check("Order builds one chat message: what you don't have, and checkout waits for your OK",
      "Instacart" in j["text"] and "Chicken thighs (3 lb)" in j["text"] and "Garam masala" not in j["text"] and "wait for my OK" in j["text"], j)
# the storefront and cart (Dec 2): aisles, numbers, how many, in the cart or not, store prices, the deal's old price
tools.execute("shop_add", {"items": [{"title": "Anker power bank", "price": "$89.99", "was": "$109.99",
                                      "prices": [{"store": "Walmart", "price": "$92.40"}, {"store": "Amazon", "price": 89.99}, {"store": "x", "price": "free"}]}]}, {"bot": "theta"})
s, j = call("GET", "/api/shop")
V = {x["title"]: x for x in j["items"]}
check("each item comes with its aisle", V["Chicken thighs"]["aisle"] == "Meat & seafood" and V["Garam masala"]["aisle"] == "Pantry" and V["Sony WH-1000XM6"]["aisle"] == "Picked for you", {k: v["aisle"] for k, v in V.items()})
check("prices as numbers, with the price before a drop", V["Anker power bank"]["price_n"] == 89.99 and V["Anker power bank"]["was_n"] == 109.99 and V["Garam masala"]["price_n"] is None)
check("store prices are kept as numbers; one that isn't a price is dropped", V["Anker power bank"]["prices"] == [{"store": "Walmart", "price": 92.4}, {"store": "Amazon", "price": 89.99}])
check("new items are in the cart, one each", V["Anker power bank"]["n"] == 1 and V["Anker power bank"]["cart"] is True)
check("the price watches ride along for the Watching shelf", "watching" in j)
s, j = call("POST", "/api/shop", {"id": V["Chicken thighs"]["id"], "n": 3})
check("how many: set from the cart's stepper", next(x for x in j["items"] if x["title"] == "Chicken thighs")["n"] == 3)
s, j = call("POST", "/api/shop", {"id": V["Sony WH-1000XM6"]["id"], "cart": False})
s, j = call("POST", "/api/shop", {"order": "walmart"})
check("the order is what's in the cart, with how many", "Chicken thighs (3 lb) x3" in j["text"] and "Sony" not in j["text"] and "Anker" in j["text"], j["text"])
s, j = call("POST", "/api/shop", {"meal": "Chicken tikka masala", "cart": False})
check("a whole meal comes out of the cart in one tap", all(not x["cart"] for x in j["items"] if x["meal"] == "Chicken tikka masala"))
s, j = call("POST", "/api/shop", {"id": V["Chicken thighs"]["id"], "n": "lots"})
check("frozen vegetables are in Frozen, not Produce", shop.aisle({"kind": "ingredient", "title": "Frozen broccoli, 4 lb bag"}) == "Frozen"
      and shop.aisle({"kind": "ingredient", "title": "Broccoli crowns"}) == "Produce")
check("a quantity that isn't a number is refused", s == 400, s)
s, j = call("DELETE", "/api/shop?meal=Chicken%20tikka%20masala")
check("a whole meal comes off at once", not any(x["meal"] for x in j["items"]), j)
from server import models, projects, workers  # noqa: E402
p = projects.create("Compare headphones", "Criteria: battery", "compare")
models.call = lambda *a, **k: {"text": json.dumps({"columns": ["", "Price"], "rows": [["Bose QC Ultra", "$379"]], "pick": "Bose: comfier.", "pick_item": "Bose QC Ultra"}), "usage": {}}
workers._jobs = lambda: []
projects._merge(p)
check("a comparison's pick lands on the Shop list with its price", any(x["title"] == "Bose QC Ultra" and x["price"] == "$379" for x in shop.items()), shop.items())

# ---------------------------------------------------------------- spending
# mid-month, so "a few days ago" stays in this month and "a month ago" in the last, whatever day the test runs
_t = time.localtime()
now = time.mktime((_t.tm_year, _t.tm_mon, 15, 12, 0, 0, 0, 0, -1))
month = 30 * 86400
TX = [("NETFLIX.COM", -15.49, now - 2 * 86400), ("NETFLIX.COM", -15.49, now - month - 86400), ("SMITHS FOOD #123", -84.20, now - 3 * 86400),
      ("DUTCH BROS COFFEE", -6.75, now - 86400), ("PAYROLL", 2000.0, now - 5 * 86400)]
bank.connected = lambda: True
bank.data = lambda days=30, now=None: {"accounts": [{"name": "Checking", "transactions": [{"description": d, "amount": a, "transacted_at": int(t)} for d, a, t in TX]}], "errors": []}
sp = habits.spending(now)
this = sp["months"][0]
check("spending groups by month and category; money coming in isn't spending",
      this["cats"].get("Groceries") == 84.2 and this["cats"].get("Eating out") == 6.75 and 2000 not in this["cats"].values(), this)
check("a charge in two months for the same amount is a subscription", any(x["who"].startswith("Netflix") and x["amt"] == 15.49 for x in sp["subs"]), sp["subs"])
habits.file_month(now)
bank.connected = lambda: False
check("the months are kept, so the log outlasts the bank's window", habits.spending(now)["months"] and not habits.spending(now)["connected"])

# ---------------------------------------------------------------- travel
db.set_setting("loc_log", [])
pts = [(37.0965, -113.5684, 10), (36.17, -115.14, 9), (36.16, -115.15, 7.5), (37.0965, -113.5684, 8), (37.1100, -113.5300, 1)]
for lat, lon, d in pts:
    places.record(lat, lon, "shortcut", now - d * 86400)
tr = habits.travel(now)
check("a run of points far from home is one trip, named", len(tr["trips"]) == 1 and tr["trips"][0]["to"] == "Las Vegas, Nevada" and tr["trips"][0]["km"] > 150, tr["trips"])
check("days away and visits to saved places are counted", tr["away_days"] >= 2 and any(p["label"] == "Work" for p in tr["places"]), tr)
ok, out = tools.execute("habits_summary", {}, {})
check("Theta can read it back", ok and "Las Vegas" in out, out)

if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all places and shop tests passed")
