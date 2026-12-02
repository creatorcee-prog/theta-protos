"""Static checks for the phone app (web/). Standard library only: python3 tests/test_web.py

The browser checks (screenshots, streaming, markdown safety, no console errors) are in tests/shots.js.
"""
import json
import os
import re
import struct
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")


def read(name):
    with open(os.path.join(WEB, name), encoding="utf-8") as f:
        return f.read()


def renderer_src():
    # The per-kind artifact sheet renderer: the new features/artifacts.js when
    # it lands, else the sheet code in features/workspace.js.
    p = os.path.join(WEB, "features", "artifacts.js")
    return read("features/artifacts.js") if os.path.isfile(p) else read("features/workspace.js")


def artifact_fixtures():
    with open(os.path.join(ROOT, "tests", "artifact_fixtures.json"), encoding="utf-8") as f:
        return json.load(f)


def png_size(path):
    with open(path, "rb") as f:
        head = f.read(24)
    assert head[:8] == b"\x89PNG\r\n\x1a\n", path + " is not a PNG"
    return struct.unpack(">II", head[16:24])


class WebApp(unittest.TestCase):
    def test_files_exist(self):
        for name in ("index.html", "app.js", "style.css", "orb.js", "demo.js", "sw.js", "manifest.webmanifest",
                     "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png", "icons/badge-72.png"):
            self.assertTrue(os.path.isfile(os.path.join(WEB, name)), name)

    def test_icons_sizes(self):
        for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180), ("badge-72.png", 72)):
            self.assertEqual(png_size(os.path.join(WEB, "icons", name)), (size, size), name)

    def test_manifest(self):
        m = json.loads(read("manifest.webmanifest"))
        self.assertEqual(m["display"], "standalone")
        self.assertEqual(m["name"], "Theta")
        self.assertEqual(m["background_color"].lower(), "#000000")  # black, like the chat
        sizes = {i["sizes"] for i in m["icons"]}
        self.assertTrue({"192x192", "512x512"} <= sizes)
        for icon in m["icons"]:  # served from /static/ by server/app.py
            self.assertTrue(icon["src"].startswith("/static/icons/"), icon["src"])
            self.assertTrue(os.path.isfile(os.path.join(WEB, icon["src"][len("/static/"):])), icon["src"])

    def test_index_references_local_files_only(self):
        html = read("index.html")
        self.assertNotRegex(html, r"""(src|href)=["']https?://""", "no external CDNs")
        self.assertNotIn("<script>", html, "no inline scripts (the server's CSP is script-src 'self')")
        self.assertNotRegex(html, r"\son[a-z]+=", "no inline event handlers")
        for ref in re.findall(r"""(?:src|href)=["'](/static/[^"']+)["']""", html):
            self.assertTrue(os.path.isfile(os.path.join(WEB, ref[len("/static/"):])), ref)
        self.assertIn('href="/manifest.webmanifest"', html)
        self.assertIn("viewport-fit=cover", html)

    def test_no_external_urls_in_code(self):
        for name in ("app.js", "orb.js", "sw.js", "style.css", "features/workspace.js"):
            src = read(name)
            self.assertNotRegex(src, r"""(import|url\(|fetch\()\s*["']?https?://""", name)
            self.assertNotIn("@import", src, name)

    def test_no_innerhtml(self):
        # model text is rendered by building DOM nodes; nothing assigns HTML strings
        for name in ("app.js", "orb.js", "demo.js", "features/workspace.js"):
            src = read(name)
            for bad in (".innerHTML", ".outerHTML", ".insertAdjacentHTML", "document.write", "eval(", "new Function"):
                self.assertNotIn(bad, src, f"{name} uses {bad}")

    def test_links_are_https_only(self):
        src = read("app.js")
        self.assertIn('u.protocol === "https:"', src)

    def test_api_contract(self):
        src = read("app.js")
        for path in ("/api/health", "/api/messages?bot=", "/api/chat", "/api/inbox?since=", "/api/login", "/api/push/key",
                     "/api/push/subscribe", "/api/push/test", "/api/settings"):
            self.assertIn(path, src, path)
        # the apps list moved to the Apps page (Dec 2 deletion pass: the old Settings > Apps list is gone)
        self.assertIn("/api/connections", read("features/appconnect.js"))
        self.assertIn("getReader()", src, "SSE is read from a ReadableStream")
        for ev in ('"user"', '"route"', '"delta"', '"done"', '"error"'):
            self.assertIn(f"ev === {ev}", src, ev)
        self.assertIn("POLL_MS = 20000", src)
        self.assertIn("client_id", src)

    def test_service_worker(self):
        sw = read("sw.js")
        for needle in ('addEventListener("install"', 'addEventListener("fetch"', 'addEventListener("push"',
                       'addEventListener("notificationclick"', "showNotification", "openWindow", "focus()", "/?m=",
                       '"/api/"'):
            self.assertIn(needle, sw, needle)
        self.assertIn("visibilityState", sw, "no notification while the app is open and visible")

    def test_phone_first_css(self):
        css = read("style.css")
        for needle in ("env(safe-area-inset-top", "env(safe-area-inset-bottom", "100dvh", "prefers-reduced-motion", "#141414", "#222", "#f2f2f2"):
            self.assertIn(needle, css, needle)
        # Theta's typing bubble is three tiny globes of its dots (web/features/dotchat.js), never plain CSS typing dots
        self.assertNotIn(".typing", css, "no plain three-dot typing indicator: Theta types with its globes")

    def test_orb(self):
        # since Gen 10 (Dec 2) every avatar is the dot matrix: orb.js keeps ThetaOrb's API and draws through matrix.js;
        # the globes, Marble and Forms are deleted (kept in docs/archive/avatars/)
        orb, mx = read("orb.js"), read("matrix.js")
        self.assertIn("ThetaMatrix.render", orb)
        for needle in ("setState(", "pulse(", "ring(", "ack()", "done()", "opening(", "destroy()", "mount:", "setColor("):
            self.assertIn(needle, orb, needle)
        for needle in ('"thinking"', '"speaking"', '"waiting"', '"listening"'):
            self.assertIn(needle, mx, needle)
        self.assertFalse(os.path.exists(os.path.join(WEB, "orb8.js")) or os.path.exists(os.path.join(WEB, "orb9.js")), "the retired engines are gone")

    def test_no_foreign_brand(self):
        for name in ("index.html", "app.js", "demo.js", "style.css", "manifest.webmanifest"):
            src = read(name).lower()
            for word in ("chester", "grok", "upgrade"):
                self.assertNotIn(word, src, f"{name} mentions {word}")
            self.assertNotRegex(src.replace("/api/bots", ""), r"\bbots\b", name)  # the API path is the spec's

    def test_demo_backend(self):
        demo = read("demo.js")
        self.assertIn("text/event-stream", demo)
        self.assertIn("8000", demo, "one proactive message after about 8 s")
        self.assertIn("proactive: true", demo)

    def test_workspace_feature(self):
        # features.js loads it, the Projects sheet lists it at the top, and the drawer
        # keeps Workspaces active while a workspace is open (web/features/drawer.js currentPage)
        self.assertIn('FEATURES.push("workspace")', read("features.js"), "features.js loads the workspace feature")
        self.assertTrue(os.path.isfile(os.path.join(WEB, "features", "workspace.js")), "features/workspace.js")
        # the redesigned Projects tab renders the Workspaces segment itself (segmented
        # control + workspace cards from /api/workspaces), not via workspace.js projectsSection
        pj = read("features/projects.js")
        self.assertIn("pj-seg", pj, "Projects has the Workspaces | Watching segmented control")
        self.assertIn("/api/workspaces", pj, "Projects lists workspaces from the API")
        self.assertIn("wsCard", pj, "Projects renders workspace cards")
        drawer = read("features/drawer.js")
        self.assertIn('"workspaces"', drawer)
        self.assertIn('return "workspaces"', drawer, "the Workspace screen keeps Workspaces active in the drawer")
        ws = read("features/workspace.js")
        self.assertIn("T.workspace = {", ws, "the feature registers on window.Theta")
        self.assertIn("projectsSection", ws)
        self.assertIn("open:", ws)
        # T.open() must not push a duplicate history entry for the sheet already on
        # top: T.close() is a single history.back(), so the duplicate left the sheet
        # open after one X tap (found via the switcher row tap re-opening the workspace)
        app = read("app.js")
        self.assertIn("c.sheet === id", app, "T.open dedupes a re-open of the top sheet")

    def test_no_tab_bar_shell(self):
        # the bottom tab bar is gone globally: features.js loads the drawer instead of
        # tabbar.js, the file itself is deleted, and no feature references .tabbar/.tb-float
        feats = read("features.js")
        self.assertIn('"drawer"', feats, "features.js loads the drawer")
        self.assertNotIn('"tabbar"', feats, "features.js no longer loads the tab bar")
        self.assertFalse(os.path.isfile(os.path.join(WEB, "features", "tabbar.js")),
                         "web/features/tabbar.js is deleted, not just unloaded")
        for name in ("index.html", "app.js", "style.css"):
            self.assertNotIn("tabbar", read(name), f"{name} still references the tab bar")
        for f in os.listdir(os.path.join(WEB, "features")):
            if f.endswith(".js"):
                src = read("features/" + f)
                self.assertNotIn(".tabbar", src, f"features/{f} still references .tabbar")
                self.assertNotIn(".tb-float", src, f"features/{f} still references .tb-float")
        # the drawer is the nav: all six pages, a Recent Workspaces section, the Chat pill
        drawer = read("features/drawer.js")
        for page in ("home", "workspaces", "artifacts", "today", "workers", "apps"):
            self.assertIn('"' + page + '"', drawer, f"drawer nav is missing {page}")
        self.assertIn("Recent Workspaces", drawer)
        self.assertIn("drawer-chat", drawer, "the drawer footer has the Chat pill")
        self.assertIn("T.drawerButton", drawer, "the drawer exposes its = button for sheet headers")
        # desktop sidebar: the phone column is centred with left:50% + translateX(-50%), so a plain
        # left:300px would land at 300px minus half the app width (x=-226 at 1100px, orb under the
        # drawer) — the wide two-pane app re-lays-out instead
        self.assertIn("html.wide.sb-open #app", drawer)
        self.assertIn("calc(50% + 150px)", drawer)
        # Home is the Chat | Work router: mode pills, Ask Theta... composer, no feed
        home = read("features/home.js")
        self.assertIn("home-mode-chat", home)
        self.assertIn("home-mode-work", home)
        self.assertIn("theta:home-mode", home, "the mode pill persists")
        self.assertIn("#home .ag-row, #home .wk { display: none", home,
                      "the agents row and workers block are off Home (drawer / Workers screen now)")
        self.assertIn("Ask Theta...", read("index.html"), "the Home composer placeholder")
        # the restyled screens exist with the brief's structure
        arts = read("features/artifacts.js")
        for pill in ('"All"', '"Docs"', '"Tables"', '"Code"', '"HTML"'):
            self.assertIn(pill, arts, f"Artifacts filter pills are missing {pill}")
        wk = read("features/agentwork.js")
        for section in ("WAITING FOR YOUR OK", "ACTIVE", "DONE"):
            self.assertIn(section, wk, f"Workers is missing its {section} section")
        self.assertIn("drawerButton()", read("features/projects.js"), "Workspaces header has the = button")
        self.assertIn("drawerButton()", read("features/calendar.js"), "Today header has the = button")
        # Escape on a top-level sheet whose head was restyled (no X left) pops its history
        # entry instead of hiding the element and leaving a no-op Back press behind
        self.assertIn("history.state.sheet === e.id", read("features/dialogs.js"),
                      "dialogs.js close() pops history for a top-level sheet")
        # the Workspace header carries the = button next to its close button
        self.assertIn("drawerBtn", read("features/workspace.js"))

    def test_polish_7_5_to_9_5(self):
        # The "7.5 -> 9.5" polish pass: no splash, no old back/avatar buttons, the
        # Workspaces list is two tabs with dot cards, and the shared motion system.
        html = read("index.html")
        self.assertNotIn('id="splash"', html, "the splash screen is gone: the app opens straight into Home")
        for gone in ("chat-back", "chat-new", "home-me"):
            self.assertNotIn(f'id="{gone}"', html, f"index.html still has #{gone}")
        pj = read("features/projects.js")
        # the owner's Dec 2 page review moved Watching to the Workers page: Workspaces is the only section here
        self.assertIn('const TABS = [["workspaces", "Workspaces"]];', pj, "Workspaces only; Watching lives on Workers")
        self.assertIn("pj-wsdot", pj, "workspace cards carry the glowing color dot")
        self.assertIn('"Active Workers"', pj, "running workers pin under an Active Workers header")
        self.assertIn('"Workspaces"', pj, "the workspace list has its own Workspaces header")
        # workspace cards never render a summary line (cleanSummary is legacy-row only now)
        ws_card = pj[pj.index("function wsCard"):pj.index("function runningRow")]
        self.assertNotIn("pj-sum", ws_card, "the workspace card shows no instructions/summary line")
        css = read("style.css")
        for kf in ("dot-breathe", "dot-radar", "dot-ripple", "orbit-spin", "dot-wave"):
            self.assertIn("@keyframes " + kf, css, "shared motion keyframe " + kf)
        for util in (".lv-breathe", ".lv-radar", ".lv-ripple", ".lv-orbit", ".lv-wave"):
            self.assertIn(util, css, "living-dot utility " + util)
        self.assertIn(".lv-breathe, .lv-radar, .lv-ripple, .lv-orbit, .lv-wave > *,",
                      css, "the living-dot utilities are disabled under prefers-reduced-motion")
        self.assertIn(".pressable:active", css, "press feedback (.pressable, scale .97)")
        self.assertIn(".msg-in", css, "message-in animation")
        # the chat header is = / Theta / ... on a scrim; the drawer goes Home via history
        drawer = read("features/drawer.js")
        self.assertIn('history.state.v === "chat"', drawer, "drawer Home nav falls back to history.back() from chat")
        self.assertIn("chat-scrim", html, "the chat header sits on a scrim")
        # Artifacts filter pills fade at the right edge while more remain to scroll
        self.assertIn("fade-x-r", read("features/artifacts.js"), "Artifacts pills get the right-edge fade")
        # Settings: iOS rows with live values, Background Runner as a real switch
        ac = read("features/appconnect.js")
        self.assertIn("ios-ico", ac, "Settings rows have monochrome iOS icons")
        self.assertIn("ios-val", ac, "Settings rows show the live value next to ›")
        self.assertIn('aria-label", "Background Runner"', ac, "Background Runner is a real toggle switch")
        # Apps: Connected pins to the top, monochrome SVG icons, short subtitles
        self.assertIn('"Connected"', ac, "Apps pins Connected at the top")
        self.assertIn("app-ico", ac, "app rows use monochrome SVG icons, not letter boxes")
        self.assertIn("SHORT_SUB", ac, "app subtitles are shortened to a few words")

    def test_workspace_api_contract(self):
        ws = read("features/workspace.js")
        for path in ("/api/workspaces", "/api/workspaces/", "/chat", "/chat/stop", "/chat/steer",
                     "/compact", "/artifacts", "/run-background", "/instructions", "/memory"):
            self.assertIn(path, ws, path)
        # SSE events in order: thought -> tool -> text -> artifact -> done
        for ev in ('ev === "thought"', 'ev === "tool"', 'ev === "text"', 'ev === "artifact"', 'ev === "done"'):
            self.assertIn(ev, ws, ev)
        self.assertIn("T.state.demo", ws, "demo mode never calls the API")
        self.assertIn("Demo mode", ws)
        self.assertIn('"Job hunt"', ws, "the demo workspace drives the shots states")
        self.assertNotIn("Loading...", ws, "the working indicator never says Loading...")
        # the design contract's visible anchors: collapsed CoT summary, 62vh detent, artifact pills
        for needle in ("Thought for ", " file", " checked", "Workspace Context", "62vh", "Export .md",
                       "Export .txt", "Export .pdf", "Save to Workspace Context", "Run in Background",
                       "renderCard", "ws-hero"):
            self.assertIn(needle, ws, needle)
        # handoff card (features/cards.js): the renderer, its copy, and the accept endpoint
        cards = read("features/cards.js")
        for needle in ("handoff", "Move to Workspace", "Move to Chat", "Stay here",
                       "/api/workspaces/handoff/accept"):
            self.assertIn(needle, cards, needle)

    def test_artifact_fixtures(self):
        # tests/artifact_fixtures.json: one fixture per renderable artifact kind,
        # shared with tests/shots.js (which opens each through T.workspace.openArtifact).
        # Kinds are the server's allowed kinds (server/workspaces.py create_artifact).
        fx = artifact_fixtures()
        self.assertEqual(set(fx), {"html", "table", "code", "markdown"})
        srv = ""
        with open(os.path.join(ROOT, "server", "workspaces.py"), encoding="utf-8") as f:
            srv = f.read()
        self.assertIn('("markdown", "code", "html", "table")', srv)
        ids = set()
        for kind, a in fx.items():
            self.assertEqual(a["kind"], kind, kind)
            self.assertTrue(a["title"] and a["content"], kind)
            self.assertEqual(a["workspace_id"], "demo", kind)
            self.assertNotIn(a["id"], ids, "fixture ids are distinct")
            ids.add(a["id"])
        # the fixtures exercise what the guards check: the table and markdown
        # fixtures carry a real pipe table (so a raw-pipe leak is visible),
        # the html fixture carries a heading, the markdown one a heading, a
        # list, an embedded table and a fenced block
        self.assertIn("|---|---|", fx["table"]["content"])
        self.assertIn("|---|---|", fx["markdown"]["content"])
        self.assertIn("<h1>", fx["html"]["content"])
        self.assertIn("# ", fx["markdown"]["content"])
        self.assertIn("- ", fx["markdown"]["content"])
        self.assertIn("```", fx["markdown"]["content"])
        # the code fixture is fence-wrapped (```python … ```): the renderer reads
        # the language from the fence (the server record carries no language
        # field) and strips the fences for display, so the rendered line count
        # is the fence-stripped count
        code_lines = fx["code"]["content"].split("\n")
        self.assertEqual(code_lines[0], "```python")
        self.assertEqual(code_lines[-1], "```")
        self.assertEqual(len([l for l in code_lines if not l.startswith("```")]), 10,
                         "code fixture line count (shots.js counts .art-ln against it)")

    def test_artifact_rendering_contract(self):
        # Static guards for the per-kind artifact sheet renderer. Live behaviour
        # (toggle switching, zero raw pipes, line numbers, no mobile overflow)
        # needs a real DOM, so it is checked in tests/shots.js instead.
        src = renderer_src()
        # HTML preview: a sandboxed iframe with srcdoc, plus a Preview/Code toggle
        # (the toggle is set via dataset.artView, which renders as data-art-view)
        for needle in ("art-html-preview", "art-html-code", "art-view-toggle",
                       "sandbox", "allow-scripts", "srcdoc"):
            self.assertIn(needle, src, "html artifact: " + needle)
        self.assertRegex(src, r"data-art-view|dataset\.artView", "html artifact: data-art-view toggle")
        # Table: a real table with head/body, and a Copy CSV action
        for needle in ("art-table", "art-copy-csv", "thead", "tbody"):
            self.assertIn(needle, src, "table artifact: " + needle)
        # Code: pre > code with a line number per line, a language badge, Copy
        for needle in ("art-code", "art-ln", "art-lang", "art-copy"):
            self.assertIn(needle, src, "code artifact: " + needle)
        # Markdown: pipe tables render as .md-table (app.js T.md) and fenced
        # code gets a Copy button — T.md adds button.md-copy (.art-copy is the
        # code-kind sheet button, also accepted by the shots.js check)
        self.assertIn("md-table", read("app.js") + src, "markdown artifact: .md-table")
        self.assertIn("md-copy", read("app.js"), "markdown artifact: T.md fenced code gets a Copy button")
        # the sheet dispatches on kind instead of dumping raw text for every kind
        for kind in ("html", "table", "code", "markdown"):
            self.assertRegex(src, r"""['"]""" + kind + r"""['"]""", "kind dispatch: " + kind)


class VersionInStep(unittest.TestCase):
    def test_app_and_server_versions_match(self):
        import re as _re
        with open(os.path.join(WEB, "app.js")) as f:
            app = f.read()
        with open(os.path.join(WEB, "..", "server", "__init__.py")) as f:
            srv = f.read()
        a = _re.search(r'APP_VERSION = "([^"]+)"', app).group(1)
        s = _re.search(r'__version__ = "([^"]+)"', srv).group(1)
        self.assertEqual(a, s, "bump web/app.js APP_VERSION and server/__init__.py __version__ together")
        with open(os.path.join(WEB, "index.html")) as f:
            self.assertIn('id="login-ver"', f.read())


if __name__ == "__main__":
    sys.exit(0 if unittest.main(exit=False).result.wasSuccessful() else 1)
