"""Connectors (server/connectors.py and the app_*.py modules), with every service faked: keys are checked before
they're saved and never sent back; sign-in apps go out and come back through a one-time state (the callback works
without Theta's cookie); browser apps read as connected once Theta's browser holds the site's cookies; Hue follows
Home Assistant; app tools call the right endpoints, sending waits for a tap and changes offer Undo; nothing is left
"Soon"; Home's pictures come from pages' share images through the proxy, and connected apps put tiles on Home."""
import io, json, os, sys, tempfile, urllib.parse
sys.dont_write_bytecode = True
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
sys.path.insert(0, ROOT)
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(), PROTOS_QUIET="1",
                  SLACK_CLIENT_ID="cid", SLACK_CLIENT_SECRET="csec", PROTOS_PUBLIC_URL="https://theta.example")
from server import app, browser, connectors as C, db, ext, home, ogimage, tools  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
CALLS = []
ANSWERS = {}


def fake_http(method, url, headers=None, body=None, form=None, timeout=20, raw=False):
    CALLS.append({"method": method, "url": url, "headers": headers or {}, "body": body, "form": form})
    for key, val in ANSWERS.items():
        if key in url:
            if isinstance(val, Exception):
                raise val
            return val(method, url, body) if callable(val) else val
    return {}


C.http = fake_http


def call(path, method="GET", body=None, key="k", query=""):
    raw = json.dumps(body).encode() if body is not None else b""
    env = {"REQUEST_METHOD": method, "PATH_INFO": path, "QUERY_STRING": query, "CONTENT_LENGTH": str(len(raw)),
           "CONTENT_TYPE": "application/json", "wsgi.input": io.BytesIO(raw), "wsgi.url_scheme": "https", "REMOTE_ADDR": "1.2.3.4",
           "HTTP_HOST": "theta.example"}
    if key:
        env["HTTP_X_PROTOS_KEY"] = key
    got = {}
    out = b"".join(app.app(env, lambda s, h: got.update(s=int(s.split()[0]), h=dict(h))))
    try:
        j = json.loads(out or b"null")
    except ValueError:
        j = None
    return got["s"], got["h"], j


# ---------------------------------------------------------------- the catalog
conns = app.connections()
check("every app in the catalog is built now: nothing says Soon", not [c for c in conns if c.get("soon")], [c["id"] for c in conns if c.get("soon")])
ids = {c["id"] for c in conns}
check("including the ones people asked for", {"notion", "todoist", "github", "spotify", "slack", "homeassistant", "icloud", "discord",
                                               "reddit", "googlesheets", "youtube", "googlemaps", "uber", "doordash", "whatsapp"} <= ids)

# ---------------------------------------------------------------- a key app: GitHub
ANSWERS["api.github.com/user"] = {"login": "creatorcee"}
st, h, j = call("/api/apps/github")
check("an app's sheet says how to make the key, with the link and its fields", st == 200 and j["kind"] == "key" and j["fields"][0]["secret"]
      and j["link"].startswith("https://github.com") and not j["connected"], j)
check("signed out: refused", call("/api/apps/github", key=None)[0] == 401)
ANSWERS["api.github.com/user"] = tools.ToolError("the service refused the key (401)")
st, h, j = call("/api/apps/github", "POST", {"token": "bad"})
check("a wrong key is caught before it's saved", st == 400 and "refused" in (j or {}).get("error", "") and not C.cred("github"), j)
ANSWERS["api.github.com/user"] = {"login": "creatorcee"}
st, h, j = call("/api/apps/github", "POST", {"token": "github_pat_secret123"})
check("a good key: connected, with the account it belongs to", st == 200 and j["connected"] and j["account"] == "@creatorcee", j)
check("and the key is never sent back", "github_pat_secret123" not in json.dumps(j) and "github_pat_secret123" not in json.dumps(call("/api/apps/github")[2]))
check("the key goes in the Authorization header", CALLS[-1]["headers"].get("Authorization") == "Bearer github_pat_secret123")
ANSWERS["/repos/creatorcee-prog/theta-protos/actions/runs"] = {"workflow_runs": [{"name": "ci", "head_branch": "main", "conclusion": "success", "status": "completed",
                                                                                   "created_at": "2026-11-29T10:00:00Z", "html_url": "https://github.com/x/runs/1"}]}
ok, out = tools.execute("github_ci", {"repo": "https://github.com/creatorcee-prog/theta-protos"}, {})
check("github_ci reads a repo's runs from its link", ok and "ci on main: success" in out, out)
check("connected apps are named in Theta's context", "GitHub" in C.context("theta", 0))
st, h, j = call("/api/apps/github", "DELETE")
check("Disconnect forgets the key", st == 200 and not j["connected"] and not C.cred("github"))
ok, out = tools.execute("github_inbox", {}, {})
check("a tool for an app that isn't connected says where to connect it", not ok and "Settings > Apps > GitHub" in out, out)

# ---------------------------------------------------------------- Todoist: done is undoable
ANSWERS["api.todoist.com/api/v1/user"] = {"full_name": "Cee"}
call("/api/apps/todoist", "POST", {"token": "td"})
ctx = {"bot": "theta"}
ok, out = tools.execute("todoist_done", {"task_id": "123abc"}, ctx)
check("checking off a task offers Undo (reopen exactly that task)", ok and CALLS[-1]["url"].endswith("/tasks/123abc/close")
      and ctx["undo_offers"][0]["steps"] == [{"tool": "todoist_reopen", "args": {"task_id": "123abc"}}], ctx.get("undo_offers"))

# ---------------------------------------------------------------- Home Assistant and Hue
STATES = [{"entity_id": "light.kitchen", "state": "on", "attributes": {"friendly_name": "Kitchen", "brightness": 255}},
          {"entity_id": "lock.front_door", "state": "unlocked", "attributes": {"friendly_name": "Front door"}},
          {"entity_id": "sensor.temp", "state": "68", "attributes": {"friendly_name": "Temp", "unit_of_measurement": "°F"}}]
ANSWERS["ha.example/api/config"] = {"location_name": "Home"}
ANSWERS["ha.example/api/states/light.kitchen"] = STATES[0]
ANSWERS["ha.example/api/states/lock.front_door"] = STATES[1]
ANSWERS["ha.example/api/states"] = STATES
ANSWERS["ha.example/api/"] = {"message": "API running."}
st, h, j = call("/api/apps/homeassistant", "POST", {"url": "ha.example", "token": "t"})
check("a server address must be a full https:// one", st == 400 and "https://" in j["error"], j)
st, h, j = call("/api/apps/homeassistant", "POST", {"url": "https://ha.example/", "token": "t"})
check("Home Assistant connects with its address and token", st == 200 and j["connected"] and j["account"] == "Home", j)
check("and Philips Hue reads as connected through it", next(c for c in app.connections() if c["id"] == "philipshue")["connected"])
ok, out = tools.execute("home_devices", {}, {})
check("home_devices lists lights and locks (sensors only when asked)", ok and "Kitchen" in out and "Front door" in out and "Temp" not in out, out)
ctx = {"bot": "theta"}
ok, out = tools.execute("home_control", {"entity_id": "light.kitchen", "action": "off"}, ctx)
check("turning a light off calls light.turn_off", ok and CALLS[-1]["url"].endswith("/api/services/light/turn_off"), CALLS[-1])
check("and offers Undo: back to 100% brightness", ctx["undo_offers"][0]["steps"] == [{"tool": "home_control", "args": {"entity_id": "light.kitchen", "action": "set", "value": "100"}}],
      ctx.get("undo_offers"))
ok, out = tools.execute("home_control", {"entity_id": "lock.front_door", "action": "unlock"}, {})
check("a lock can't go through home_control", not ok and "home_secure" in out)
check("home_secure always waits for a tap", tools.BY_NAME["home_secure"]["risk"] == "send" and "Front door" in tools.preview("home_secure", {"entity_id": "lock.front_door", "action": "lock"}))

# ---------------------------------------------------------------- a sign-in app: Slack
st, h, _ = call("/api/apps/slack/start")
loc = h.get("Location", "")
q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(loc).query))
check("Sign in sends the browser to Slack with the user scopes and the callback", st == 302 and loc.startswith("https://slack.com/oauth/v2/authorize")
      and q.get("redirect_uri") == "https://theta.example/api/apps/slack/callback" and "search:read" in q.get("user_scope", ""), loc)
st, h, _ = call("/api/apps/slack/callback", key=None, query="code=abc&state=wrong")
check("a callback with the wrong state connects nothing", st == 302 and "app_failed" in h["Location"] and not C.cred("slack"))
call("/api/apps/slack/start")
state = (db.get_setting("app_oauth_state") or {}).get("state")
ANSWERS["slack.com/api/oauth.v2.access"] = {"ok": True, "authed_user": {"access_token": "xoxp-1", "refresh_token": "r", "expires_in": 3600}}
ANSWERS["slack.com/api/auth.test"] = {"ok": True, "user": "cee"}
st, h, _ = call("/api/apps/slack/callback", key=None, query=urllib.parse.urlencode({"code": "abc", "state": state}))
check("the callback works without Theta's cookie (the app's browser may not have it) and connects",
      st == 302 and h["Location"] == "/?app_connected=slack" and C.cred("slack")["token"] == "xoxp-1" and C.cred("slack")["account"] == "cee", h)
check("with the client secret sent to Slack, never to the app", CALLS[-2]["form"].get("client_secret") == "csec")
check("only the callback is public", call("/api/apps/slack", key=None)[0] == 401)
c = C.cred("slack"); c["expires"] = 1; C.save("slack", c)
ANSWERS["slack.com/api/oauth.v2.access"] = {"ok": True, "access_token": "xoxp-2", "expires_in": 3600}
check("an expired sign-in refreshes itself", C.need("slack")["token"] == "xoxp-2")
check("sending to Slack waits for a tap", tools.BY_NAME["slack_send"]["risk"] == "send")
st, h, j = call("/api/apps/spotify")
check("a sign-in app the server isn't set up for says what's missing", j["kind"] == "oauth" and j["ready"] is False and "SPOTIFY_CLIENT_ID" in j["note"], j)

# ---------------------------------------------------------------- browser apps
st, h, j = call("/api/apps/uber")
check("an app with no API is a browser app: its sign-in page in Theta's browser", j["kind"] == "browser" and j["site"].startswith("https://") and not j["connected"], j)
browser.signed_in_sites = lambda: ["auth.uber.com", "news.example"]
check("and reads as connected once Theta's browser is signed in there", call("/api/apps/uber")[2]["connected"])

# ---------------------------------------------------------------- the others, one call each
ANSWERS["api.notion.com/v1/users/me"] = {"name": "Theta"}
call("/api/apps/notion", "POST", {"token": "ntn"})
ANSWERS["api.notion.com/v1/pages/"] = {"properties": {"Name": {"type": "title", "title": [{"plain_text": "Trip"}]}}}
ANSWERS["api.notion.com/v1/blocks/"] = {"results": [{"type": "heading_2", "heading_2": {"rich_text": [{"plain_text": "Packing"}]}},
                                                    {"type": "to_do", "to_do": {"checked": False, "rich_text": [{"plain_text": "Boots"}]}}]}
ok, out = tools.execute("notion_read", {"page": "https://www.notion.so/Trip-0123456789abcdef0123456789abcdef"}, {})
check("notion_read: a page's text from its link", ok and "# Trip" in out and "## Packing" in out and "- [ ] Boots" in out, out)
ANSWERS["reddit.com/r/denver/hot.json"] = {"data": {"children": [{"data": {"title": "Snow day", "permalink": "/r/denver/1", "score": 900, "num_comments": 40,
                                                                          "preview": {"images": [{"source": {"url": "https://i.redd.it/a.jpg"}}]}}}]}}
ANSWERS["reddit.com/r/denver/top.json"] = ANSWERS["reddit.com/r/denver/hot.json"]
st, h, j = call("/api/apps/reddit", "POST", {"subreddits": "r/denver"})
check("Reddit needs no account: just the subreddits", st == 200 and j["account"] == "r/denver", j)
ok, out = tools.execute("reddit_feed", {}, {})
check("reddit_feed reads them", ok and "Snow day" in out and "900 points" in out, out)
ANSWERS["nominatim.openstreetmap.org"] = [{"lat": "39.74", "lon": "-104.99", "display_name": "Union Station, Denver", "type": "station", "osm_type": "way", "osm_id": 1}]
ANSWERS["router.project-osrm.org"] = {"routes": [{"duration": 1500, "distance": 16000}]}
ok, out = tools.execute("maps_route", {"origin": "39.6,-105.0", "destination": "Union Station"}, {})
check("maps_route: drive time and miles with a directions link, no key needed", ok and "25 min" in out and "9.9 mi" in out and "google.com/maps/dir" in out, out)
check("Maps is always connected (OpenStreetMap)", next(c for c in app.connections() if c["id"] == "googlemaps")["connected"])

# ---------------------------------------------------------------- Home: pictures and app tiles
page = '<html><head><meta property="og:image" content="/img/hero.jpg"><meta name="twitter:image" content="https://x.example/t.jpg"></head></html>'
check("a page's share image, made absolute", ogimage.parse(page, "https://news.example/story") == "https://news.example/img/hero.jpg")
check("twitter:image when there's no og:image", ogimage.parse('<meta name="twitter:image" content="https://x.example/t.jpg">', "https://a.example/") == "https://x.example/t.jpg")
check("nothing when there's none", ogimage.parse("<html></html>", "https://a.example/") == "")
check("the image proxy won't fetch private addresses", call("/api/img", query="u=" + urllib.parse.quote("https://127.0.0.1/x.png"))[0] == 400)
db.set_setting("og_cache", {"https://shop.example/desk": ["https://shop.example/desk.jpg", 1]})
home.post({"kind": "deal", "title": "FlexiSpot E7, $380", "url": "https://shop.example/desk"})
db.set_setting("home_apps", {"t": 1, "tiles": [{"app": "spotify", "name": "Spotify", "title": "Song", "image": "https://i.scdn.co/a.jpg"}]})
st, h, j = call("/api/home")
f = j["found"][0]
check("a find without a picture gets its page's share image, through the proxy", f["image"] == "/api/img?u=" + urllib.parse.quote("https://shop.example/desk.jpg", safe=""), f)
check("connected apps put tiles on Home, their pictures proxied too", j["apps"][0]["image"].startswith("/api/img?u=") and "apps" in j["order"], j.get("apps"))
js = open(os.path.join(ROOT, "web", "features", "appconnect.js"), encoding="utf-8").read()
check("appconnect.js: key fields as password inputs, sign-in, Theta's browser, no innerHTML",
      'type = f.secret ? "password"' in js and "/start" in js and '"/api/live/act"' in js and ".innerHTML" not in js)
hj = open(os.path.join(ROOT, "web", "features", "home.js"), encoding="utf-8").read()
check("home.js: pictures on the Found, story and app cards, and a From your apps row", "thumb(b, f.image)" in hj and "thumb(b, n.image)" in hj and "From your apps" in hj)
if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all connector tests passed")
