"""Theta's screen, live: the page in Theta's own browser (server/browser.py), streamed to the app as pictures so the
user can watch Theta work ("casting") and take over with their own taps and typing.

    GET  /api/live              {active, url, title, ts, busy} for the current browser session (never waits on it)
    GET  /api/live/frame.jpg    a fresh JPEG of the page (?w=360..1280 wide, default 720), at most 4 a second: a
                                request inside FRAME_MIN of the last picture gets that same picture again
    POST /api/live/act          {type: "tap", x, y} | {type: "type", text} | {type: "key", key} |
                                {type: "scroll", dy} | {type: "back"} | {type: "reload"} | {type: "goto", url}
                                x, y are 0..1 of the frame; dy is a fraction of its height (-3..3)
    DELETE /api/live/signins    forget every site Theta's browser is signed in to (its saved cookies)

All are ext ROUTES, so only the signed-in user reaches them. These taps and keys are the user's own, so unlike
browse_act they may press a submit button or type into a password field: that is the person doing it, which is what
the approval rule asks for. What stays the same: goto is URL-checked like browse_open, every request the page makes
still goes through the private-address guard, and what the user types is never logged or shown to the model.
Everything runs on browser.py's one browser thread.

snapshot(bot) keeps the last picture of a turn that used the browser, so the reply can show "Theta's screen" after
the page has closed.
"""
import base64
import os
import secrets
import shutil
import subprocess
import threading
import time

from . import browser
from .tools import ToolError

FRAME_MIN = 0.25          # 4 frames a second at most (browser)
PC_FRAME_MIN = 0.45       # ~2 frames a second at most (real PC desktop via spectacle)
QUALITY = 55
MAX_TEXT = 500
MAX_REQS = 12             # frame requests a second before 429 (cached repeats included)
WIDTHS = (360, 1280)
KEYS = ("Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
        "PageUp", "PageDown", "Home", "End", "Space")

_lock = threading.Lock()
_last = {}                # (bot, w) -> (monotonic t, jpeg bytes, size)
_hits = {}                # bot -> [monotonic t of recent frame requests]


class NoSession(ToolError):
    pass


def _session(eng, bot):
    s = eng.sessions.get(str(bot or "theta"))
    if s is None or not s.page.url.startswith("http"):
        raise NoSession("Theta isn't using its browser right now.")
    return s


def _pc_enabled():
    try:
        from . import desktop_tools
        return bool(desktop_tools.enabled())
    except Exception:  # noqa: BLE001
        return False


def _browser_state(bot="theta"):
    s = browser._engine.sessions.get(str(bot or "theta")) if browser.available() else None
    url = (s.url or "") if s is not None else ""
    if s is None or not url.startswith("http"):
        return {"active": False, "mode": "browser", "url": "", "title": "", "ts": None, "busy": False}
    return {"active": True, "mode": "browser", "url": url, "title": getattr(s, "title", "") or "",
            "ts": round(s.used, 3), "busy": not browser._engine.q.empty()}


def _resolve_mode(bot="theta", mode="auto"):
    m = (mode or "auto").strip().lower()
    pc_ok = _pc_enabled()
    if m == "pc":
        if not pc_ok:
            raise NoSession("Local PC screen casting isn't available on this server.")
        return "pc"
    if m == "browser":
        return "browser"
    bst = _browser_state(bot)
    if pc_ok:
        if not bst["active"]:
            return "pc"
        try:
            from . import desktop_tools
            pst = desktop_tools.live_state()
            if pst.get("busy") or (pst.get("ts") or 0) > (bst.get("ts") or 0):
                return "pc"
        except Exception:  # noqa: BLE001
            pass
    return "browser"


def state(bot="theta", mode="auto"):
    """{active, mode, pc_available, browser_active, url, title, ts, busy}; never waits on the browser thread."""
    pc_ok = _pc_enabled()
    bst = _browser_state(bot)
    try:
        resolved = _resolve_mode(bot, mode)
    except NoSession:
        resolved = "browser"
    if resolved == "pc" and pc_ok:
        from . import desktop_tools
        out = dict(desktop_tools.live_state())
    else:
        out = dict(bst)
    out["mode"] = resolved
    out["pc_available"] = pc_ok
    out["browser_active"] = bool(bst["active"])
    return out


def _viewport(s):
    """The page's size in CSS pixels: Playwright's viewport when one is set, else what CDP reports.
    Patchright's persistent context runs with no_viewport=True, so viewport_size is None there and the
    window is the viewport. (Page.getLayoutMetrics names the size clientWidth/clientHeight, not
    width/height: reading the wrong keys silently fell back to the 1280x900 guess and mis-scaled taps.)"""
    vp = s.page.viewport_size
    if vp:
        return vp
    try:
        cdp = getattr(s, "cdp", None)
        if cdp is None:
            cdp = s.cdp = s.context.new_cdp_session(s.page)
        css = cdp.send("Page.getLayoutMetrics").get("cssLayoutViewport") or {}
        if css.get("clientWidth") and css.get("clientHeight"):
            return {"width": int(css["clientWidth"]), "height": int(css["clientHeight"])}
    except Exception:  # noqa: BLE001  CDP isn't there: fall back to the old guess
        pass
    return {"width": 1280, "height": 900}


def _shot(s, width, quality):
    """JPEG bytes of the visible page, scaled down to `width` (CDP when it's there, else the browser's own)."""
    vp = _viewport(s)
    scale = min(1.0, float(width) / vp["width"])
    try:
        cdp = getattr(s, "cdp", None)
        if cdp is None:
            cdp = s.cdp = s.context.new_cdp_session(s.page)
        m = cdp.send("Page.getLayoutMetrics")
        vv = m.get("cssVisualViewport") or m.get("visualViewport") or {}
        clip = {"x": vv.get("pageX", 0), "y": vv.get("pageY", 0), "width": vp["width"], "height": vp["height"],
                "scale": scale}
        r = cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": int(quality), "clip": clip,
                                                "fromSurface": True})
        data = base64.b64decode(r["data"])
    except Exception:  # noqa: BLE001  older Chromium, or not Chromium: full size is fine
        s.cdp = None
        data = s.page.screenshot(type="jpeg", quality=int(quality), timeout=8000)
        scale = 1.0
    return data, {"width": round(vp["width"] * scale), "height": round(vp["height"] * scale)}


def frame(bot="theta", width=720, quality=QUALITY, timeout=10, mode="auto"):
    """(jpeg, size) of the browser page or local PC screen as it is now."""
    resolved = _resolve_mode(bot, mode)
    if resolved == "pc":
        from . import desktop_tools
        return desktop_tools.get_live_frame_fast(width=width, quality=quality)
    browser._need()
    deadline = time.monotonic() + timeout

    def work(eng):
        if time.monotonic() > deadline:  # the caller gave up while the browser was busy
            return None
        s = _session(eng, bot)
        out = _shot(s, width, quality)
        s.url = s.page.url
        try:
            s.title = s.page.title() or getattr(s, "title", "")
        except Exception:  # noqa: BLE001
            pass
        return out
    out = browser._engine.call(work, timeout=timeout)
    if out is None:
        raise ToolError("the browser is busy; try again")
    return out


def _frame_cached(bot, width, now=None, mode="auto"):
    from . import app
    resolved = _resolve_mode(bot, mode)
    min_gap = PC_FRAME_MIN if resolved == "pc" else FRAME_MIN
    now = time.monotonic() if now is None else now
    with _lock:
        hits = [t for t in _hits.get(bot, []) if now - t < 1.0]
        if len(hits) >= MAX_REQS:
            _hits[bot] = hits
            raise app.HTTPError(429, "too many frames; at most 4 a second")
        hits.append(now)
        _hits[bot] = hits
        last = _last.get((bot, resolved, width))
        if last and now - last[0] < min_gap:
            return last[1], last[2], True
    data, size = frame(bot, width) if resolved == "browser" else frame(bot, width, mode=resolved)
    with _lock:
        _last[(bot, resolved, width)] = (time.monotonic(), data, size)
    return data, size, False


def snapshot(bot="theta", mode="auto"):
    """Save the page or PC screen as it looks now into media (served at /api/media/<id>.png) and return
    {id, mode, url, title}, or None when unavailable. Used once at the end of a turn that browsed or used the PC."""
    try:
        resolved = _resolve_mode(bot, mode)
        data, size = (
            frame(bot, width=720, quality=60, timeout=8)
            if resolved == "browser"
            else frame(bot, width=720, quality=60, timeout=8, mode=resolved)
        )
    except ToolError:
        return None
    from . import db
    sid = secrets.token_hex(16)
    folder = os.path.join(db.data_dir(), "media")
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, sid + ".png"), "wb") as f:  # the name is the media id; the bytes are a JPEG
        f.write(data)
    st = state(bot, mode=resolved)
    return {"id": sid, "mode": resolved, "url": st.get("url") or "", "title": st.get("title") or "", **size}


# ---------------------------------------------------------------- the user's own actions

def _settle(s, before, nav=False):
    """After a tap or key: give a navigation time to start, let it load, bring a popup into the one tab, and check
    the new address."""
    try:
        s.page.wait_for_url(lambda u: u != before, timeout=4000 if nav else 500)
    except Exception:  # noqa: BLE001  most taps don't navigate
        pass
    try:
        s.page.wait_for_load_state("domcontentloaded", timeout=5000)
    except Exception:  # noqa: BLE001
        pass
    browser._adopt_popup(s)
    if s.page.url != before:
        browser._after_nav(s)


def act(bot, a, mode="auto"):
    """Do one of the user's own actions; a is validated by clean_act. Returns {ok, url, title}."""
    resolved = _resolve_mode(bot, mode)
    if resolved == "pc":
        from . import desktop_tools
        return desktop_tools.live_act(a)
    browser._need()
    kind = a["type"]
    url = ""
    if kind == "goto":
        url = a["url"] if "://" in a["url"] else "https://" + a["url"]
        why = browser.check_url(url)
        if why:
            raise ToolError(why)

    def work(eng):
        s = _session(eng, bot)
        s.used = time.time()
        vp = _viewport(s)
        before = s.page.url
        s.dialogs.clear()
        s.accept_dialogs = bool(a.get("accept"))  # only after the person said OK to the page's own question
        try:
            _do_act(s, a, kind, vp, before, url)
        finally:
            s.accept_dialogs = False
        try:
            title, _t, _els = browser._snap(s)  # Theta's refs follow what the user did
        except Exception:  # noqa: BLE001
            title = getattr(s, "title", "")
        s.url, s.title = s.page.url, title or getattr(s, "title", "")
        dialogs = list(s.dialogs)
        s.dialogs.clear()
        browser.save_signins(eng)  # the user may just have signed in somewhere
        return {"ok": True, "url": s.url, "title": s.title, "dialogs": dialogs}
    return browser._engine.call(work, timeout=40)


def _os_click(s, x_css, y_css):
    """A real X11 click at CSS point (x_css, y_css): xdotool moves the actual pointer and clicks, so a Cloudflare
    Turnstile checkbox sees a human pointer, not a CDP input event. True when it ran; False when xdotool or a
    headed display isn't there (the caller falls back to CDP mouse.click). The frame's fractions are CSS pixels
    of the page viewport; the window's screen position and its top bar are measured live (window.screenX/screenY
    and outerHeight - innerHeight) rather than guessed, and the Chrome window is launched at (0, 0) with no
    window manager to move it."""
    info = browser.launch_info()  # {} unless the persistent Chrome launch recorded a headed display
    display = info.get("display") or ""
    if info.get("headless") is not False or not display or not shutil.which("xdotool"):
        return False
    try:
        geom = s.page.evaluate("() => [window.screenX, window.screenY, window.outerHeight - window.innerHeight,"
                               " window.devicePixelRatio]")
        sx, sy, bar, dpr = (float(v) for v in geom)
    except Exception:  # noqa: BLE001  the page went away: say nothing, the CDP fallback runs instead
        return False
    x = round(sx + x_css * dpr)
    y = round(sy + bar + y_css * dpr)
    env = dict(os.environ)
    env["DISPLAY"] = display
    try:
        r = subprocess.run(["xdotool", "mousemove", "--sync", str(x), str(y), "click", "1"],
                           env=env, timeout=10, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:  # noqa: BLE001
        return False
    return r.returncode == 0


def _do_act(s, a, kind, vp, before, url):
    if kind == "tap":
        x, y = a["x"] * vp["width"], a["y"] * vp["height"]
        href = s.page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); const l = e && e.closest('a[href]');"
                               " return l ? l.href : ''; }", [x, y]) or ""
        if not _os_click(s, x, y):  # headed under Xvfb: a real pointer click; else CDP mouse.click as before
            s.page.mouse.click(x, y)
        _settle(s, before, nav=href.startswith("http"))
    elif kind == "type":
        s.page.keyboard.type(a["text"], delay=8)
    elif kind == "key":
        s.page.keyboard.press(" " if a["key"] == "Space" else a["key"])
        _settle(s, before)
    elif kind == "scroll":
        s.page.mouse.wheel(0, a["dy"] * vp["height"])
        s.page.wait_for_timeout(120)
    elif kind == "back":
        try:
            s.page.go_back(timeout=browser.NAV_TIMEOUT)
        except Exception:  # noqa: BLE001
            pass
        browser._after_nav(s)
    elif kind == "reload":
        browser._goto(s, s.page.url)  # a fresh GET: never re-posts a form
    elif kind == "goto":
        browser._goto(s, url)


def _num(v, lo, hi, what):
    from . import app
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v:
        raise app.HTTPError(400, f"{what} must be a number")
    if not lo <= v <= hi:
        raise app.HTTPError(400, f"{what} must be between {lo} and {hi}")
    return float(v)


def clean_act(body):
    """The validated action, or HTTPError(400)."""
    from . import app
    body = body if isinstance(body, dict) else {}
    kind = body.get("type")
    if kind == "tap":
        return {"type": "tap", "x": _num(body.get("x"), 0, 1, "x"), "y": _num(body.get("y"), 0, 1, "y"),
                "accept": body.get("accept") is True}
    if kind == "type":
        text = body.get("text")
        if not isinstance(text, str) or not text:
            raise app.HTTPError(400, "text is required")
        if len(text) > MAX_TEXT:
            raise app.HTTPError(400, f"at most {MAX_TEXT} characters at a time")
        return {"type": "type", "text": text}
    if kind == "key":
        if body.get("key") not in KEYS:
            raise app.HTTPError(400, "key must be one of " + ", ".join(KEYS))
        return {"type": "key", "key": body["key"], "accept": body.get("accept") is True}
    if kind == "scroll":
        return {"type": "scroll", "dy": _num(body.get("dy"), -3, 3, "dy")}
    if kind in ("back", "reload"):
        return {"type": kind}
    if kind == "goto":
        url = body.get("url")
        if not isinstance(url, str) or not url.strip() or len(url) > 2000:
            raise app.HTTPError(400, "url is required")
        return {"type": "goto", "url": url.strip()}
    raise app.HTTPError(400, "type must be tap, type, key, scroll, back, reload or goto")


# ---------------------------------------------------------------- routes

def _bot(req):
    from . import app
    bot = req.query.get("bot") or "theta"
    if bot not in app.BOT_IDS:
        raise app.HTTPError(404, "unknown bot")
    return bot


def state_route(req, start):
    from . import app
    if req.method != "GET":
        raise app.HTTPError(405, "method not allowed")
    return app.respond_json(start, state(_bot(req), mode=req.query.get("mode") or "auto"))


def frame_route(req, start):
    from . import app
    if req.method not in ("GET", "HEAD"):
        raise app.HTTPError(405, "method not allowed")
    bot = _bot(req)
    mode = req.query.get("mode") or "auto"
    try:
        w = int(req.query.get("w") or 720)
    except ValueError:
        w = 720
    w = max(WIDTHS[0], min(WIDTHS[1], w))
    try:
        data, size, cached = _frame_cached(bot, w, mode=mode)
    except NoSession as e:
        with _lock:
            for k in [k for k in _last if k[0] == bot]:
                _last.pop(k, None)
        raise app.HTTPError(404, str(e)) from None
    except ToolError as e:
        raise app.HTTPError(503, str(e)) from None
    start("200 OK", app._headers("image/jpeg", [
        ("Content-Length", str(len(data))), ("Cache-Control", "no-store"),
        ("X-Frame-Width", str(size.get("width", ""))), ("X-Frame-Height", str(size.get("height", ""))),
        ("X-Frame-Cached", "1" if cached else "0")]))
    return [data] if req.method == "GET" else [b""]


def act_route(req, start):
    from . import app
    if req.method != "POST":
        raise app.HTTPError(405, "method not allowed")
    bot = _bot(req)
    mode = req.query.get("mode") or "auto"
    a = clean_act(req.json())
    try:
        out = act(bot, a, mode=mode)
    except NoSession as e:
        return app.respond_json(start, {"ok": False, "error": str(e)}, 404)
    except ToolError as e:
        return app.respond_json(start, {"ok": False, "error": str(e)}, 400)
    with _lock:
        for k in [k for k in _last if k[0] == bot]:
            _last.pop(k, None)  # the next frame shows what the action did
    return app.respond_json(start, out)


def signins_route(req, start):
    from . import app
    if req.method == "GET":
        return app.respond_json(start, {"sites": browser.signed_in_sites()})
    if req.method != "DELETE":
        raise app.HTTPError(405, "method not allowed")
    browser.forget_signins()
    return app.respond_json(start, {"ok": True, "sites": []})


def stream_mjpg_route(req, start):
    """GET /api/live/stream.mjpg?mode=pc|browser&w=720 — continuous multipart JPEG stream for smooth viewing."""
    from . import app
    if req.method != "GET":
        raise app.HTTPError(405, "method not allowed")
    bot = _bot(req)
    mode = req.query.get("mode") or "auto"
    try:
        w = max(WIDTHS[0], min(WIDTHS[1], int(req.query.get("w") or 720)))
    except ValueError:
        w = 720
    try:
        resolved = _resolve_mode(bot, mode)
    except NoSession as e:
        raise app.HTTPError(404, str(e)) from None

    start("200 OK", app._headers("multipart/x-mixed-replace; boundary=frame", [
        ("Cache-Control", "no-store, no-cache"), ("X-Accel-Buffering", "no")]))

    def gen():
        gap = 0.25 if resolved == "pc" else 0.30
        deadline = time.monotonic() + 1800  # 30 min max single stream
        while time.monotonic() < deadline:
            try:
                data, _sz = frame(bot, w, mode=resolved) if resolved == "pc" else frame(bot, w)
                yield (b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                       + str(len(data)).encode() + b"\r\n\r\n" + data + b"\r\n")
            except NoSession:
                return
            except Exception:  # noqa: BLE001
                time.sleep(0.6)
            time.sleep(gap)

    return gen()


def stop_route(req, start):
    """POST /api/live/stop — immediately stop Theta's active turn (PC/browser actions)."""
    from . import app, runtime
    if req.method != "POST":
        raise app.HTTPError(405, "method not allowed")
    bot = _bot(req)
    stopped = runtime.stop(bot)
    try:
        from . import desktop_tools
        if desktop_tools.enabled():
            desktop_tools.finish_working(delay=0.1)
    except Exception:  # noqa: BLE001
        pass
    try:
        app.broadcast_event("sync", {"bot": bot, "reason": "stop"})
    except Exception:  # noqa: BLE001
        pass
    return app.respond_json(start, {"ok": True, "stopped": bool(stopped)})


ROUTES = {"/api/live": state_route, "/api/live/frame.jpg": frame_route, "/api/live/stream.mjpg": stream_mjpg_route,
          "/api/live/act": act_route, "/api/live/stop": stop_route, "/api/live/signins": signins_route}


def invalidate(bot):
    """Clear only that bot's cached frames in _last, not the _hits rate-limit state (a browse_batch just changed
    the page, so the next frame must be fresh)."""
    with _lock:
        for k in [k for k in _last if k[0] == str(bot or "theta")]:
            _last.pop(k, None)


def reset():
    """Forget cached frames (tests)."""
    with _lock:
        _last.clear()
        _hits.clear()
