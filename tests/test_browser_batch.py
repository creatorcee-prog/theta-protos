"""Theta's @ref snapshot engine + browse_batch (server/browser.py) against a small fake of Playwright.

Self-contained: its own fake Playwright, fake DNS and fake sites (modeled on tests/test_browser.py,
whose fakes are NOT imported). No network, no real browser. Exits 1 on the first failed check.

Fake sites:
  - https://careers.example/ : heading, a search textbox + Search button, an iframe "Job Listings"
    with a job link and an "Apply Now" button, a shadow host ("Filters" with a "Remote only"
    checkbox child), and a below-fold link ("Privacy policy", inView False).
  - https://shop.example/order : checkout form reusing the submit-button shapes (Place order,
    Continue, Delete my account) plus a password field, a select and a checkbox.
  - https://example.com/ : a plain page with a two-node tree, for navigation / stale-ref tests.

Contract assumptions baked into this file (see the coordinator's integration notes if any of
these turn out differently in the implementation):
  A. @N numbering is pre-order over the ref tree, and the e-refs in the tree are the same
     data-theta-ref series the element snapshot uses, assigned in DOM order (so the heading
     is e1, the search box e2, the Search button e3, the iframe e4, ...; iframe children
     are f1e1/f1e2). Non-actionable nodes (heading, iframe, shadow host) carry refs too.
  B. build_ref_snapshot filters viewport / subtree / find in Python from the full JS tree.
     The fake also honours scope/root when they are passed to evaluate (idempotent with
     Python-side filtering), but find filtering is assumed Python-side (rendered lines).
  C. A password node has role "textbox" (the contract's role enum has no "password") and is
     rendered as a password line, and a submit-like button gets its "(submits: ...)" note,
     by correlating the tree node with s.els (is_password / is_submit there).
  D. Batch steps are dicts like {"action": "open", "url": ...}, {"action": "wait",
     "for": "ms", "value": 100}, {"action": "click", "target": "@3"},
     {"action": "fill", "target": "@2", "value": "..."}, {"action": "select",
     "target": "@5", "value": "Express"}, {"action": "press", "key": "Escape"},
     {"action": "scroll", "direction": "down", "amount": 800},
     {"action": "snapshot", "scope": ...}, {"action": "extract", "target": "@5"}.
  E. A stopped batch (mid-batch failure, or a send-risk pause) returns ok=False.
  F. The send-risk pause names the button's e-ref in 'Call browse_submit with ref="..."'
     (browse_submit takes e-refs today).
  G. A @ref that was never issued fails with a message naming the ref and saying to take a
     fresh snapshot.
  H. Per-step line wording inside a batch result is not specified by the contract, so only
     the specified first lines ("Batch done: n/n steps.", "Batch stopped at step i ...")
     are asserted exactly.
"""
import copy, os, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp())
os.environ.pop("THETA_BROWSER", None)
from server import db, ext, tools, browser


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        sys.exit(1)


db.init()
ext.reset(); tools._ext_reset()

# ---------------------------------------------------------------- fake DNS
DNS = {"example.com": ["93.184.215.14"], "shop.example": ["93.184.215.20"],
       "careers.example": ["93.184.215.50"]}


def resolve(host, port):
    if host in DNS:
        return DNS[host]
    try:
        import ipaddress
        return [str(ipaddress.ip_address(host))]
    except ValueError:
        raise OSError("no such host")


browser._resolve = resolve
browser._host_ok.clear()

# ---------------------------------------------------------------- fake sites
# "ref" is the canned @ref tree the REF_SNAPSHOT_JS evaluation returns for the page:
# node keys are role/label/value/checked/options/ref/children/inView (value only for
# textbox/select, checked only for checkbox/radio, options only for select).
CAREERS_REF = [
    {"role": "heading", "label": "Open Positions", "ref": "e1", "children": [], "inView": True},
    {"role": "textbox", "label": "Search jobs", "value": "", "ref": "e2", "tag": "input", "type": "search", "name": "q", "inForm": True, "children": [], "inView": True},
    {"role": "button", "label": "Search", "ref": "e3", "tag": "button", "type": "submit", "inForm": True, "search": True, "children": [], "inView": True},
    {"role": "iframe", "label": "Job Listings", "ref": "e4", "tag": "iframe", "children": [
        {"role": "link", "label": "IT Support Specialist — St. George, UT", "ref": "f1e1", "tag": "a",
         "children": [], "inView": True},
        {"role": "button", "label": "Apply Now", "ref": "f1e2", "tag": "button", "type": "button", "inForm": False, "children": [], "inView": True}],
     "inView": True},
    # a shadow host: its child lives inside the host's shadow root, so the tree nests it here
    {"role": "button", "label": "Filters", "ref": "e5", "tag": "button", "type": "button", "inForm": False, "children": [
        {"role": "checkbox", "label": "Remote only", "checked": False, "ref": "e6", "tag": "input", "type": "checkbox", "name": "remote", "inForm": True,
         "children": [], "inView": True}], "inView": True},
    {"role": "link", "label": "Privacy policy", "ref": "e7", "tag": "a", "children": [], "inView": False},
]
LISTINGS_REF = [
    {"role": "link", "label": "IT Support Specialist — St. George, UT", "ref": "f1e1", "tag": "a",
     "children": [], "inView": True},
    {"role": "button", "label": "Apply Now", "ref": "f1e2", "tag": "button", "type": "button", "inForm": False, "children": [], "inView": True},
]
SHOP_REF = [
    {"role": "heading", "label": "Checkout", "ref": "e1", "children": [], "inView": True},
    {"role": "textbox", "label": "Full name", "value": "", "ref": "e2", "tag": "input", "type": "text", "name": "fullname", "inForm": True, "children": [], "inView": True},
    {"role": "textbox", "label": "Email", "value": "sam@example.com", "ref": "e3", "tag": "input",
     "type": "email", "name": "email", "inForm": True, "children": [], "inView": True},
    {"role": "password", "label": "Password", "ref": "e4", "tag": "input", "type": "password", "name": "pw", "inForm": True, "children": [], "inView": True},
    {"role": "select", "label": "Shipping", "value": "Standard", "options": ["Standard", "Express"],
     "ref": "e5", "tag": "select", "name": "ship", "inForm": True, "children": [], "inView": True},
    {"role": "checkbox", "label": "I agree", "checked": False, "ref": "e6", "tag": "input", "type": "checkbox", "name": "terms", "inForm": True, "children": [], "inView": True},
    {"role": "button", "label": "Apply coupon", "ref": "e7", "tag": "button", "type": "button", "inForm": True, "children": [], "inView": True},
    {"role": "button", "label": "Place order", "ref": "e8", "tag": "button", "type": "submit", "inForm": True, "children": [], "inView": True},
    {"role": "button", "label": "Continue", "ref": "e9", "tag": "button", "type": "submit", "inForm": True, "children": [], "inView": True},
    {"role": "link", "label": "Delete my account", "ref": "e10", "tag": "a", "children": [], "inView": True},
    {"role": "link", "label": "Order history", "ref": "e11", "tag": "a", "children": [], "inView": True},
]


def _heading(title):
    return [{"role": "heading", "label": title, "ref": "e1", "children": [], "inView": True}]


SITE = {
    "https://careers.example/": {
        "title": "Careers", "text": "Open Positions\nSearch jobs and apply. Remote roles available.",
        "els": [
            {"tag": "input", "type": "search", "name": "q", "label": "Search jobs", "form": 0,
             "search": True, "value": "", "ref": "e2"},
            {"tag": "button", "type": "submit", "label": "Search", "form": 0, "search": True,
             "to": "https://careers.example/results", "ref": "e3"},
            {"tag": "input", "type": "checkbox", "name": "remote", "label": "Remote only", "form": 0,
             "ref": "e6"},
            {"tag": "a", "label": "Privacy policy", "href": "https://careers.example/privacy", "ref": "e7"}],
        "ref": CAREERS_REF, "iframe": "https://careers.example/listings"},
    "https://careers.example/listings": {
        "title": "Job Listings", "text": "IT Support Specialist — St. George, UT\nApply Now",
        "els": [
            {"tag": "a", "label": "IT Support Specialist — St. George, UT",
             "href": "https://careers.example/jobs/it-support", "ref": "f1e1"},
            {"tag": "button", "type": "button", "label": "Apply Now", "form": -1,
             "to": "https://careers.example/apply", "ref": "f1e2"}],
        "ref": LISTINGS_REF},
    "https://careers.example/results": {
        "title": "Results", "text": "3 results for support",
        "els": [{"tag": "a", "label": "IT Support Specialist — St. George, UT",
                 "href": "https://careers.example/jobs/it-support", "ref": "e2"}],
        "ref": [{"role": "heading", "label": "Results", "ref": "e1", "children": [], "inView": True},
                {"role": "link", "label": "IT Support Specialist — St. George, UT", "ref": "e2", "tag": "a",
                 "children": [], "inView": True}]},
    "https://careers.example/jobs/it-support": {
        "title": "IT Support Specialist", "text": "IT Support Specialist in St. George, UT. Apply now.",
        "els": [], "ref": _heading("IT Support Specialist")},
    "https://careers.example/apply": {
        "title": "Apply", "text": "Application form.", "els": [], "ref": _heading("Apply")},
    "https://careers.example/privacy": {
        "title": "Privacy", "text": "Privacy policy.", "els": [], "ref": _heading("Privacy")},
    "https://shop.example/order": {
        "title": "Checkout", "text": "Your order: 1 lamp, $40.",
        "els": [
            {"tag": "input", "type": "text", "name": "fullname", "label": "Full name", "form": 0, "ref": "e2"},
            {"tag": "input", "type": "email", "name": "email", "label": "Email", "form": 0,
             "value": "sam@example.com", "ref": "e3"},
            {"tag": "input", "type": "password", "name": "pw", "label": "Password", "form": 0,
             "secret": "hunter2", "ref": "e4"},
            {"tag": "select", "name": "ship", "label": "Shipping", "form": 0, "value": "Standard",
             "options": ["Standard", "Express"], "ref": "e5"},
            {"tag": "input", "type": "checkbox", "name": "terms", "label": "I agree", "form": 0, "ref": "e6"},
            {"tag": "button", "type": "button", "label": "Apply coupon", "form": 0, "ref": "e7"},
            {"tag": "button", "type": "submit", "label": "Place order", "form": 0,
             "to": "https://shop.example/thanks", "ref": "e8"},
            {"tag": "button", "type": "submit", "label": "Continue", "form": 0,
             "to": "https://shop.example/thanks", "ref": "e9"},
            {"tag": "a", "label": "Delete my account", "href": "https://shop.example/delete", "ref": "e10"},
            {"tag": "a", "label": "Order history", "href": "https://shop.example/history", "ref": "e11"}],
        "ref": SHOP_REF},
    "https://shop.example/thanks": {
        "title": "Thanks!", "text": "Order placed.", "els": [], "ref": _heading("Thanks!")},
    "https://shop.example/history": {
        "title": "History", "text": "No orders.", "els": [], "ref": _heading("History")},
    "https://example.com/": {
        "title": "Example Domain", "text": "Example Domain\nThis domain is for use in examples.",
        "els": [{"tag": "a", "label": "More information", "href": "https://example.com/more", "ref": "e2"}],
        "ref": [{"role": "heading", "label": "Example Domain", "ref": "e1", "children": [], "inView": True},
                {"role": "link", "label": "More information", "ref": "e2", "tag": "a", "children": [], "inView": True}]},
    "https://example.com/more": {
        "title": "More", "text": "More info here.", "els": [], "ref": _heading("More")},
}
REDIRECTS = {}
LOG = {"submits": [], "clicks": [], "fills": [], "selects": [], "keys": [],
       "routed": [], "contexts": 0, "closed": 0}


# ---------------------------------------------------------------- the fake Playwright
class Req:
    def __init__(self, url, prev=None):
        self.url, self.redirected_from = url, prev


class Resp:
    def __init__(self, req):
        self.request = req


class Route:
    def __init__(self, url):
        self.request = Req(url)
        self.result = None

    def abort(self, why=None):
        self.result = "abort"

    def continue_(self):
        self.result = "continue"


class Mouse:
    def wheel(self, dx, dy):
        LOG["wheel"] = dy


class Keyboard:
    def __init__(self, page):
        self.page = page

    def press(self, key):
        LOG["keys"].append(key)


def _snapshot_dict(dom, title, text):
    """The shape page.evaluate(SNAPSHOT_JS) returns, as in tests/test_browser.py."""
    els = []
    for e in dom:
        o = {k: e.get(k) for k in ("ref", "tag", "type", "label", "name", "href", "options", "autocomplete")}
        o.update(role="", id="", form=e.get("form", -1), inForm=e.get("form", -1) >= 0,
                 search=bool(e.get("search")), required=False, disabled=False)
        o["type"] = o["type"] or ("submit" if e["tag"] == "button" else "")
        if e.get("type") == "checkbox":
            o["checked"] = bool(e.get("checked"))
        elif e.get("type") != "password" and e["tag"] in ("input", "textarea", "select"):
            o["value"] = e.get("value", "")
        o = {k: v for k, v in o.items() if v is not None}
        els.append(o)
    return {"title": title, "text": text, "els": els}


def _visible_only(nodes):
    out = []
    for n in nodes:
        if not n.get("inView", True):
            continue
        m = dict(n)
        m["children"] = _visible_only(n.get("children") or [])
        out.append(m)
    return out


def _find_ref_node(nodes, root):
    """The node for root ("@N" in pre-order, or an e-ref like "e4" / "f1e1"), or None."""
    flat = []

    def walk(ns):
        for n in ns:
            flat.append(n)
            walk(n.get("children") or [])
    walk(nodes)
    if isinstance(root, str) and root.startswith("@"):
        try:
            return flat[int(root[1:]) - 1]
        except (ValueError, IndexError):
            return None
    for n in flat:
        if n.get("ref") == root:
            return n
    return None


def _apply_ref_arg(nodes, arg):
    """Honour scope/root when the implementation passes them to evaluate (assumption B:
    idempotent with Python-side filtering in build_ref_snapshot)."""
    scope, root = None, None
    if isinstance(arg, dict):
        scope, root = arg.get("scope"), arg.get("root")
    elif isinstance(arg, str) and arg in ("viewport", "full_page", "subtree"):
        scope = arg
    if scope == "viewport":
        nodes = _visible_only(nodes)
    if scope == "subtree" and root:
        node = _find_ref_node(nodes, root)
        nodes = [node] if node is not None else []
    return nodes


_REF_JS = getattr(browser, "REF_SNAPSHOT_JS", None)


def _dispatch_evaluate(dom, title, text, nodes, js, arg):
    if isinstance(js, str) and "__thetaRefTree" in js:
        return {"nodes": _apply_ref_arg(copy.deepcopy(nodes), arg), "title": title}
    if _REF_JS is not None and js is _REF_JS:
        return {"nodes": _apply_ref_arg(copy.deepcopy(nodes), arg), "title": title}
    if js is browser.SNAPSHOT_JS:
        return _snapshot_dict(dom, title, text)
    if js is browser.FOCUS_JS:
        return {}
    if js is browser._GUARD_ON:
        return None
    if js is browser._GUARD_OFF:
        return False
    return None


class Locator:
    def __init__(self, owner, ref):
        self.owner, self.ref = owner, ref

    @property
    def first(self):
        return self

    def _e(self):
        for e in self.owner.dom:
            if e.get("ref") == self.ref:
                return e
        raise Exception("element not found")

    def evaluate(self, js):
        return None

    def click(self, timeout=None):
        e = self._e()
        LOG["clicks"].append({"ref": e["ref"], "label": e.get("label"), "url": self.owner.top.url})
        if e["tag"] == "a":
            self.owner._nav(e["href"])
        elif e.get("to"):
            fields = {x["name"]: (x.get("checked") if x.get("type") == "checkbox" else x.get("value", ""))
                      for x in self.owner.dom if x.get("name") and x.get("form") == e.get("form")}
            LOG["submits"].append({"button": e["label"], "url": self.owner.top.url, "fields": fields})
            self.owner._nav(e["to"])

    def fill(self, text, timeout=None):
        e = self._e()
        if e.get("type") == "password":
            LOG["typed_password"] = True
        LOG["fills"].append({"ref": e["ref"], "value": text, "url": self.owner.top.url})
        e["value"] = text

    def select_option(self, label=None, value=None, timeout=None):
        e = self._e()
        v = label if label is not None else value
        if v not in e.get("options", []):
            raise Exception("no such option")
        LOG["selects"].append({"ref": e["ref"], "value": v, "url": self.owner.top.url})
        e["value"] = v

    def check(self, timeout=None):
        self._e()["checked"] = True

    def uncheck(self, timeout=None):
        self._e()["checked"] = False

    def press(self, key, timeout=None):
        e = self._e()
        LOG["keys"].append(key)
        if key == "Enter":
            btn = next((x for x in self.owner.dom if x.get("to") and x.get("form") == e.get("form")), None)
            if btn:
                Locator(self.owner, btn["ref"]).click()

    def scroll_into_view_if_needed(self, timeout=None):
        pass

    def hover(self, timeout=None):
        pass

    def focus(self, timeout=None):
        pass

    def wait_for(self, timeout=None):
        pass

    def inner_text(self, timeout=None):
        return self._e().get("label") or ""


class TextLocator:
    def __init__(self, haystack, text):
        self.haystack, self.text = haystack, text

    @property
    def first(self):
        return self

    def wait_for(self, timeout=None):
        if self.text.lower() not in self.haystack.lower():
            raise Exception("text not found: " + self.text)


class _FrameElement:
    def bounding_box(self):
        return {"width": 800, "height": 600}


class Frame:
    """One iframe: its own dom and evaluate, sharing the top page for navigation."""

    def __init__(self, page, url):
        self.page, self.url = page, url
        site = SITE.get(url, {"title": "Not found", "text": "404", "els": []})
        self.title_, self.text = site["title"], site["text"]
        self.dom = [dict(e) for e in site["els"]]
        n = 0
        for e in self.dom:
            n += 1
            e.setdefault("ref", f"e{n}")

    @property
    def top(self):
        return self.page

    def is_detached(self):
        return False

    def frame_element(self):
        return _FrameElement()

    def _nav(self, url):
        return self.page._nav(url)

    def _nodes(self):
        site = SITE.get(self.url, {"title": "Not found", "text": "404", "els": []})
        return copy.deepcopy(site.get("ref") or _heading(site["title"]))

    def evaluate(self, js, arg=None):
        return _dispatch_evaluate(self.dom, self.title_, self.text, self._nodes(), js, arg)

    def locator(self, sel):
        return Locator(self, sel.split('"')[1])

    def get_by_text(self, text, exact=False):
        return TextLocator(self.text, text)


class Page:
    def __init__(self, ctx):
        self.ctx, self.url, self.dom, self.title_, self.text, self.history = ctx, "about:blank", [], "", "", []
        self.mouse = Mouse()
        self.keyboard = Keyboard(self)
        self.n = 0
        self._frame = None

    @property
    def top(self):
        return self

    def _route(self, url):
        r = Route(url)
        self.ctx.handler(r)
        LOG["routed"].append((url, r.result))
        return r.result == "continue"

    def _nav(self, url, push=True):
        if not self._route(url):
            raise Exception("net::ERR_BLOCKED_BY_CLIENT at " + url)
        req = Req(url)
        final = url
        while final in REDIRECTS:
            final = REDIRECTS[final]
            req = Req(final, req)
        if push and self.url != "about:blank":
            self.history.append(self.url)
        self.url = final
        site = SITE.get(final, {"title": "Not found", "text": "404", "els": []})
        self.title_, self.text = site["title"], site["text"]
        self.dom = [dict(e) for e in site["els"]]
        self.n = 0
        for e in self.dom:
            self.n += 1
            e.setdefault("ref", f"e{self.n}")
        self._frame = Frame(self, site["iframe"]) if site.get("iframe") else None
        for sub in site.get("subs", []):
            self._route(sub)
        return Resp(req)

    def _nodes(self):
        site = SITE.get(self.url, {"title": "Not found", "text": "404", "els": []})
        return copy.deepcopy(site.get("ref") or _heading(site["title"]))

    def goto(self, url, wait_until=None, timeout=None):
        if url == "about:blank":
            self.url, self.dom, self._frame = "about:blank", [], None
            return None
        return self._nav(url)

    def go_back(self, timeout=None):
        if self.history:
            self._nav(self.history.pop(), push=False)

    def wait_for_load_state(self, state=None, timeout=None):
        pass

    def wait_for_timeout(self, ms):
        pass

    def wait_for_selector(self, selector, timeout=None):
        return None

    def wait_for_url(self, url, timeout=None):
        return None

    def evaluate(self, js, arg=None):
        return _dispatch_evaluate(self.dom, self.title_, self.text, self._nodes(), js, arg)

    def locator(self, sel):
        return Locator(self, sel.split('"')[1])

    def get_by_text(self, text, exact=False):
        return TextLocator(self.text, text)

    # what the real browser has and these pages don't use: one frame, never closed, no dialogs
    @property
    def main_frame(self):
        return self

    @property
    def frames(self):
        return [self] + ([self._frame] if self._frame is not None else [])

    def is_closed(self):
        return False

    def on(self, event, fn):
        pass

    def bring_to_front(self):
        pass


class Context:
    def __init__(self, kw):
        self.kw, self.handler, self.pages = kw, None, []
        LOG["contexts"] += 1

    def route(self, pattern, handler):
        self.handler = handler

    def on(self, event, fn):
        pass

    def new_page(self):
        p = Page(self)
        self.pages.append(p)
        return p

    def storage_state(self):
        return {"cookies": [], "origins": []}

    def close(self):
        LOG["closed"] += 1


class Browser:
    def new_context(self, **kw):
        return Context(kw)

    def close(self):
        LOG["browser_closed"] = LOG.get("browser_closed", 0) + 1


class PW:
    def stop(self):
        pass


browser._launch = lambda: (PW(), Browser())
check("with the fake launcher, connections() says connected", browser.connections()[0]["connected"] is True)

CTX = {"bot": "theta"}


def session():
    return browser._engine.sessions["theta"]


def clear_log():
    for k in ("clicks", "fills", "selects", "submits"):
        LOG[k].clear()
    LOG.pop("wheel", None)
    LOG.pop("keys", None)
    LOG["keys"] = []

# ---------------------------------------------------------------- the new code exists
check("REF_SNAPSHOT_JS exists and carries the __thetaRefTree marker",
      hasattr(browser, "REF_SNAPSHOT_JS") and "__thetaRefTree" in browser.REF_SNAPSHOT_JS)
check("build_ref_snapshot exists", callable(getattr(browser, "build_ref_snapshot", None)))
check("resolve_at_ref exists", callable(getattr(browser, "resolve_at_ref", None)))
spec = {t["name"]: t for t in tools.specs()}
check("browse_batch is registered", "browse_batch" in spec)

# ---------------------------------------------------------------- 1. @ref assignment
ok, out = tools.execute("browse_open", {"url": "https://careers.example/"}, CTX)
check("1. browse_open returns the @ref tree, [page] line first",
      ok and "[page] Careers (https://careers.example/)" in out
      and out[out.index("[page] "):].splitlines()[0] == "[page] Careers (https://careers.example/)")
check("1. the tree numbers heading, textbox and button",
      '@1 heading "Open Positions"' in out and '@2 textbox "Search jobs" value=""' in out
      and '@3 button "Search"' in out)
check("1. the iframe line carries the subtree hint and its children are indented under it",
      '@4 iframe "Job Listings" (use scope="subtree", root="@4")' in out
      and '  @5 link "IT Support Specialist — St. George, UT"' in out
      and '  @6 button "Apply Now"' in out)
s = session()
check("1. ref_map maps @N to e-refs, frames, labels and roles",
      s.ref_map.get("@2", {}).get("ref") == "e2" and s.ref_map.get("@2", {}).get("frame") == ""
      and s.ref_map.get("@2", {}).get("label") == "Search jobs"
      and s.ref_map.get("@2", {}).get("role") == "textbox"
      and s.ref_map.get("@3", {}).get("ref") == "e3"
      and s.ref_map.get("@5", {}).get("ref") == "f1e1" and s.ref_map.get("@5", {}).get("frame") == "f1"
      and s.ref_map.get("@6", {}).get("ref") == "f1e2" and s.ref_map.get("@6", {}).get("frame") == "f1"
      and s.ref_map.get("@1", {}).get("role") == "heading"
      and s.ref_map.get("@4", {}).get("role") == "iframe")
check("1. the session records the snapshot url and generation",
      s.ref_url == "https://careers.example/" and isinstance(s.ref_gen, int) and s.ref_gen >= 1)
g = s.ref_gen
browser.build_ref_snapshot(s)
check("1. a second snapshot bumps ref_gen by one", s.ref_gen == g + 1)
check("1. resolve_at_ref returns the element dict for @N and for a plain e-ref",
      browser.resolve_at_ref(s, "@2").get("ref") == "e2"
      and browser.resolve_at_ref(s, "e2").get("label") == "Search jobs")

# ---------------------------------------------------------------- 2. shadow DOM
tree = browser.build_ref_snapshot(s)
check("2. shadow DOM: a node inside a shadow host appears nested under its host",
      '@7 button "Filters"' in tree and '  @8 checkbox "Remote only"' in tree)

# ---------------------------------------------------------------- 3. subtree scope
sub = browser.build_ref_snapshot(s, scope="subtree", root="@4")
check("3. scope=subtree renders only the iframe subtree",
      "IT Support Specialist" in sub and "Apply Now" in sub
      and "Open Positions" not in sub and "Search jobs" not in sub)
for bad in ({"scope": "subtree", "root": "@99"}, {"scope": "sideways"}):
    try:
        browser.build_ref_snapshot(s, **bad)
        raised = False
    except tools.ToolError:
        raised = True
    check(f"3. invalid {bad} raises ToolError", raised)

# ---------------------------------------------------------------- 4. find filtering
found = browser.build_ref_snapshot(s, find="support")
check("4. find returns matching lines with context, not the rest",
      '@5 link "IT Support Specialist' in found and "Open Positions" not in found)
both = browser.build_ref_snapshot(s, scope="full_page", find="/privacy|search/")
check("4. a regex find matches in two places, groups separated by --",
      "Search jobs" in both and "Privacy policy" in both and "--" in both)
none = browser.build_ref_snapshot(s, find="zzzznope")
check("4. find with no match says so",
      "zzzznope" in none and ("no match" in none.lower() or "nothing" in none.lower()))

# ---------------------------------------------------------------- 5. viewport scope
vp = browser.build_ref_snapshot(s)
check("5. the default viewport tree leaves out a below-fold node", "Privacy policy" not in vp)
full = browser.build_ref_snapshot(s, scope="full_page")
check("5. scope=full_page includes it", "Privacy policy" in full)

# ---------------------------------------------------------------- 6. stale @refs
tools.execute("browse_open", {"url": "https://careers.example/"}, CTX)
tools.execute("browse_open", {"url": "https://example.com/"}, CTX)
ok, out = tools.execute("browse_act", {"actions": [{"do": "click", "ref": "@5"}]}, CTX)
check("6. a @ref from the previous page fails as stale",
      not ok and "Ref @5 is stale after navigation — take a fresh snapshot" in out)
ok, out = tools.execute("browse_act", {"actions": [{"do": "click", "ref": "@99"}]}, CTX)
check("6. a @ref that was never issued fails naming the ref",
      not ok and "@99" in out and "fresh snapshot" in out)

# ---------------------------------------------------------------- 7. browse_batch happy path
clear_log()
ok, out = tools.execute("browse_batch", {"steps": [
    {"action": "open", "url": "https://careers.example/"},
    {"action": "wait", "for": "ms", "value": 100},
    {"action": "fill", "target": "@2", "value": "support"},
    {"action": "click", "target": "@3"},
    {"action": "snapshot"}]}, CTX)
check("7. browse_batch happy path runs all steps in order",
      ok and out.splitlines()[0] == "Batch done: 5/5 steps." and "[page] Results" in out)
check("7. the fill landed and the Search click navigated",
      any(f["ref"] == "e2" and f["value"] == "support" for f in LOG["fills"])
      and any(c["label"] == "Search" for c in LOG["clicks"])
      and session().page.url == "https://careers.example/results")

# ---------------------------------------------------------------- 8. mid-batch failure
clear_log()
ok, out = tools.execute("browse_batch", {"steps": [
    {"action": "open", "url": "https://careers.example/"},
    {"action": "wait", "for": "ms", "value": 10},
    {"action": "click", "target": "@99"},
    {"action": "fill", "target": "@2", "value": "should-not-land"}]}, CTX)
lines = out.splitlines()
# a stopped batch is a report, not an error: ok=True, the outcome is in the first line.
check("8. a mid-batch failure stops at that step with a Did list and a fresh snapshot",
      ok and lines and lines[0].startswith("Batch stopped at step 3") and "(click" in lines[0]
      and "Ref @99 is stale" in lines[0] and "Did:" in out and "[page] Careers" in out)
check("8. steps after the failure did not run",
      not any(f["value"] == "should-not-land" for f in LOG["fills"]))

# ---------------------------------------------------------------- 9. send-risk pause
# Taint here is behavioral: the batch never executes send-risk steps, in any context.
# (Background workers are always tainted, so the same pause applies there.)
clear_log()
ok, out = tools.execute("browse_batch", {"steps": [
    {"action": "open", "url": "https://shop.example/order"},
    {"action": "fill", "target": "@2", "value": "Sam Lee"},
    {"action": "select", "target": "@5", "value": "Express"},
    {"action": "click", "target": "@8"}]}, CTX)
check("9. a batch pauses before a submit click instead of pressing it",
      ok and 'Approval needed: pressing "Place order" on https://shop.example/order '
      "would submit, buy, book, post or send." in out
      and 'Call browse_submit with ref="e8"' in out and "Did:" in out and "[page] Checkout" in out)
check("9. the earlier fill and select landed, the submit never executed",
      any(f["ref"] == "e2" and f["value"] == "Sam Lee" for f in LOG["fills"])
      and any(x["ref"] == "e5" and x["value"] == "Express" for x in LOG["selects"])
      and not any(c["label"] == "Place order" for c in LOG["clicks"]) and LOG["submits"] == [])

# ---------------------------------------------------------------- 10. registry + validation
check("10. browse_batch is a write tool, timeout 60, untrusted",
      tools.BY_NAME["browse_batch"]["risk"] == "write" and tools.BY_NAME["browse_batch"]["timeout"] == 60
      and tools.BY_NAME["browse_batch"].get("untrusted") is True)
ok, out = tools.execute("browse_batch", {"steps": []}, CTX)
check("10. 0 steps is refused", not ok and "step" in out.lower())
ok, out = tools.execute("browse_batch", {"steps": [{"action": "wait", "for": "ms", "value": 1}] * 13}, CTX)
check("10. 13 steps is refused", not ok and "step" in out.lower())
ok, out = tools.execute("browse_batch", {"steps": [{"action": "open", "url": "https://careers.example/"},
                                                   {"action": "explode"}]}, CTX)
check("10. an unknown action is refused", not ok and "unknown" in out.lower())

# ---------------------------------------------------------------- browse_act with @N; the tree replaces the old list
ok, out = tools.execute("browse_open", {"url": "https://careers.example/"}, CTX)
check("browse_open returns the @ref tree instead of the old [eN] element list",
      "[page] Careers (https://careers.example/)" in out and "[e1] link" not in out and "[e2]" not in out)
ok, out = tools.execute("browse_act", {"actions": [{"do": "click", "ref": "@5"}]}, CTX)
check("browse_act accepts an @N ref: clicking the job link navigates",
      ok and "IT Support Specialist" in out and "Did: clicked f1e1" in out)

# ---------------------------------------------------------------- password + submit rendering on the shop page
ok, out = tools.execute("browse_open", {"url": "https://shop.example/order"}, CTX)
check("password fields render masked with the browse_sign_in pointer",
      '@4 password "Password" (only browse_sign_in fills it, from 1Password or Bitwarden)' in out
      and "hunter2" not in out)
check("submit-like buttons point at browse_submit",
      '@8 button "Place order" (submits: use browse_submit)' in out)

# ---------------------------------------------------------------- final_snapshot variants, extract, press, scroll
ok, out = tools.execute("browse_batch", {"steps": [{"action": "open", "url": "https://careers.example/"}],
                                        "final_snapshot": False}, CTX)
check("final_snapshot=false returns no tree",
      ok and out.splitlines()[0] == "Batch done: 1/1 steps." and "[page]" not in out)
ok, out = tools.execute("browse_batch", {"steps": [{"action": "open", "url": "https://careers.example/"}],
                                        "final_snapshot": "full_page"}, CTX)
check('final_snapshot="full_page" includes below-fold nodes', ok and "Privacy policy" in out)
ok, out = tools.execute("browse_batch", {"steps": [
    {"action": "open", "url": "https://careers.example/"},
    {"action": "extract", "target": "@5"}], "final_snapshot": False}, CTX)
check("extract returns the target's text", ok and "IT Support Specialist" in out)
clear_log()
ok, out = tools.execute("browse_batch", {"steps": [
    {"action": "open", "url": "https://careers.example/"},
    {"action": "scroll", "direction": "down", "amount": 800},
    {"action": "press", "key": "Escape"}]}, CTX)
check("scroll and a safe press run as batch steps",
      ok and out.splitlines()[0] == "Batch done: 3/3 steps." and LOG.get("wheel") == 800
      and "Escape" in LOG["keys"])

print("all browser batch tests passed")
