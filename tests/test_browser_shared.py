"""One Chrome profile shared by every conversation (server/browser.py, Patchright): each conversation keeps its own
tabs and popups, a blocked request is reported to the conversation whose page made it, and Chrome's cache stays off
the data volume. Needs Patchright, Google Chrome and Xvfb; skips (exit 0) without them. Real browser, no network."""
import os, shutil, sys, tempfile
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_TICK="0", PROTOS_DATA=tempfile.mkdtemp(prefix="protos-shared-"))
os.environ.pop("DISPLAY", None)
import importlib.util  # noqa: E402
if not (importlib.util.find_spec("patchright") and shutil.which("google-chrome") and shutil.which("Xvfb")):
    print("SKIP: needs Patchright, Google Chrome and Xvfb")
    sys.exit(0)
from server import browser, db  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f": {got!r}"))
    if not cond:
        FAILED.append(name)


db.init()


def work(eng):
    a = eng.session("theta")
    b = eng.session("w1.agent")
    out = {"shared": a.context is b.context}
    a.page.set_content("<p>A</p>")
    b.page.set_content("<p>B</p>")
    b.page.evaluate("fetch('http://127.0.0.1:9/x').then(() => 1, () => 0)")
    out["blocked_b"], out["blocked_a"] = list(b.blocked), list(a.blocked)
    out["a_new"], out["b_page_in_a"] = len(a.new_pages), any(p is b.page for p in a.new_pages)
    with b.page.expect_popup() as pi:
        b.page.evaluate("window.open('about:blank#popup')")
    pop = pi.value
    out["pop_b"], out["pop_a"] = any(p is pop for p in b.new_pages), any(p is pop for p in a.new_pages)
    browser._adopt_popup(a)
    out["a_text"] = a.page.evaluate("document.body ? document.body.innerText : ''")
    browser._adopt_popup(b)
    out["b_on_popup"] = b.page is pop
    eng.close("w1.agent")
    out["a_alive_after_b_closed"] = not a.page.is_closed()
    out["pop_closed_with_b"] = pop.is_closed()
    return out


try:
    r = browser._engine.call(work, timeout=120)
    check("every conversation shares the one Chrome profile", r["shared"])
    check("one conversation's new tab isn't handed to another", r["a_new"] == 0 and not r["b_page_in_a"], r)
    check("a popup goes to the conversation whose page opened it", r["pop_b"] and not r["pop_a"], r)
    check("so the other conversation stays on its own page", r["a_text"] == "A", r["a_text"])
    check("and the opener's conversation can finish in its popup", r["b_on_popup"])
    check("a blocked private address is reported to the conversation that asked", any("127.0.0.1" in u for u in r["blocked_b"]) and not r["blocked_a"], r)
    check("closing one conversation closes its tabs, not Chrome or the others", r["a_alive_after_b_closed"] and r["pop_closed_with_b"], r)
    profile = browser._profile_dir()
    check("Chrome's cache isn't in the profile on the data volume",
          not os.path.isdir(os.path.join(profile, "Default", "Cache")) and os.path.isdir(os.path.join(tempfile.gettempdir(), "theta-chrome-cache")))
finally:
    browser._engine.call(lambda e: e.reap(9e12), timeout=30)
if FAILED:
    print(f"{len(FAILED)} failed: {FAILED}")
    sys.exit(1)
print("all shared-profile checks passed")
