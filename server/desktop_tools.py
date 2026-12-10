"""Local PC desktop tools for the Primary agent (Theta) when running on the user's own computer.

Enabled when PROTOS_DESKTOP_TOOLS=1 (set by the local desktop service/launcher) and NEVER on Railway.
Gives the Primary agent fast, direct access to files, shell commands, apps, notifications, screenshots,
GUI mouse/keyboard control (via ydotool on Wayland), and a live Matrix Dot Companion overlay state API.
"""

import base64
import fcntl
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from .tools import ToolError

HOME = Path.home().resolve()
SKIP_DIRS = {".git", "node_modules", ".venv", "__pycache__", ".cache", ".local/share/Trash"}
BLOCKED_CMD = re.compile(
    r"(?:^|[;&|]\s*)(?:sudo\s+)?(?:rm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+/(?:\s|$|\*)|mkfs\b|dd\s+if=|:\(\)\s*\{|shutdown\b|reboot\b|poweroff\b)",
    re.I,
)

# ---- Live Matrix Dot Companion state (polled by Electron overlay) -----------
_comp_lock = threading.Lock()
_comp = {
    "state": "idle",       # "idle" | "working" | "attention"
    "agent": "theta",
    "agent_name": "Theta",
    "color": "#4fd3ff",
    "label": "",
    "x": None,
    "y": None,
    "ripple": 0,           # increments on mouse click for a visual Matrix ripple
    "seq": 0,
    "updated_at": 0.0,
    "expires_at": 0.0,
}


def _agent_meta(bot):
    bot = bot or "theta"
    if bot == "theta":
        return "theta", "Theta", "#4fd3ff"
    try:
        from . import agents
        a = agents.get(bot)
        if a:
            return bot, a.get("name") or bot, a.get("color") or "#4fd3ff"
    except Exception:
        pass
    return bot, bot, "#4fd3ff"


def set_companion(state, label="", bot="theta", x=None, y=None, ripple=False, ttl=12.0):
    aid, name, color = _agent_meta(bot)
    now = time.time()
    with _comp_lock:
        _comp["state"] = state
        _comp["agent"] = aid
        _comp["agent_name"] = name
        _comp["color"] = color
        _comp["label"] = str(label or "")[:140]
        _comp["x"] = int(x) if x is not None else None
        _comp["y"] = int(y) if y is not None else None
        if ripple:
            _comp["ripple"] += 1
        _comp["seq"] += 1
        _comp["updated_at"] = now
        _comp["expires_at"] = (now + ttl) if ttl else 0.0


def get_companion():
    now = time.time()
    with _comp_lock:
        if _comp["state"] == "working" and _comp["expires_at"] and now > _comp["expires_at"]:
            _comp["state"] = "idle"
            _comp["label"] = ""
            _comp["x"] = None
            _comp["y"] = None
            _comp["expires_at"] = 0.0
            _comp["seq"] += 1
        snap = dict(_comp)
    snap["ydotool_ready"] = bool(shutil.which("ydotool"))
    return snap


def finish_working(delay=1.2):
    """Shorten the current working indicator so it clears right after the tool finishes."""
    now = time.time()
    with _comp_lock:
        if _comp["state"] == "working":
            _comp["expires_at"] = min(_comp["expires_at"] or (now + delay), now + delay)


def enabled():
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        return False
    return os.environ.get("PROTOS_DESKTOP_TOOLS", "").strip().lower() in ("1", "true", "yes", "on")


def _require_primary(ctx):
    if not enabled():
        raise ToolError("Local desktop tools are disabled on this server (set PROTOS_DESKTOP_TOOLS=1 locally).")
    bot = (ctx or {}).get("bot") or "theta"
    if bot != "theta":
        raise ToolError("Local desktop tools are only available to the Primary agent (Theta).")


def _resolve(path_str, *, must_be_in_home=False):
    raw = (path_str or "~").strip() or "~"
    p = Path(os.path.expanduser(raw)).resolve()
    if must_be_in_home and p != HOME and HOME not in p.parents:
        raise ToolError(f"For safety, writes are limited to your home folder ({HOME}). Got: {p}")
    return p


def _pc_list_dir(args, ctx):
    _require_primary(ctx)
    p = _resolve(args.get("path") or "~")
    set_companion("working", f"Browsing {p.name or str(p)}", (ctx or {}).get("bot"), ttl=8.0)
    try:
        if not p.exists():
            raise ToolError(f"Directory does not exist: {p}")
        if not p.is_dir():
            raise ToolError(f"Not a directory: {p}")
        limit = max(1, min(int(args.get("max_entries") or 60), 200))
        entries = sorted(p.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
        lines = [f"Directory: {p} ({len(entries)} items)"]
        for item in entries[:limit]:
            try:
                if item.is_dir():
                    lines.append(f"  [dir]  {item.name}/")
                else:
                    sz = item.stat().st_size
                    lines.append(f"  [file] {item.name} ({sz:,} B)")
            except OSError:
                lines.append(f"  [?]    {item.name}")
        if len(entries) > limit:
            lines.append(f"  ... ({len(entries) - limit} more)")
        return "\n".join(lines)
    finally:
        finish_working()


def _pc_read_file(args, ctx):
    _require_primary(ctx)
    p = _resolve(args.get("path"))
    set_companion("working", f"Reading {p.name}", (ctx or {}).get("bot"), ttl=8.0)
    try:
        if not p.exists() or not p.is_file():
            raise ToolError(f"File not found: {p}")
        if p.stat().st_size > 2_000_000:
            raise ToolError(f"File is too large ({p.stat().st_size:,} bytes) to read directly; use pc_run with head/grep.")
        start = max(1, int(args.get("start_line") or 1))
        max_lines = max(1, min(int(args.get("max_lines") or 120), 300))
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            raise ToolError(f"Could not read {p}: {e}") from None
        all_lines = text.splitlines()
        chunk = all_lines[start - 1 : start - 1 + max_lines]
        numbered = [f"{i}: {line}" for i, line in enumerate(chunk, start=start)]
        header = f"File: {p} (lines {start}-{start + len(chunk) - 1} of {len(all_lines)})"
        return header + "\n" + "\n".join(numbered)
    finally:
        finish_working()


def _pc_find_files(args, ctx):
    _require_primary(ctx)
    query = (args.get("query") or "").strip().lower()
    if not query:
        raise ToolError("query is empty: provide part of a filename to search for.")
    root = _resolve(args.get("path") or "~")
    set_companion("working", f"Searching files for '{query}'", (ctx or {}).get("bot"), ttl=10.0)
    try:
        if not root.is_dir():
            raise ToolError(f"Not a directory: {root}")
        limit = max(1, min(int(args.get("max_results") or 30), 100))
        hits = []
        for cur, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
            for name in files:
                if query in name.lower():
                    hits.append(os.path.join(cur, name))
                    if len(hits) >= limit:
                        break
            if len(hits) >= limit:
                break
        if not hits:
            return f"No files matching '{query}' under {root}."
        return f"Found {len(hits)} match(es) under {root}:\n" + "\n".join(hits)
    finally:
        finish_working()


def _pc_write_file(args, ctx):
    _require_primary(ctx)
    p = _resolve(args.get("path"), must_be_in_home=True)
    content = args.get("content")
    if content is None:
        raise ToolError("content is required.")
    set_companion("working", f"Writing {p.name}", (ctx or {}).get("bot"), ttl=8.0)
    try:
        append = bool(args.get("append"))
        p.parent.mkdir(parents=True, exist_ok=True)
        mode = "a" if append else "w"
        with p.open(mode, encoding="utf-8") as f:
            f.write(str(content))
        return f"{'Appended to' if append else 'Wrote'} {p} ({len(str(content))} chars)."
    finally:
        finish_working()


def _find_desktop_app(query):
    """Search installed .desktop entries (user + system) by stem or Name= (case-insensitive)."""
    q = re.sub(r"[^a-z0-9]+", "", str(query or "").lower())
    if not q:
        return None
    dirs = [HOME / ".local/share/applications", Path("/usr/share/applications"), Path("/var/lib/flatpak/exports/share/applications")]
    best = None
    for d in dirs:
        if not d.is_dir():
            continue
        try:
            for p in d.glob("*.desktop"):
                stem_norm = re.sub(r"[^a-z0-9]+", "", p.stem.lower())
                if stem_norm == q:
                    return p
                try:
                    txt = p.read_text(encoding="utf-8", errors="ignore")[:1500]
                except OSError:
                    continue
                m = re.search(r"(?m)^Name=(.+)$", txt)
                name_norm = re.sub(r"[^a-z0-9]+", "", (m.group(1) if m else "").lower())
                if name_norm == q:
                    return p
                if best is None and (q in stem_norm or (name_norm and q in name_norm)):
                    best = p
        except OSError:
            continue
    return best


def _pc_open(args, ctx):
    _require_primary(ctx)
    target = (args.get("target") or "").strip()
    if not target:
        raise ToolError("target is required (an app name, file path, folder path, or URL).")
    bot = (ctx or {}).get("bot")
    # 1. URLs (http, https, obsidian, steam, mailto, etc.)
    if re.match(r"^[a-z][a-z0-9+.-]*://", target, re.I) or target.lower().startswith("mailto:"):
        set_companion("working", f"Opening {target[:36]}", bot, ttl=8.0)
        try:
            opener = shutil.which("xdg-open")
            if not opener:
                raise ToolError("xdg-open is not installed on this system.")
            subprocess.Popen([opener, target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return f"Opened URL on desktop: {target}"
        finally:
            finish_working()
    # 2. Existing file or folder path
    resolved = _resolve(target)
    if resolved.exists():
        set_companion("working", f"Opening {resolved.name or str(resolved)[:36]}", bot, ttl=8.0)
        try:
            opener = shutil.which("xdg-open")
            if not opener:
                raise ToolError("xdg-open is not installed on this system.")
            subprocess.Popen([opener, str(resolved)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return f"Opened on desktop: {resolved}"
        finally:
            finish_working()
    # 3. Installed executable on $PATH (e.g. 'krita', 'firefox', 'obsidian', 'heroic')
    if "/" not in target and not target.startswith("~"):
        exe = shutil.which(target) or shutil.which(target.lower())
        if exe:
            set_companion("working", f"Launching {os.path.basename(exe)}", bot, ttl=8.0)
            try:
                subprocess.Popen([exe], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                return f"Launched app: {os.path.basename(exe)}"
            finally:
                finish_working()
        # 4. Installed .desktop application entry (e.g. 'Heroic Games Launcher', 'Krita', 'Steam')
        desktop_file = _find_desktop_app(target)
        if desktop_file:
            set_companion("working", f"Launching {desktop_file.stem}", bot, ttl=8.0)
            try:
                launcher = shutil.which("kioclient") or shutil.which("kioclient6")
                if launcher:
                    subprocess.Popen([launcher, "exec", str(desktop_file)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                elif shutil.which("gtk-launch"):
                    subprocess.Popen([shutil.which("gtk-launch"), desktop_file.stem], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                else:
                    subprocess.Popen([shutil.which("xdg-open") or "xdg-open", str(desktop_file)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
                return f"Launched app: {desktop_file.stem}"
            finally:
                finish_working()
    raise ToolError(f"Could not find a file, folder, or installed app named '{target}'. Check installed apps or pass an exact path/URL.")


def _pc_notify(args, ctx):
    _require_primary(ctx)
    title = (args.get("title") or "Theta").strip()[:100]
    body = (args.get("body") or "").strip()[:300]
    if not body:
        raise ToolError("body is required for the desktop notification.")
    bin_path = shutil.which("notify-send")
    if not bin_path:
        raise ToolError("notify-send is not installed on this system.")
    subprocess.run([bin_path, "-a", "Theta", title, body], check=False, timeout=5)
    return f"Sent desktop notification: {title} — {body}"


def _pc_get_attention(args, ctx):
    """Bounce the floating Matrix Dot Companion on the user's desktop AND send a push notification to their iPhone."""
    if not enabled():
        raise ToolError("Local desktop companion is disabled on this server.")
    msg = (args.get("message") or "").strip()[:140]
    if not msg:
        raise ToolError("message is required (a short line explaining why you need the user).")
    title = (args.get("title") or "").strip()[:80]
    bot = (ctx or {}).get("bot") or "theta"
    set_companion("attention", msg, bot=bot, ttl=0.0)
    phone_note = ""
    if args.get("phone", True):
        try:
            from . import push, db as _db
            subs = _db.push_subs()
            who = title or (bot.capitalize() if bot != "theta" else "Theta")
            if subs:
                sent = push.notify(who, msg, url="/", urgent=True, desktop=False)
                phone_note = f" and sent a push notification to {len(subs)} subscribed phone/device(s) (delivered={sent})"
            else:
                phone_note = " (no iPhone push subscription is registered yet — ask the user to open Theta on their iPhone → Settings → Notifications → Turn on)"
        except Exception as e:  # noqa: BLE001
            phone_note = f" (phone push failed: {e})"
    return f"Signaled desktop companion{phone_note}: {msg}"


def _png_size(path):
    try:
        with open(path, "rb") as f:
            hdr = f.read(24)
        if len(hdr) >= 24 and hdr[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", hdr[16:24])
    except Exception:
        pass
    return None, None


_last_screen_size = [1920, 1080]


def _to_abs_xy(x, y, norm=False):
    """Convert pixel or 0..1000 normalized coordinates to absolute screen pixels."""
    xi, yi = float(x), float(y)
    if norm:
        w, h = _last_screen_size[0] or 1920, _last_screen_size[1] or 1080
        return max(0, min(w - 1, int(round(xi * w / 1000.0)))), max(0, min(h - 1, int(round(yi * h / 1000.0))))
    return int(round(xi)), int(round(yi))


def _encode_vision_image(png_path, grid=True, crop=None, native=False):
    """Return a compact data:image/jpeg;base64,... URI for vision models.
    - crop: optional [x1, y1, x2, y2] in 0..1000 normalized coords (cropped at native 4K detail before scaling)
    - grid: overlays a subtle 10x10 cyan coordinate grid (each cell = 100 units on 0..1000)
    - native: when True (e.g. active window or crop), preserves up to 1920px width for crisp fine detail."""
    ff = shutil.which("ffmpeg")
    if ff:
        try:
            with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
                jpg_path = tmp.name
            try:
                filters = []
                if isinstance(crop, (list, tuple)) and len(crop) == 4:
                    x1, y1, x2, y2 = [max(0.0, min(1000.0, float(v))) for v in crop]
                    if x2 > x1 + 10 and y2 > y1 + 10:
                        fx, fy = x1 / 1000.0, y1 / 1000.0
                        fw, fh = (x2 - x1) / 1000.0, (y2 - y1) / 1000.0
                        filters.append(f"crop=iw*{fw:.4f}:ih*{fh:.4f}:iw*{fx:.4f}:ih*{fy:.4f}")
                max_w = 1920 if native else 1440
                filters.append(f"scale='min({max_w},iw)':-1")
                if grid:
                    filters.append("drawgrid=w=iw/10:h=ih/10:t=1:c=cyan@0.26")
                r = subprocess.run(
                    [ff, "-y", "-loglevel", "error", "-i", str(png_path),
                     "-vf", ",".join(filters), "-q:v", "4", jpg_path],
                    capture_output=True, timeout=10,
                )
                if r.returncode == 0 and os.path.exists(jpg_path) and os.path.getsize(jpg_path) > 0:
                    data = Path(jpg_path).read_bytes()
                    return "data:image/jpeg;base64," + base64.b64encode(data).decode("ascii")
            finally:
                try:
                    os.unlink(jpg_path)
                except OSError:
                    pass
        except Exception:
            pass
    try:
        raw = Path(png_path).read_bytes()
        if len(raw) <= 2_500_000:
            return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")
    except Exception:
        pass
    return None


def _kwin_exec(js_code, tag):
    """Run an ephemeral KWin 6 Wayland script via qdbus6 and collect lines tagged with `tag` from kwin journal."""
    qd = shutil.which("qdbus6")
    if not qd:
        return []
    script_name = f"theta_{tag}_{int(time.time() * 1000) % 100000}"
    p = None
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f:
            f.write(js_code)
            p = f.name
        sid = subprocess.check_output(
            [qd, "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript", p, script_name],
            text=True, timeout=4, stderr=subprocess.DEVNULL,
        ).strip()
        if sid and sid != "-1":
            subprocess.run(
                [qd, "org.kde.KWin", f"/Scripting/Script{sid}", "org.kde.kwin.Script.run"],
                check=False, timeout=4, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            time.sleep(0.04)
            subprocess.run(
                [qd, "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", script_name],
                check=False, timeout=4, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        out = subprocess.check_output(
            ["journalctl", "--user", "-u", "plasma-kwin_wayland", "-n", "40", "--no-pager", "-o", "cat"],
            text=True, timeout=4, stderr=subprocess.DEVNULL,
        )
        prefix = f"{tag}:"
        return [ln.split(prefix, 1)[1].strip() for ln in out.splitlines() if prefix in ln]
    except Exception:
        return []
    finally:
        if p:
            try:
                os.unlink(p)
            except OSError:
                pass


def _kwin_telemetry():
    """Fast (~100ms) KWin 6 probe returning (active_window_str, cursor_str)."""
    tok = f"THETA_TEL_{int(time.time() * 1000) % 1000000}"
    js = (
        "const w = workspace.activeWindow;\n"
        "const p = workspace.cursorPos;\n"
        "const ws = w ? (w.caption + ' [' + w.resourceClass + ']') : 'none';\n"
        f"print('{tok}:' + ws + '||' + Math.round(p.x) + ',' + Math.round(p.y));\n"
    )
    lines = _kwin_exec(js, tok)
    if not lines:
        return "", ""
    parts = lines[-1].split("||", 1)
    return parts[0].strip(), (parts[1].strip() if len(parts) > 1 else "")


def _feedback_suffix(before_win=""):
    """Concise per-action focus + cursor feedback so Theta knows immediately if a click/key landed or closed a dialog."""
    after_win, cur = _kwin_telemetry()
    bits = []
    if before_win and after_win and before_win != after_win:
        bits.append(f"focus changed: {before_win} -> {after_win}")
    elif after_win:
        bits.append(f"focus: {after_win}")
    if cur:
        bits.append(f"cursor: {cur}")
    return (" [" + " | ".join(bits) + "]") if bits else ""


def _kwin_active_window():
    """Return a concise string describing the currently focused KDE Wayland window, or ''."""
    tok = f"THETA_ACT_{int(time.time() * 1000) % 1000000}"
    js = (
        "const w = workspace.activeWindow;\n"
        f"print('{tok}:' + (w ? (w.caption + ' [' + w.resourceClass + '] @ ' + Math.round(w.x) + ',' + Math.round(w.y) + ' ' + Math.round(w.width) + 'x' + Math.round(w.height)) : 'none'));\n"
    )
    lines = _kwin_exec(js, tok)
    return lines[-1] if lines else ""


_ATSPI_PROBE = r'''
import json, sys
import gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

app_q = (sys.argv[1] if len(sys.argv) > 1 else "").strip().lower()
sw = float(sys.argv[2]) if len(sys.argv) > 2 else 2649.0
sh = float(sys.argv[3]) if len(sys.argv) > 3 else 1490.0
INTERACTIVE = {
    "push button", "toggle button", "menu item", "check menu item", "radio menu item",
    "text", "entry", "password text", "combo box", "page tab", "check box",
    "radio button", "spin button", "slider", "link", "list item", "tree item", "tool bar"
}
desk = Atspi.get_desktop(0)
out = []
seen = set()

def walk(node, depth=0):
    if depth > 14 or len(out) >= 85 or node is None:
        return
    try:
        role = (node.get_role_name() or "").lower()
        name = (node.get_name() or "").strip()
        if role in INTERACTIVE and name:
            comp = node.get_component_iface()
            if comp:
                ext = comp.get_extents(Atspi.CoordType.SCREEN)
                if ext.width > 4 and ext.height > 4 and ext.x >= -10 and ext.y >= -10:
                    cx = round((ext.x + ext.width / 2.0) * 1000.0 / max(1.0, sw))
                    cy = round((ext.y + ext.height / 2.0) * 1000.0 / max(1.0, sh))
                    if 0 <= cx <= 1000 and 0 <= cy <= 1000:
                        key = (role, name[:60], cx // 5, cy // 5)
                        if key not in seen:
                            seen.add(key)
                            out.append({"role": role, "name": name[:80], "x": cx, "y": cy})
        n = node.get_child_count()
        for i in range(min(n, 60)):
            walk(node.get_child_at_index(i), depth + 1)
    except Exception:
        pass

matched_apps = []
for i in range(desk.get_child_count()):
    app = desk.get_child_at_index(i)
    if not app:
        continue
    aname = (app.get_name() or "").strip()
    if app_q and app_q not in aname.lower():
        continue
    matched_apps.append(aname)
    walk(app, 0)
print(json.dumps({"apps": matched_apps, "items": out}))
'''


def _logical_screen_size():
    """Return KDE logical (width, height) matching AT-SPI screen coordinates."""
    kd = shutil.which("kscreen-doctor")
    if kd:
        try:
            r = subprocess.run([kd, "-o"], capture_output=True, text=True, timeout=3)
            clean = re.sub(r"\x1b\[[0-9;]*m", "", r.stdout or "")
            m = re.search(r"Geometry:\s*\d+,\d+\s+(\d+)x(\d+)", clean)
            if m:
                return int(m.group(1)), int(m.group(2))
        except Exception:
            pass
    return _last_screen_size[0] or 1920, _last_screen_size[1] or 1080


def _pc_ui_tree(args, ctx):
    """Inspect native Linux AT-SPI accessibility tree for clickable buttons/inputs with exact 0..1000 coords."""
    _require_primary(ctx)
    app_q = str(args.get("app") or "").strip()
    if not app_q:
        act = _kwin_active_window()
        m = re.search(r"\[([^\]]+)\]", act)
        if m:
            app_q = m.group(1).split(".")[-1]
    lw, lh = _logical_screen_size()
    set_companion("working", f"Reading UI tree ({app_q or 'desktop'})", (ctx or {}).get("bot"), ttl=6.0)
    try:
        res = subprocess.run(
            ["/usr/bin/python3", "-c", _ATSPI_PROBE, app_q, str(lw), str(lh)],
            capture_output=True, text=True, timeout=8,
        )
        if res.returncode != 0:
            raise ToolError(f"AT-SPI UI tree probe failed: {(res.stderr or res.stdout)[:180]}")
        data = json.loads((res.stdout or "{}").strip() or "{}")
        items = data.get("items") or []
        apps = data.get("apps") or []
        if not items:
            return f"No AT-SPI interactive elements exposed for '{app_q or 'desktop'}' (apps seen: {', '.join(apps) or 'none'}). Use pc_screenshot instead."
        lines = [f"UI elements for {', '.join(apps)} (coords are 0..1000 norm for pc_act/pc_mouse_click):"]
        for it in items[:70]:
            lines.append(f"  [{it['role']}] \"{it['name']}\" @ ({it['x']}, {it['y']})")
        return "\n".join(lines)
    finally:
        finish_working()


def _pc_windows(args, ctx):
    _require_primary(ctx)
    tok = f"THETA_WIN_{int(time.time() * 1000) % 1000000}"
    js = (
        "const act = workspace.activeWindow;\n"
        "for (const w of workspace.windowList()) {\n"
        "  if (!w.normalWindow) continue;\n"
        "  const mark = (act && w.internalId === act.internalId) ? '*ACTIVE* ' : '';\n"
        "  const min = w.minimized ? ' (minimized)' : '';\n"
        f"  print('{tok}:' + mark + w.caption + ' [' + w.resourceClass + ']' + min + ' @ ' + Math.round(w.x) + ',' + Math.round(w.y) + ' ' + Math.round(w.width) + 'x' + Math.round(w.height));\n"
        "}\n"
    )
    lines = _kwin_exec(js, tok)
    if not lines:
        return "Could not query KWin Wayland window list."
    return f"Open windows ({len(lines)}):\n" + "\n".join("  " + ln for ln in lines[:30])


def _capture_and_attach(ctx, mode="fullscreen", label="Looking at your screen", grid=None, crop=None, pointer=True):
    spec = shutil.which("spectacle")
    if not spec:
        raise ToolError("spectacle screenshot tool is not installed.")
    set_companion("working", label, (ctx or {}).get("bot"), ttl=8.0)
    data_dir = Path(os.environ.get("PROTOS_DATA") or (HOME / ".local/share/theta-protos"))
    shot_dir = data_dir / "screenshots"
    shot_dir.mkdir(parents=True, exist_ok=True)
    out = shot_dir / f"screen-{int(time.time() * 1000)}.png"
    flag = "-a" if mode == "active" else "-f"
    cmd = [spec, "-b", "-n", flag, "-o", str(out)]
    if pointer:
        cmd.insert(3, "-p")  # include live mouse cursor!
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
    if res.returncode != 0 or not out.exists():
        raise ToolError(f"Screenshot failed (exit {res.returncode}): {(res.stderr or res.stdout)[:200]}")
    w, h = _png_size(out)
    if w and h and mode != "active":
        _last_screen_size[0], _last_screen_size[1] = w, h
    dims = f"{w}x{h}" if w and h else "unknown size"
    want_grid = (mode == "fullscreen" and not crop) if grid is None else bool(grid)
    want_native = (mode == "active" or bool(crop))
    active_win = _kwin_active_window()
    attached = False
    if isinstance(ctx, dict):
        uri = _encode_vision_image(out, grid=want_grid, crop=crop, native=want_native)
        if uri:
            note = (
                f"Desktop {mode} screenshot ({dims} px, cursor visible"
                + (f", cropped {crop}" if crop else "")
                + (", 10x10 cyan grid = 100 units on 0..1000 norm coords" if want_grid else ", clean no-grid detail view")
                + ")."
                + (f" Focused window: {active_win}." if active_win else "")
            )
            ctx.setdefault("_vision_images", []).append({"url": uri, "note": note})
            attached = True
    return out, dims, attached, active_win


def _pc_screenshot(args, ctx):
    _require_primary(ctx)
    mode = (args.get("mode") or "fullscreen").strip().lower()
    grid = args.get("grid")
    crop = args.get("crop")
    pointer = True if args.get("pointer") is None else bool(args.get("pointer"))
    try:
        out, dims, attached, active_win = _capture_and_attach(ctx, mode=mode, grid=grid, crop=crop, pointer=pointer)
        return (
            f"Captured {mode} screenshot ({dims} px, cursor={'on' if pointer else 'off'}) -> {out}."
            + (f" Active window: {active_win}." if active_win else "")
            + (" Image attached." if attached else "")
        )
    finally:
        finish_working()


def _pc_screen_state(args, ctx):
    _require_primary(ctx)
    parts = []
    kd = shutil.which("kscreen-doctor")
    if kd:
        try:
            r = subprocess.run([kd, "-o"], capture_output=True, text=True, timeout=5)
            clean = re.sub(r"\x1b\[[0-9;]*m", "", r.stdout or "")
            lines = [ln.strip() for ln in clean.splitlines() if any(k in ln for k in ("Output:", "Geometry:", "Scale:", "Modes:"))]
            if lines:
                parts.append("Displays:\n" + "\n".join("  " + ln[:120] for ln in lines[:12]))
        except Exception:
            pass
    if not parts and shutil.which("xrandr"):
        try:
            r = subprocess.run(["xrandr", "--current"], capture_output=True, text=True, timeout=5)
            lines = [ln.strip() for ln in (r.stdout or "").splitlines() if " connected" in ln or "*" in ln]
            if lines:
                parts.append("Displays:\n" + "\n".join("  " + ln for ln in lines[:8]))
        except Exception:
            pass
    try:
        r = subprocess.run(
            ["bash", "-lc", "ps -eo comm= --sort=-%cpu | awk '!seen[$0]++' | head -n 18"],
            capture_output=True, text=True, timeout=5,
        )
        procs = [ln.strip() for ln in (r.stdout or "").splitlines() if ln.strip()]
        if procs:
            parts.append("Active processes: " + ", ".join(procs))
    except Exception:
        pass
    return "\n".join(parts) or "Could not query display state."


def _pc_clipboard_get(args, ctx):
    _require_primary(ctx)
    for cmd in (
        ["wl-paste", "--no-newline"],
        ["qdbus6", "org.kde.klipper", "/klipper", "getClipboardContents"],
        ["xclip", "-o", "-selection", "clipboard"],
    ):
        if shutil.which(cmd[0]):
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
            if res.returncode == 0:
                txt = (res.stdout or "")
                return f"Clipboard ({len(txt)} chars):\n{txt[:4000]}" if txt else "Clipboard is empty."
    raise ToolError("No clipboard utility found (need qdbus6, wl-paste, or xclip).")


def _pc_clipboard_set(args, ctx):
    _require_primary(ctx)
    text = str(args.get("text") or "")
    set_companion("working", "Updating clipboard", (ctx or {}).get("bot"), ttl=5.0)
    try:
        if shutil.which("wl-copy"):
            res = subprocess.run(["wl-copy"], input=text, text=True, capture_output=True, timeout=5)
            if res.returncode == 0:
                return f"Copied {len(text)} character(s) to clipboard."
        if shutil.which("qdbus6"):
            res = subprocess.run(
                ["qdbus6", "org.kde.klipper", "/klipper", "setClipboardContents", text],
                capture_output=True, text=True, timeout=5,
            )
            if res.returncode == 0:
                return f"Copied {len(text)} character(s) to clipboard."
        if shutil.which("xclip"):
            res = subprocess.run(["xclip", "-i", "-selection", "clipboard"], input=text, text=True, capture_output=True, timeout=5)
            if res.returncode == 0:
                return f"Copied {len(text)} character(s) to clipboard."
        raise ToolError("Could not write to clipboard (need qdbus6, wl-copy, or xclip).")
    finally:
        finish_working()


def _pc_focus_window(args, ctx):
    """Focus, unminimize, raise, and CONFIRM focus on a KDE Plasma 6 Wayland window by name/class."""
    _require_primary(ctx)
    query = (args.get("query") or "").strip()
    if not query:
        raise ToolError("query is required (app or window title, e.g. 'Krita', 'Obsidian', 'Firefox').")
    maximize = bool(args.get("maximize"))
    set_companion("working", f"Focusing {query[:30]}", (ctx or {}).get("bot"), ttl=5.0)
    try:
        tok = f"THETA_FOC_{int(time.time() * 1000) % 1000000}"
        q_json = json.dumps(query.lower())
        js = (
            f"const q = {q_json};\n"
            "let hit = null;\n"
            "for (const w of workspace.windowList()) {\n"
            "  if (!w.normalWindow) continue;\n"
            "  const hay = (String(w.caption || '') + ' ' + String(w.resourceClass || '')).toLowerCase();\n"
            "  if (hay.includes(q)) { hit = w; break; }\n"
            "}\n"
            "if (hit) {\n"
            "  hit.minimized = false;\n"
            + ("  hit.setMaximize(true, true);\n" if maximize else "")
            + "  workspace.activeWindow = hit;\n"
            f"  print('{tok}:OK|' + hit.caption + ' [' + hit.resourceClass + '] @ ' + Math.round(hit.x) + ',' + Math.round(hit.y) + ' ' + Math.round(hit.width) + 'x' + Math.round(hit.height));\n"
            "} else {\n"
            f"  print('{tok}:MISS');\n"
            "}\n"
        )
        lines = _kwin_exec(js, tok)
        if lines and lines[-1].startswith("OK|"):
            time.sleep(0.15)
            confirmed = _kwin_active_window()
            return f"Focused {lines[-1][3:]}. Confirmed active window: {confirmed or lines[-1][3:]}."
        # Fallback if window isn't open yet: launch it via desktop/binary
        ql = query.lower()
        if shutil.which(ql):
            subprocess.Popen([ql], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return f"No open window matched '{query}', so launched '{ql}'."
        raise ToolError(f"No open window matched '{query}'. Call pc_windows to see exact window titles.")
    finally:
        finish_working()


# --- pc_run guardrail classification (patched) -------------------------------
# Read-only verbs that never need review, plus write-redirect detection that
# ignores harmless 2>/dev/null redirects and pipes into read-only paging tools.
_READ_ONLY_HEAD = re.compile(
    r"^\s*(ls|ll|la|pwd|cat|head|tail|less|more|wc|stat|file|du|df|find|grep|rg|ag|"
    r"which|whereis|type|echo|printf|env|date|whoami|id|uname|uptime|free|ps|pgrep|"
    r"top|htop|lscpu|lsblk|lspci|lsusb|nproc|journalctl|"
    r"systemctl\s+(status|cat|show|list-|is-)"
    r"|git\s+(status|log|diff|show|branch|remote)|python3?\s+-c|node\s+-e|jq|sed\s+-n|"
    r"sort|uniq|cut|tr|awk|diff|cmp|realpath|readlink|tree|basename|dirname|md5sum|sha256sum)\b"
)
# A redirect that actually writes: '>' not preceded by '2' or '&', not '>&N'
_WRITE_REDIRECT = re.compile(r"(?<![2&])>(?!&)(?!\s*/dev/null)")
# Destructive verbs: always guarded no matter where they appear.
# Words that only look scary as file suffixes (.service, .git, ~/service.py)
_SUFFIX_SAFE = re.compile(r"\.(service|socket|target|timer|mount|path|slice|git)\b|\b\w+\.py\b", re.I)
_DESTRUCTIVE = re.compile(
    r"\b(rm|rmdir|shred|truncate|mv|chmod|chown|chgrp|kill|pkill|killall|reboot|shutdown|"
    r"systemctl|service|pacman|yay|paru|apt|apt-get|dnf|pip|pip3|npm|yarn|pnpm|cargo|"
    r"go\s+install|git\s+(push|reset|clean|checkout|revert|commit|merge|rebase))\b",
    re.I,
)
def _strip_suffixes(cmd: str) -> str:
    return _SUFFIX_SAFE.sub("_suffix_probe", cmd)
# Pipes are fine as long as every stage is a read-only consumer.
_PIPE_READERS = re.compile(
    r"^\s*(head|tail|wc|grep|rg|sort|uniq|cut|tr|awk|sed|less|more|cat|jq|column|xxd|nl)\b"
)


# Read-only systemctl invocations get neutralised before the destructive scan.
_SYSTEMCTL_READONLY = re.compile(
    r"\bsystemctl\s+(?:(?:--user|-u)\s+)?"
    r"(?:status|cat|show|list-units|list-unit-files|list-timers|is-active|is-enabled|is-failed)\b"
)


def _guard_trips(cmd: str) -> bool:
    """True only when the command could actually modify files or system state."""
    probe = _SYSTEMCTL_READONLY.sub("readonly_probe", _strip_suffixes(cmd))
    if _DESTRUCTIVE.search(probe):
        return True
    if _WRITE_REDIRECT.search(cmd):
        return True
    if "|" in cmd:
        stages = cmd.split("|")
        if not _READ_ONLY_HEAD.match(stages[0]):
            return True
        return any(not _PIPE_READERS.match(s) for s in stages[1:])
    return False


def _pc_run(args, ctx):
    _require_primary(ctx)
    cmd = (args.get("command") or "").strip()
    if not cmd:
        raise ToolError("command is empty.")
    if BLOCKED_CMD.search(cmd):
        raise ToolError("Refused to run a potentially destructive system command.")
    # Permissions level, set from the chat composer pill (settings key: pc_perm).
    #   request -> every command needs review (always guarded)
    #   default -> ask before anything sensitive (guardrail ON)
    #   auto    -> run read-only freely, guardrail ON for destructive commands
    #   turbo   -> no guardrail at all
    # Falls back to PROTOS_PC_RUN_GUARD / the pc_run_guard setting when unset.
    try:
        from . import db
        perm = db.get_setting("pc_perm")
    except Exception:
        perm = None
    if perm in ("request", "default", "auto", "turbo"):
        guarded = perm in ("request", "default")
    else:
        env_guard = os.environ.get("PROTOS_PC_RUN_GUARD")
        if env_guard == "0":
            guarded = False
        elif env_guard == "1":
            guarded = True
        else:
            try:
                from . import db
                val = db.get_setting("pc_run_guard")
                guarded = True if val is None else bool(val)
            except Exception:
                guarded = True
    if guarded and _guard_trips(cmd):
        raise ToolError(
            "Shell guardrail is ON: this command modifies files or system state. Ask the user to confirm before running it, "
            "or run a read-only inspection command instead."
        )
    cwd = _resolve(args.get("cwd") or "~")
    if not cwd.is_dir():
        raise ToolError(f"Working directory does not exist: {cwd}")
    set_companion("working", f"Running: {cmd[:42]}", (ctx or {}).get("bot"), ttl=20.0)
    try:
        timeout = max(1, min(int(args.get("timeout") or 20), 60))
        allow_net = bool(args.get("network", False))
        try:
            from . import sandbox
            res, sandboxed = sandbox.run_shell(cmd, cwd, timeout=timeout, network=allow_net)
        except subprocess.TimeoutExpired:
            raise ToolError(f"Command timed out after {timeout}s: {cmd}") from None
        except RuntimeError as e:
            raise ToolError(str(e)) from None
        out = (res.stdout or "") + (("\n[stderr]\n" + res.stderr) if res.stderr else "")
        out = out.strip() or "(no output)"
        tag = " [sandboxed:bwrap]" if sandboxed else ""
        return f"Exit code: {res.returncode}{tag}\n{out}"
    finally:
        finish_working()


def _pc_system_info(args, ctx):
    _require_primary(ctx)
    res = subprocess.run(
        ["bash", "-lc", "uname -srm; uptime -p; free -h | sed -n '1,2p'; df -h ~ | tail -n 1"],
        capture_output=True, text=True, timeout=10,
    )
    return (res.stdout or res.stderr or "No info").strip()


# ---- Layer 2: Direct Linux uinput Absolute Pointer + ydotool Keyboard -------
# ydotool 1.0.4 implements --absolute using relative moves, which libinput's pointer acceleration warps
# on KDE Wayland. A direct EV_ABS uinput virtual pointer bypasses acceleration completely for 100%
# exact 0..10000 normalized positioning AND 120Hz smooth multi-point drawing strokes!

_UINPUT_MAX = 10000
_EV_SYN, _EV_KEY, _EV_REL, _EV_ABS = 0x00, 0x01, 0x02, 0x03
_SYN_REPORT = 0x00
_ABS_X, _ABS_Y = 0x00, 0x01
_REL_WHEEL = 0x08
_BTN_MAP = {"left": 0x110, "right": 0x111, "middle": 0x112}
_UI_SET_EVBIT = 0x40045564
_UI_SET_KEYBIT = 0x40045565
_UI_SET_RELBIT = 0x40045566
_UI_SET_ABSBIT = 0x40045567
_UI_SET_PROPBIT = 0x4004556E
_UI_DEV_SETUP = 0x405C5503
_UI_ABS_SETUP = 0x401C5504
_UI_DEV_CREATE = 0x5501
_INPUT_PROP_DIRECT = 0x01


class _UInputPointer:
    def __init__(self):
        self._lock = threading.Lock()
        self._fd = None

    def _ensure(self):
        if self._fd is not None:
            return self._fd
        fd = os.open("/dev/uinput", os.O_WRONLY | os.O_NONBLOCK)
        try:
            for ev in (_EV_SYN, _EV_KEY, _EV_REL, _EV_ABS):
                fcntl.ioctl(fd, _UI_SET_EVBIT, ev)
            for btn in _BTN_MAP.values():
                fcntl.ioctl(fd, _UI_SET_KEYBIT, btn)
            fcntl.ioctl(fd, _UI_SET_RELBIT, _REL_WHEEL)
            fcntl.ioctl(fd, _UI_SET_ABSBIT, _ABS_X)
            fcntl.ioctl(fd, _UI_SET_ABSBIT, _ABS_Y)
            fcntl.ioctl(fd, _UI_SET_PROPBIT, _INPUT_PROP_DIRECT)
            for axis in (_ABS_X, _ABS_Y):
                abs_setup = struct.pack("=H2x6i", axis, 0, 0, _UINPUT_MAX, 0, 0, 0)
                fcntl.ioctl(fd, _UI_ABS_SETUP, abs_setup)
            dev_setup = struct.pack("=4H80sI", 0x03, 0x1234, 0x5678, 1, b"Theta Virtual Pointer", 0)
            fcntl.ioctl(fd, _UI_DEV_SETUP, dev_setup)
            fcntl.ioctl(fd, _UI_DEV_CREATE)
            time.sleep(0.25)  # let KWin/libinput attach the new virtual input device
            self._fd = fd
            return fd
        except Exception:
            try:
                os.close(fd)
            except OSError:
                pass
            raise

    def _emit(self, fd, ev_type, code, value):
        os.write(fd, struct.pack("=qqHHi", 0, 0, ev_type, code, int(value)))

    def _syn(self, fd):
        self._emit(fd, _EV_SYN, _SYN_REPORT, 0)

    def move_norm(self, nx, ny):
        """Move cursor to exact normalized 0..1000 coordinates."""
        ux = max(0, min(_UINPUT_MAX, int(round(float(nx) * _UINPUT_MAX / 1000.0))))
        uy = max(0, min(_UINPUT_MAX, int(round(float(ny) * _UINPUT_MAX / 1000.0))))
        with self._lock:
            fd = self._ensure()
            self._emit(fd, _EV_ABS, _ABS_X, ux)
            self._emit(fd, _EV_ABS, _ABS_Y, uy)
            self._syn(fd)

    def click(self, button="left", double=False):
        code = _BTN_MAP.get((button or "left").lower(), 0x110)
        with self._lock:
            fd = self._ensure()
            for i in range(2 if double else 1):
                self._emit(fd, _EV_KEY, code, 1)
                self._syn(fd)
                time.sleep(0.025)
                self._emit(fd, _EV_KEY, code, 0)
                self._syn(fd)
                if double and i == 0:
                    time.sleep(0.06)

    def scroll(self, delta):
        with self._lock:
            fd = self._ensure()
            self._emit(fd, _EV_REL, _REL_WHEEL, int(delta))
            self._syn(fd)

    def stroke_norm(self, norm_pts, button="left", steps_per_seg=10, step_ms=10):
        code = _BTN_MAP.get((button or "left").lower(), 0x110)
        u_pts = [
            (max(0, min(_UINPUT_MAX, int(round(float(p[0]) * _UINPUT_MAX / 1000.0)))),
             max(0, min(_UINPUT_MAX, int(round(float(p[1]) * _UINPUT_MAX / 1000.0)))))
            for p in norm_pts
        ]
        delay = max(0.004, min(float(step_ms) / 1000.0, 0.06))
        n_sub = max(1, min(int(steps_per_seg), 24)) if len(u_pts) <= 16 else 2
        with self._lock:
            fd = self._ensure()
            self._emit(fd, _EV_ABS, _ABS_X, u_pts[0][0])
            self._emit(fd, _EV_ABS, _ABS_Y, u_pts[0][1])
            self._syn(fd)
            time.sleep(0.025)
            self._emit(fd, _EV_KEY, code, 1)
            self._syn(fd)
            try:
                for i in range(len(u_pts) - 1):
                    ax, ay = u_pts[i]
                    bx, by = u_pts[i + 1]
                    for s in range(1, n_sub + 1):
                        mx = int(round(ax + (bx - ax) * s / n_sub))
                        my = int(round(ay + (by - ay) * s / n_sub))
                        self._emit(fd, _EV_ABS, _ABS_X, mx)
                        self._emit(fd, _EV_ABS, _ABS_Y, my)
                        self._syn(fd)
                        time.sleep(delay)
            finally:
                self._emit(fd, _EV_KEY, code, 0)
                self._syn(fd)


_uinput_ptr = _UInputPointer()


def _to_norm_xy(x, y, norm=False):
    """Convert either 0..1000 normalized coords or physical screen pixels to 0..1000 normalized coords."""
    if norm:
        return max(0.0, min(1000.0, float(x))), max(0.0, min(1000.0, float(y)))
    w, h = _last_screen_size[0] or 1920, _last_screen_size[1] or 1080
    return max(0.0, min(1000.0, float(x) * 1000.0 / w)), max(0.0, min(1000.0, float(y) * 1000.0 / h))


def _ptr_move(x, y, norm=False):
    nx, ny = _to_norm_xy(x, y, norm=norm)
    try:
        _uinput_ptr.move_norm(nx, ny)
        return _to_abs_xy(nx, ny, norm=True)
    except Exception:
        ax, ay = _to_abs_xy(nx, ny, norm=True)
        _ydotool(["mousemove", "--absolute", "-x", str(ax), "-y", str(ay)])
        return ax, ay


def _ptr_click(button="left", double=False):
    try:
        _uinput_ptr.click(button=button, double=double)
        return
    except Exception:
        code = {"left": "0xC0", "right": "0xC1", "middle": "0xC2"}.get((button or "left").lower(), "0xC0")
        for _ in range(2 if double else 1):
            _ydotool(["click", code])


def _ptr_scroll(delta):
    try:
        _uinput_ptr.scroll(delta)
        return
    except Exception:
        _ydotool(["mousemove", "--wheel", "-x", "0", "-y", str(int(delta))])


def _ydotool(cmd_args):
    yd = shutil.which("ydotool")
    if not yd:
        raise ToolError(
            "ydotool isn't installed yet for Wayland mouse/keyboard control. "
            "Install it once with: sudo pacman -S ydotool && systemctl --user enable --now ydotool"
        )
    env = dict(os.environ)
    if not env.get("YDOTOOL_SOCKET"):
        uid = os.getuid()
        for cand in (f"/run/user/{uid}/.ydotool_socket", "/tmp/.ydotool_socket"):
            if os.path.exists(cand):
                env["YDOTOOL_SOCKET"] = cand
                break
    res = subprocess.run([yd] + cmd_args, capture_output=True, text=True, timeout=10, env=env)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()
        raise ToolError(f"ydotool failed (is ydotoold running?): {err[:180]}")
    return res.stdout.strip()


def _pc_mouse_move(args, ctx):
    _require_primary(ctx)
    norm = bool(args.get("norm"))
    ax, ay = _ptr_move(args["x"], args["y"], norm=norm)
    set_companion("working", f"Moving cursor ({ax}, {ay})", (ctx or {}).get("bot"), x=ax, y=ay, ttl=2.5)
    return f"Moved cursor to ({ax}, {ay})." + _feedback_suffix()


def _ydotool_stroke(points, ctx, button="left", norm=True, steps_per_seg=10, step_ms=10):
    """Real press -> smooth interpolated move -> release stroke via direct uinput EV_ABS (pixel-exact, zero acceleration)."""
    if not points or len(points) < 2:
        raise ToolError("stroke/drag needs at least 2 [x, y] points.")
    norm_pts = [_to_norm_xy(pt[0], pt[1], norm=norm) for pt in points[:200]]
    p0 = _to_abs_xy(norm_pts[0][0], norm_pts[0][1], norm=True)
    p1 = _to_abs_xy(norm_pts[-1][0], norm_pts[-1][1], norm=True)
    set_companion("working", f"Drawing/dragging ({len(norm_pts)} pts)", (ctx or {}).get("bot"), x=p0[0], y=p0[1], ripple=True, ttl=8.0)
    try:
        _uinput_ptr.stroke_norm(norm_pts, button=button, steps_per_seg=steps_per_seg, step_ms=step_ms)
    except Exception:
        # Fallback to ydotool if /dev/uinput is unavailable
        btn = (button or "left").strip().lower()
        down = {"left": "0x40", "right": "0x41", "middle": "0x42"}.get(btn, "0x40")
        up = {"left": "0x80", "right": "0x81", "middle": "0x82"}.get(btn, "0x80")
        abs_pts = [_to_abs_xy(pt[0], pt[1], norm=True) for pt in norm_pts]
        _ydotool(["mousemove", "--absolute", "-x", str(abs_pts[0][0]), "-y", str(abs_pts[0][1])])
        _ydotool(["click", down])
        try:
            for ax, ay in abs_pts[1:]:
                _ydotool(["mousemove", "--absolute", "-x", str(ax), "-y", str(ay)])
                time.sleep(0.015)
        finally:
            _ydotool(["click", up])
    set_companion("working", f"Finished stroke at {p1}", (ctx or {}).get("bot"), x=p1[0], y=p1[1], ttl=2.0)
    return p0, p1, len(norm_pts)


def _pc_mouse_stroke(args, ctx):
    """Draw a continuous multi-point stroke or drag (press -> smooth move through all points -> release)."""
    _require_primary(ctx)
    pts = args.get("points")
    if not isinstance(pts, list) or len(pts) < 2:
        raise ToolError("points must be a list of at least 2 [x, y] pairs, e.g. [[300,400],[500,350],[700,400]].")
    norm = True if args.get("norm") is None else bool(args.get("norm"))
    button = args.get("button") or "left"
    step_ms = int(args.get("step_ms") or 14)
    try:
        before_win, _ = _kwin_telemetry()
        p0, p1, n = _ydotool_stroke(pts, ctx, button=button, norm=norm, step_ms=step_ms)
        msg = f"Completed continuous {button} stroke across {n} points from {p0} to {p1}." + _feedback_suffix(before_win)
        if args.get("screenshot"):
            time.sleep(0.3)
            try:
                _out, dims, attached, active_win = _capture_and_attach(ctx, mode="active", grid=False, label="Checking stroke")
                if attached:
                    msg += f" Active window screenshot ({dims}, clean) attached."
                if active_win:
                    msg += f" Active window: {active_win}."
            except Exception:
                pass
        return msg
    finally:
        finish_working()


def _pc_mouse_click(args, ctx):
    _require_primary(ctx)
    x = args.get("x")
    y = args.get("y")
    norm = bool(args.get("norm"))
    btn = (args.get("button") or "left").strip().lower()
    before_win, _ = _kwin_telemetry()
    if x is not None and y is not None:
        ax, ay = _ptr_move(x, y, norm=norm)
        set_companion("working", f"Clicking ({ax}, {ay})", (ctx or {}).get("bot"), x=ax, y=ay, ripple=True, ttl=2.5)
        time.sleep(0.025)
    else:
        ax = ay = None
        set_companion("working", f"Clicking ({btn})", (ctx or {}).get("bot"), ripple=True, ttl=2.5)
    _ptr_click(button=btn, double=bool(args.get("double")))
    time.sleep(0.08)
    msg = f"Clicked {btn}" + (f" at ({ax}, {ay})" if ax is not None else "") + (" (double)" if args.get("double") else "") + "." + _feedback_suffix(before_win)
    if args.get("screenshot"):
        time.sleep(0.35)
        try:
            _out, dims, attached, active_win = _capture_and_attach(ctx, label="Verifying click")
            if attached:
                msg += f" Verification screenshot ({dims}) attached."
            if active_win:
                msg += f" Active window: {active_win}."
        except Exception:
            pass
    return msg


def _pc_act(args, ctx):
    """Execute a multi-step GUI sequence in one turn (click, double_click, right_click, drag, stroke, move, scroll, type, paste, key, wait)
    and optionally capture a verification screenshot right after."""
    _require_primary(ctx)
    steps = args.get("steps")
    if not isinstance(steps, list) or not steps:
        raise ToolError("steps must be a non-empty list of actions, e.g. [{'action':'click','x':500,'y':500}, {'action':'paste','text':'hello'}, {'action':'key','keys':'enter'}].")
    default_norm = True if args.get("norm") is None else bool(args.get("norm"))
    want_shot = True if args.get("screenshot") is None else bool(args.get("screenshot"))
    done = []
    before_win, _ = _kwin_telemetry()
    try:
        for st in steps[:16]:
            if not isinstance(st, dict):
                continue
            act = str(st.get("action") or "").strip().lower()
            norm = default_norm if st.get("norm") is None else bool(st.get("norm"))
            if act in ("click", "double_click", "right_click"):
                x, y = st.get("x"), st.get("y")
                btn = "right" if act == "right_click" else str(st.get("button") or "left").lower()
                if x is not None and y is not None:
                    ax, ay = _ptr_move(x, y, norm=norm)
                    set_companion("working", f"Clicking ({ax}, {ay})", (ctx or {}).get("bot"), x=ax, y=ay, ripple=True, ttl=3.0)
                    time.sleep(0.025)
                else:
                    ax = ay = None
                _ptr_click(button=btn, double=(act == "double_click" or bool(st.get("double"))))
                done.append(f"{act}({ax},{ay})" if ax is not None else act)
            elif act == "drag":
                p0, p1, _n = _ydotool_stroke([[st["x1"], st["y1"]], [st["x2"], st["y2"]]], ctx,
                                             button=st.get("button") or "left", norm=norm,
                                             steps_per_seg=int(st.get("steps") or 10))
                done.append(f"drag({p0}->{p1})")
            elif act == "stroke":
                p0, p1, n = _ydotool_stroke(st.get("points") or [], ctx,
                                            button=st.get("button") or "left", norm=norm,
                                            step_ms=int(st.get("step_ms") or 12))
                done.append(f"stroke({n}pts {p0}->{p1})")
            elif act == "move":
                ax, ay = _ptr_move(st["x"], st["y"], norm=norm)
                set_companion("working", f"Moving ({ax}, {ay})", (ctx or {}).get("bot"), x=ax, y=ay, ttl=2.0)
                done.append(f"move({ax},{ay})")
            elif act == "scroll":
                delta = int(st.get("delta") or -5)
                if st.get("x") is not None and st.get("y") is not None:
                    _ptr_move(st["x"], st["y"], norm=norm)
                _ptr_scroll(delta)
                done.append(f"scroll({delta})")
            elif act == "type":
                txt = str(st.get("text") or "")
                if txt:
                    _ydotool(["type", "--", txt])
                    done.append(f"type({len(txt)} chars)")
            elif act == "paste":
                txt = str(st.get("text") or "")
                if txt:
                    _pc_clipboard_set({"text": txt}, ctx)
                    time.sleep(0.08)
                    _pc_press_key({"keys": "ctrl+v"}, ctx)
                    done.append(f"paste({len(txt)} chars)")
            elif act == "key":
                keys = str(st.get("keys") or "").strip()
                if keys:
                    _pc_press_key({"keys": keys}, ctx)
                    done.append(f"key({keys})")
            elif act == "wait":
                sec = max(0.05, min(float(st.get("seconds") or 0.4), 5.0))
                time.sleep(sec)
                done.append(f"wait({sec}s)")
            time.sleep(0.1)
        summary = "Executed: " + " -> ".join(done) + "." + _feedback_suffix(before_win)
        if want_shot:
            time.sleep(0.35)
            try:
                shot_mode = str(args.get("screenshot_mode") or "fullscreen")
                _out, dims, attached, active_win = _capture_and_attach(ctx, mode=shot_mode, label="Checking screen")
                if attached:
                    summary += f" Post-action screenshot ({dims}, cursor visible) attached."
                if active_win:
                    summary += f" Active window: {active_win}."
            except Exception:
                pass
        return summary
    finally:
        finish_working()


def _pc_type_text(args, ctx):
    _require_primary(ctx)
    text = str(args.get("text") or "")
    if not text:
        raise ToolError("text is empty.")
    set_companion("working", "Typing on desktop...", (ctx or {}).get("bot"), ttl=8.0)
    try:
        before_win, _ = _kwin_telemetry()
        _ydotool(["type", "--", text])
        return f"Typed {len(text)} character(s)." + _feedback_suffix(before_win)
    finally:
        finish_working()


def _pc_mouse_scroll(args, ctx):
    _require_primary(ctx)
    delta = int(args.get("delta") or -3)
    x, y = args.get("x"), args.get("y")
    norm = bool(args.get("norm"))
    if x is not None and y is not None:
        ax, ay = _ptr_move(x, y, norm=norm)
        set_companion("working", f"Scrolling at ({ax}, {ay})", (ctx or {}).get("bot"), x=ax, y=ay, ttl=2.5)
    else:
        set_companion("working", "Scrolling", (ctx or {}).get("bot"), ttl=2.5)
    _ptr_scroll(delta)
    return f"Scrolled {'up' if delta > 0 else 'down'} ({delta} steps)."


_KEYMAP = {
    "esc": "1", "escape": "1",
    "1": "2", "2": "3", "3": "4", "4": "5", "5": "6", "6": "7", "7": "8", "8": "9", "9": "10", "0": "11",
    "minus": "12", "equal": "13", "backspace": "14", "tab": "15",
    "q": "16", "w": "17", "e": "18", "r": "19", "t": "20", "y": "21", "u": "22", "i": "23", "o": "24", "p": "25",
    "enter": "28", "return": "28", "ctrl": "29",
    "a": "30", "s": "31", "d": "32", "f": "33", "g": "34", "h": "35", "j": "36", "k": "37", "l": "38",
    "shift": "42",
    "z": "44", "x": "45", "c": "46", "v": "47", "b": "48", "n": "49", "m": "50",
    "comma": "51", "dot": "52", "slash": "53", "alt": "56", "space": "57",
    "f1": "59", "f2": "60", "f3": "61", "f4": "62", "f5": "63", "f6": "64",
    "f7": "65", "f8": "66", "f9": "67", "f10": "68", "f11": "87", "f12": "88",
    "home": "102", "up": "103", "pageup": "104", "left": "105", "right": "106",
    "end": "107", "down": "108", "pagedown": "109", "insert": "110", "delete": "111",
    "super": "125", "meta": "125",
}


def _pc_press_key(args, ctx):
    _require_primary(ctx)
    combo = (args.get("keys") or "").strip().lower()
    if not combo:
        raise ToolError("keys is required, e.g. 'enter', 'ctrl+c', 'alt+tab'.")
    parts = [p.strip() for p in combo.split("+") if p.strip()]
    codes = []
    for p in parts:
        if p not in _KEYMAP:
            raise ToolError(f"Unsupported key '{p}'. Supported: {', '.join(sorted(_KEYMAP))}")
        codes.append(_KEYMAP[p])
    seq = [f"{c}:1" for c in codes] + [f"{c}:0" for c in reversed(codes)]
    before_win, _ = _kwin_telemetry()
    set_companion("working", f"Pressing {combo}", (ctx or {}).get("bot"), ttl=6.0)
    _ydotool(["key"] + seq)
    time.sleep(0.08)
    return f"Pressed {combo}." + _feedback_suffix(before_win)


# ---- Live PC Screen Casting & Remote Takeover (for phone / web "Theta's screen") ----
_live_cap_lock = threading.Lock()
_live_ring_lock = threading.Lock()
_live_ring = {"data": None, "size": None, "ts": 0.0, "width": 720, "last_req": 0.0, "running": False}
_LIVE_KEY_ALIAS = {
    "Enter": "enter", "Tab": "tab", "Backspace": "backspace", "Delete": "delete",
    "Escape": "esc", "ArrowUp": "up", "ArrowDown": "down", "ArrowLeft": "left",
    "ArrowRight": "right", "PageUp": "pageup", "PageDown": "pagedown",
    "Home": "home", "End": "end", "Space": "space",
}


def _pc_stream_pump():
    """On-demand background capture loop: stays active only while a viewer is watching (<4s idle)."""
    try:
        while True:
            with _live_ring_lock:
                if time.monotonic() - _live_ring["last_req"] > 4.0:
                    _live_ring["running"] = False
                    return
                w = _live_ring["width"] or 720
            try:
                data, size = capture_live_jpeg(width=w, quality=58)
                with _live_ring_lock:
                    _live_ring["data"] = data
                    _live_ring["size"] = size
                    _live_ring["ts"] = time.monotonic()
            except Exception:
                time.sleep(0.5)
            time.sleep(0.18)
    finally:
        with _live_ring_lock:
            _live_ring["running"] = False


def get_live_frame_fast(width=720, quality=58):
    """Return the latest PC JPEG frame immediately from the on-demand ring buffer (spawns pump if idle)."""
    now = time.monotonic()
    need_sync = False
    with _live_ring_lock:
        _live_ring["last_req"] = now
        _live_ring["width"] = max(360, min(1280, int(width or 720)))
        if not _live_ring["running"]:
            _live_ring["running"] = True
            threading.Thread(target=_pc_stream_pump, name="pc-live-pump", daemon=True).start()
        if _live_ring["data"] and (now - _live_ring["ts"] < 2.5):
            return _live_ring["data"], dict(_live_ring["size"])
        need_sync = True
    if need_sync:
        data, size = capture_live_jpeg(width=width, quality=quality)
        with _live_ring_lock:
            _live_ring["data"] = data
            _live_ring["size"] = size
            _live_ring["ts"] = time.monotonic()
        return data, size


def live_state():
    """Fast non-blocking snapshot of local PC live-casting availability and status."""
    if not enabled():
        return {"active": False, "mode": "pc", "url": "", "title": "", "ts": None, "busy": False}
    comp = get_companion()
    busy = comp.get("state") == "working"
    label = (comp.get("label") or "").strip()
    title = label if (busy and label) else "Your PC desktop"
    return {
        "active": True,
        "mode": "pc",
        "url": "",
        "title": title,
        "label": label,
        "ts": round(comp.get("updated_at") or time.time(), 3),
        "busy": busy,
    }


def capture_live_jpeg(width=720, quality=58):
    """Capture the live PC desktop (with cursor) as a scaled JPEG for streaming to the phone."""
    if not enabled():
        raise ToolError("Local PC screen casting is disabled on this server.")
    spec = shutil.which("spectacle")
    if not spec:
        raise ToolError("spectacle screenshot tool is not installed.")
    ff = shutil.which("ffmpeg")
    with _live_cap_lock:
        png_path = None
        jpg_path = None
        try:
            with tempfile.NamedTemporaryFile(prefix="theta_live_", suffix=".png", delete=False) as tf:
                png_path = tf.name
            res = subprocess.run(
                [spec, "-b", "-n", "-p", "-f", "-o", png_path],
                capture_output=True, text=True, timeout=10,
            )
            if res.returncode != 0 or not os.path.exists(png_path) or os.path.getsize(png_path) == 0:
                raise ToolError(f"PC screenshot failed (exit {res.returncode}): {(res.stderr or res.stdout)[:160]}")
            raw_w, raw_h = _png_size(Path(png_path))
            if raw_w and raw_h:
                _last_screen_size[0], _last_screen_size[1] = raw_w, raw_h
            out_w = min(int(width), raw_w) if raw_w else int(width)
            out_h = round(raw_h * (out_w / raw_w)) if (raw_w and raw_h) else round(out_w * 9 / 16)
            if ff:
                with tempfile.NamedTemporaryFile(prefix="theta_live_", suffix=".jpg", delete=False) as jf:
                    jpg_path = jf.name
                qv = max(2, min(14, int(round(14 - (int(quality) / 100.0) * 11))))
                r = subprocess.run(
                    [ff, "-y", "-loglevel", "error", "-i", png_path,
                     "-vf", f"scale='min({int(width)},iw)':-2", "-q:v", str(qv), jpg_path],
                    capture_output=True, timeout=8,
                )
                if r.returncode == 0 and os.path.exists(jpg_path) and os.path.getsize(jpg_path) > 0:
                    data = Path(jpg_path).read_bytes()
                    return data, {"width": out_w, "height": out_h}
            data = Path(png_path).read_bytes()
            return data, {"width": raw_w or out_w, "height": raw_h or out_h}
        finally:
            for fp in (png_path, jpg_path):
                if fp:
                    try:
                        os.unlink(fp)
                    except OSError:
                        pass


def live_act(a):
    """Execute a user remote-control action from the phone on the real PC desktop."""
    if not enabled():
        raise ToolError("Local PC remote control is disabled on this server.")
    kind = a["type"]
    if kind == "tap":
        ax, ay = _ptr_move(a["x"] * 1000.0, a["y"] * 1000.0, norm=True)
        set_companion("working", "Phone tap", x=ax, y=ay, ripple=True, ttl=1.5)
        _ptr_click("left")
    elif kind == "scroll":
        raw = -int(round(a["dy"] * 6))
        if raw == 0 and a["dy"] != 0:
            raw = -1 if a["dy"] > 0 else 1
        _ptr_scroll(max(-12, min(12, raw)))
    elif kind == "type":
        _ydotool(["type", "--", a["text"]])
    elif kind == "key":
        kname = _LIVE_KEY_ALIAS.get(a["key"])
        code = _KEYMAP.get(kname or "")
        if not code:
            raise ToolError(f"Unsupported PC key: {a['key']}")
        _ydotool(["key", f"{code}:1", f"{code}:0"])
    elif kind == "back":
        _ydotool(["key", f"{_KEYMAP['alt']}:1", f"{_KEYMAP['left']}:1", f"{_KEYMAP['left']}:0", f"{_KEYMAP['alt']}:0"])
    elif kind == "reload":
        _ydotool(["key", f"{_KEYMAP['ctrl']}:1", f"{_KEYMAP['r']}:1", f"{_KEYMAP['r']}:0", f"{_KEYMAP['ctrl']}:0"])
    elif kind == "goto":
        _pc_open({"target": a["url"]}, {"bot": "theta"})
    else:
        raise ToolError(f"Unsupported PC action: {kind}")
    st = live_state()
    return {"ok": True, "mode": "pc", "url": "", "title": st.get("title") or "Your PC desktop", "dialogs": []}


# ---- HTTP Routes for Electron Matrix Dot Companion Overlay ------------------
def _r_companion(req, start):
    from .app import respond_json
    return respond_json(start, get_companion())


def _r_companion_dismiss(req, start):
    from .app import respond_json
    with _comp_lock:
        if _comp["state"] == "attention":
            _comp["state"] = "idle"
            _comp["label"] = ""
            _comp["seq"] += 1
    return respond_json(start, {"ok": True})


def _r_companion_test(req, start):
    from .app import respond_json
    b = req.json() or {}
    set_companion(
        b.get("state") or "attention",
        b.get("label") or "Hey! Ready whenever you need me.",
        bot=b.get("agent") or "theta",
        x=b.get("x"),
        y=b.get("y"),
        ripple=bool(b.get("ripple")),
        ttl=0.0 if (b.get("state") or "attention") == "attention" else 8.0,
    )
    return respond_json(start, get_companion())


# ---- Managed Local Ollama API (status, auto-start, background model pull) ---
OLLAMA_HOST_URL = "http://127.0.0.1:11434"
_ollama_lock = threading.Lock()
_ollama_pull = {"active": False, "model": "", "status": "", "pct": 0, "error": ""}


def _ollama_running():
    try:
        with urllib.request.urlopen(OLLAMA_HOST_URL + "/api/tags", timeout=1.2) as r:
            return r.status == 200
    except Exception:
        return False


def _ollama_models():
    try:
        with urllib.request.urlopen(OLLAMA_HOST_URL + "/api/tags", timeout=2.0) as r:
            data = json.loads(r.read() or b"{}")
            out = []
            for m in data.get("models") or []:
                sz = round((m.get("size") or 0) / (1024 ** 3), 1)
                out.append({"name": m.get("name") or "", "size_gb": sz})
            return out
    except Exception:
        return []


def _ollama_start():
    bin_path = shutil.which("ollama")
    if not bin_path:
        return False, "Ollama is not installed on this PC."
    if _ollama_running():
        return True, "already running"
    data_dir = Path(os.environ.get("PROTOS_DATA") or (HOME / ".local/share/theta-protos"))
    data_dir.mkdir(parents=True, exist_ok=True)
    log_f = open(data_dir / "ollama.log", "ab")
    env = dict(os.environ, OLLAMA_HOST="127.0.0.1:11434", OLLAMA_CONTEXT_LENGTH=os.environ.get("OLLAMA_CONTEXT_LENGTH") or "32768")
    subprocess.Popen([bin_path, "serve"], stdout=log_f, stderr=log_f, env=env, start_new_session=True)
    for _ in range(25):
        if _ollama_running():
            return True, "started"
        time.sleep(0.2)
    return False, "Ollama started but did not respond on 127.0.0.1:11434 yet."


def _ik_llama_models():
    ik_base = (os.environ.get("IK_LLAMA_URL") or "http://127.0.0.1:8090/v1").strip().rstrip("/")
    try:
        with urllib.request.urlopen(ik_base + "/models", timeout=0.6) as resp:
            if resp.status != 200:
                return []
            j = json.loads(resp.read() or b"{}")
            out = []
            for m in j.get("data") or []:
                mid = str(m.get("id") or "").strip()
                if mid:
                    # Clean basename if llama-server returns a path
                    short = Path(mid).stem if "/" in mid else mid
                    out.append({"name": f"ik:{short}", "size_gb": 0, "family": "ik_llama-vulkan"})
            return out or [{"name": "ik:qwen4-35b-a3b", "size_gb": 0, "family": "ik_llama-vulkan"}]
    except Exception:  # noqa: BLE001
        return []


def ollama_status():
    installed = bool(shutil.which("ollama"))
    running = _ollama_running() if installed else False
    models_list = _ollama_models() if running else []
    models_list.extend(_ik_llama_models())
    with _ollama_lock:
        pull = dict(_ollama_pull)
    return {
        "installed": installed,
        "running": running,
        "url": os.environ.get("LOCAL_LLM_URL") or (OLLAMA_HOST_URL + "/v1"),
        "default_model": os.environ.get("LOCAL_LLM_MODEL") or (models_list[0]["name"] if models_list else "qwen3:14b"),
        "models": models_list,
        "pulling": pull,
    }


def _pull_worker(model_name):
    try:
        ok, err = _ollama_start()
        if not ok:
            with _ollama_lock:
                _ollama_pull.update(active=False, status="failed", error=err)
            return
        req = urllib.request.Request(
            OLLAMA_HOST_URL + "/api/pull",
            data=json.dumps({"name": model_name, "stream": True}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1800) as resp:
            for raw in resp:
                line = raw.decode("utf-8", "replace").strip()
                if not line:
                    continue
                try:
                    j = json.loads(line)
                except ValueError:
                    continue
                if j.get("error"):
                    err_s = str(j["error"])
                    # If an hf.co/<owner>/<repo>:<tag> pull 400s (repo doesn't have that exact quant tag), retry with default quant
                    if name.startswith("hf.co/") and ":" in name and ("400" in err_s or "manifest" in err_s.lower()):
                        bare = name.rsplit(":", 1)[0]
                        with _ollama_lock:
                            _ollama_pull.update(model=bare, status="retrying default quant…", pct=0, error="")
                        _pull_worker(bare)
                        return
                    with _ollama_lock:
                        _ollama_pull.update(active=False, status="error", error=err_s[:180])
                    return
                tot = int(j.get("total") or 0)
                done = int(j.get("completed") or 0)
                pct = int(round((done / tot) * 100)) if tot > 0 else _ollama_pull.get("pct", 0)
                with _ollama_lock:
                    _ollama_pull.update(status=str(j.get("status") or "downloading")[:80], pct=min(100, pct))
        with _ollama_lock:
            _ollama_pull.update(active=False, status="ready", pct=100, error="")
    except Exception as e:
        with _ollama_lock:
            _ollama_pull.update(active=False, status="error", error=str(e)[:180])


def _r_ollama(req, start):
    from .app import respond_json
    return respond_json(start, ollama_status())


def _r_ollama_start(req, start):
    from .app import respond_json
    ok, msg = _ollama_start()
    st = ollama_status()
    st["ok"] = ok
    st["message"] = msg
    return respond_json(start, st, 200 if ok else 500)


def _r_ollama_pull(req, start):
    from .app import respond_json
    b = req.json() or {}
    name = re.sub(r"\s+", "", str(b.get("model") or "")).strip()[:180]
    if not name:
        return respond_json(start, {"error": "model name is required"}, 400)
    with _ollama_lock:
        if _ollama_pull["active"]:
            return respond_json(start, {"error": f"Already downloading {_ollama_pull['model']}"}, 409)
        _ollama_pull.update(active=True, model=name, status="starting", pct=0, error="")
    threading.Thread(target=_pull_worker, args=(name,), name="ollama-pull", daemon=True).start()
    return respond_json(start, ollama_status())


def _r_huggingface_search(req, start):
    from .app import respond_json
    import urllib.parse
    q = str(req.query.get("q") or "").strip()[:100]
    if not q:
        return respond_json(start, {"models": []})
    url = (
        "https://huggingface.co/api/models?"
        + urllib.parse.urlencode({"search": q, "filter": "gguf", "sort": "downloads", "direction": "-1", "limit": "12"})
    )
    try:
        r_req = urllib.request.Request(url, headers={"User-Agent": "theta-protos/0.4"})
        with urllib.request.urlopen(r_req, timeout=10) as resp:
            raw = json.loads(resp.read() or b"[]")
        out = []
        for item in raw if isinstance(raw, list) else []:
            mid = str(item.get("id") or "").strip()
            if not mid or "/" not in mid:
                continue
            out.append({
                "id": mid,
                "downloads": int(item.get("downloads") or 0),
                "likes": int(item.get("likes") or 0),
                "pull_id": f"hf.co/{mid}",
                "url": f"https://huggingface.co/{mid}",
            })
        return respond_json(start, {"models": out})
    except Exception as e:  # noqa: BLE001
        return respond_json(start, {"models": [], "error": str(e)[:160]}, 502)


def _gpu_hw_stats():
    """Instant AMD GPU VRAM & temperature lookup via Linux sysfs (no subprocesses)."""
    import glob
    vram_used = vram_total = temp_c = None
    for p in sorted(glob.glob("/sys/class/drm/card*/device/mem_info_vram_total")):
        dev = os.path.dirname(p)
        try:
            tot = int(Path(p).read_text().strip())
            used = int(Path(dev, "mem_info_vram_used").read_text().strip())
            if tot > 0:
                vram_total = round(tot / (1024 ** 3), 2)
                vram_used = round(used / (1024 ** 3), 2)
                for tp in sorted(glob.glob(os.path.join(dev, "hwmon/hwmon*/temp1_input"))):
                    try:
                        temp_c = round(int(Path(tp).read_text().strip()) / 1000.0)
                        break
                    except Exception:
                        pass
                break
        except Exception:
            continue
    return {"vram_used_gb": vram_used, "vram_total_gb": vram_total, "temp_c": temp_c}


def _ollama_ps():
    try:
        with urllib.request.urlopen(OLLAMA_HOST_URL + "/api/ps", timeout=1.0) as r:
            data = json.loads(r.read().decode("utf-8", "replace"))
            out = []
            for m in data.get("models") or []:
                vram = m.get("size_vram") or 0
                out.append({
                    "name": m.get("name") or "",
                    "size_vram_gb": round(vram / (1024 ** 3), 2) if vram else 0.0,
                })
            return out
    except Exception:
        return []


def _r_pc_status(req, start):
    from .app import respond_json
    gpu = _gpu_hw_stats()
    running = _ollama_running()
    loaded = _ollama_ps() if running else []
    comp = get_companion()
    return respond_json(start, {
        "enabled": enabled(),
        "gpu": gpu,
        "ollama_running": running,
        "loaded_models": loaded,
        "companion": {"state": comp.get("state"), "label": comp.get("label") or ""},
    })


ROUTES = {
    "/api/desktop/status": _r_pc_status,
    "/api/desktop/companion": _r_companion,
    "/api/desktop/companion/dismiss": _r_companion_dismiss,
    "/api/desktop/companion/test": _r_companion_test,
    "/api/desktop/ollama": _r_ollama,
    "/api/desktop/ollama/start": _r_ollama_start,
    "/api/desktop/ollama/pull": _r_ollama_pull,
    "/api/desktop/huggingface": _r_huggingface_search,
}

RELEVANT = (
    r"\b(desktop|my pc|this pc|my computer|this computer|local file|folder|directory|terminal|shell|"
    r"run command|open|launch|firefox|chrome|chromium|brave|steam|discord|spotify|vscode|krita|epic|"
    r"screenshot|screen|window|clipboard|copy|paste|scroll|notify|attention|click|mouse|cursor|type|press key|"
    r"draw|drawing|paint|drag|stroke|browser|tool|go for it|try again|do it|"
    r"downloads|documents|cachyos|kde|disk space|cpu|ram|memory usage)\b"
)

TOOLS = [
    {
        "name": "pc_list_dir",
        "risk": "read",
        "description": "List files and folders in a directory on the user's local PC. Supports ~ paths (default '~').",
        "params": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Directory path, e.g. '~/Desktop' or '~/Downloads'"},
                "max_entries": {"type": "integer", "description": "Max items to return (default 60)"},
            },
        },
        "run": _pc_list_dir,
    },
    {
        "name": "pc_read_file",
        "risk": "read",
        "description": "Read a text file on the user's local PC with line numbers.",
        "params": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "File path, e.g. '~/Desktop/notes.md'"},
                "start_line": {"type": "integer", "description": "1-based start line (default 1)"},
                "max_lines": {"type": "integer", "description": "Max lines to read (default 120)"},
            },
            "required": ["path"],
        },
        "run": _pc_read_file,
    },
    {
        "name": "pc_find_files",
        "risk": "read",
        "description": "Search for files by partial filename under a folder on the user's PC.",
        "params": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Substring to match in filename"},
                "path": {"type": "string", "description": "Root folder to search (default '~')"},
                "max_results": {"type": "integer", "description": "Max matches (default 30)"},
            },
            "required": ["query"],
        },
        "run": _pc_find_files,
    },
    {
        "name": "pc_write_file",
        "risk": "write",
        "taint_gated": True,
        "preview": lambda a: f"**Write file on PC**\nPath: `{a.get('path', '')}` ({'append' if a.get('append') else 'overwrite'}, {len(str(a.get('content') or ''))} chars)",
        "description": "Create, overwrite, or append to a text file inside the user's home folder on their PC.",
        "params": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "Destination path under ~"},
                "content": {"type": "string", "description": "Text content to write"},
                "append": {"type": "boolean", "description": "Append instead of overwriting (default false)"},
            },
            "required": ["path", "content"],
        },
        "run": _pc_write_file,
    },
    {
        "name": "pc_open",
        "risk": "write",
        "description": "Open a file, folder, or URL directly on the user's Linux desktop using xdg-open.",
        "params": {
            "type": "object",
            "properties": {
                "target": {"type": "string", "description": "File path, folder path, or https:// URL"},
            },
            "required": ["target"],
        },
        "run": _pc_open,
    },
    {
        "name": "pc_notify",
        "risk": "write",
        "description": "Show a native KDE desktop notification on the user's PC screen.",
        "params": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Notification title (default 'Theta')"},
                "body": {"type": "string", "description": "Notification message text"},
            },
            "required": ["body"],
        },
        "run": _pc_notify,
    },
    {
        "name": "pc_get_attention",
        "risk": "write",
        "description": "Send a push notification to the user's iPhone (Web Push) AND bounce the floating Matrix Dot Companion on their desktop screen with a short message.",
        "params": {
            "type": "object",
            "properties": {
                "message": {"type": "string", "description": "Short notification message (under 140 chars)"},
                "title": {"type": "string", "description": "Optional notification title (defaults to 'Theta')"},
                "phone": {"type": "boolean", "description": "Also push to the user's iPhone (default true)"},
            },
            "required": ["message"],
        },
        "run": _pc_get_attention,
    },
    {
        "name": "pc_screenshot",
        "risk": "read",
        "description": "Capture a screenshot of the user's KDE desktop ('fullscreen' or 'active' window) with the live mouse cursor visible and focused window reported. Supports grid=false and crop=[x1,y1,x2,y2] (0..1000) for full native 4K detail.",
        "params": {
            "type": "object",
            "properties": {
                "mode": {"type": "string", "description": "'fullscreen' (default) or 'active' (clean native-res window capture)"},
                "grid": {"type": "boolean", "description": "Overlay 10x10 cyan coordinate grid (default true for fullscreen, false for active/crop)"},
                "crop": {"type": "array", "description": "Optional [x1, y1, x2, y2] in 0..1000 coords to zoom in at native 4K resolution", "items": {"type": "number"}},
                "pointer": {"type": "boolean", "description": "Include live mouse cursor in screenshot (default true)"},
            },
        },
        "run": _pc_screenshot,
    },
    {
        "name": "pc_ui_tree",
        "risk": "read",
        "description": "Read the native Linux AT-SPI accessibility tree of an app (or the active window) to get exact button/input labels and 0..1000 click coordinates without guessing pixels.",
        "params": {
            "type": "object",
            "properties": {
                "app": {"type": "string", "description": "Optional app name filter (e.g. 'krita', 'dolphin', 'firefox'); defaults to the active window"},
            },
        },
        "run": _pc_ui_tree,
    },
    {
        "name": "pc_windows",
        "risk": "read",
        "description": "List all open KDE Wayland windows with their exact titles, app classes, active focus marker, and (x, y, WxH) geometry.",
        "params": {"type": "object", "properties": {}},
        "run": _pc_windows,
    },
    {
        "name": "pc_screen_state",
        "risk": "read",
        "description": "Inspect display resolutions, monitor layout, and active desktop processes.",
        "params": {"type": "object", "properties": {}},
        "run": _pc_screen_state,
    },
    {
        "name": "pc_clipboard_get",
        "risk": "read",
        "description": "Read the current text in the user's KDE desktop clipboard.",
        "params": {"type": "object", "properties": {}},
        "run": _pc_clipboard_get,
    },
    {
        "name": "pc_clipboard_set",
        "risk": "write",
        "description": "Copy text to the user's KDE desktop clipboard (fast and reliable before pressing ctrl+v).",
        "params": {
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "Text to copy to clipboard"},
            },
            "required": ["text"],
        },
        "run": _pc_clipboard_set,
    },
    {
        "name": "pc_focus_window",
        "risk": "write",
        "description": "Unminimize, raise, focus (and optionally maximize) a KDE Wayland window by title/class via KWin, and confirm focus landed on it.",
        "params": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "App or window name to focus (e.g. 'Krita', 'Obsidian', 'Firefox')"},
                "maximize": {"type": "boolean", "description": "Also maximize the window so it's big and clear to work in"},
            },
            "required": ["query"],
        },
        "run": _pc_focus_window,
    },
    {
        "name": "pc_run",
        "risk": "write",
        "taint_gated": True,
        "preview": lambda a: f"**Run shell command on PC**\nCWD: `{a.get('cwd') or '~'}`\n```sh\n{str(a.get('command') or '').strip()}\n```",
        "description": "Run a bash shell command on the user's local Linux PC (CachyOS/KDE) and return stdout/stderr.",
        "params": {
            "type": "object",
            "properties": {
                "command": {"type": "string", "description": "Shell command to execute"},
                "cwd": {"type": "string", "description": "Working directory (default '~')"},
                "timeout": {"type": "integer", "description": "Timeout in seconds (default 20, max 60)"},
            },
            "required": ["command"],
        },
        "run": _pc_run,
    },
    {
        "name": "pc_system_info",
        "risk": "read",
        "description": "Check local PC OS, uptime, RAM usage, and home disk space.",
        "params": {"type": "object", "properties": {}},
        "run": _pc_system_info,
    },
    {
        "name": "pc_mouse_move",
        "risk": "write",
        "description": "Move the desktop mouse cursor to screen coordinates (x, y) while showing the Matrix dot trail (requires ydotool).",
        "params": {
            "type": "object",
            "properties": {
                "x": {"type": "integer", "description": "Screen X coordinate"},
                "y": {"type": "integer", "description": "Screen Y coordinate"},
            },
            "required": ["x", "y"],
        },
        "run": _pc_mouse_move,
    },
    {
        "name": "pc_act",
        "risk": "write",
        "description": "FAST compound GUI action: run a sequence of UI steps in ONE turn (click, double_click, right_click, drag, stroke, move, scroll, type, paste, key, wait) using 0..1000 normalized grid coordinates (default norm=true), and automatically capture a verification screenshot with live cursor & active window feedback.",
        "params": {
            "type": "object",
            "properties": {
                "steps": {
                    "type": "array",
                    "description": "Ordered actions, e.g. [{'action':'click','x':420,'y':180}, {'action':'drag','x1':300,'y1':400,'x2':700,'y2':400}, {'action':'stroke','points':[[300,500],[450,350],[600,500]]}, {'action':'paste','text':'hello'}, {'action':'key','keys':'enter'}]",
                    "items": {"type": "object"},
                },
                "norm": {"type": "boolean", "description": "Use 0..1000 normalized grid coords matching pc_screenshot (default true)"},
                "screenshot": {"type": "boolean", "description": "Attach a post-action verification screenshot (default true)"},
                "screenshot_mode": {"type": "string", "description": "'fullscreen' (default) or 'active'"},
            },
            "required": ["steps"],
        },
        "run": _pc_act,
    },
    {
        "name": "pc_mouse_stroke",
        "risk": "write",
        "description": "Draw a continuous multi-point stroke or smooth drag (press -> interpolated move through all points -> release) for drawing in Krita/Figma or dragging sliders. IMPORTANT: Always call pc_screenshot first to confirm a blank canvas is actually open (never draw on a welcome screen or New File dialog — open/confirm a new canvas first, e.g. Ctrl+N then Enter or clicking Create), and verify the post-stroke screenshot before claiming you drew it.",
        "params": {
            "type": "object",
            "properties": {
                "points": {"type": "array", "description": "List of [x, y] points, e.g. [[300,400],[450,300],[600,400]]", "items": {"type": "array", "items": {"type": "number"}}},
                "norm": {"type": "boolean", "description": "Use 0..1000 normalized coords (default true)"},
                "button": {"type": "string", "description": "'left' (default), 'right', or 'middle'"},
                "step_ms": {"type": "integer", "description": "Delay per move step in ms (default 14)"},
                "screenshot": {"type": "boolean", "description": "Capture clean active-window screenshot right after drawing"},
            },
            "required": ["points"],
        },
        "run": _pc_mouse_stroke,
    },
    {
        "name": "pc_mouse_click",
        "risk": "write",
        "description": "Click the desktop mouse (left/right/middle, single or double), optionally moving to (x, y) first with a Matrix dot ripple (requires ydotool).",
        "params": {
            "type": "object",
            "properties": {
                "x": {"type": "integer", "description": "Optional screen X coordinate"},
                "y": {"type": "integer", "description": "Optional screen Y coordinate"},
                "norm": {"type": "boolean", "description": "Set true if (x, y) are 0..1000 normalized grid coordinates"},
                "button": {"type": "string", "description": "'left' (default), 'right', or 'middle'"},
                "double": {"type": "boolean", "description": "Double-click if true"},
                "screenshot": {"type": "boolean", "description": "Capture and attach a verification screenshot right after clicking"},
            },
        },
        "run": _pc_mouse_click,
    },
    {
        "name": "pc_mouse_scroll",
        "risk": "write",
        "description": "Scroll the mouse wheel up (positive delta) or down (negative delta), optionally at (x, y).",
        "params": {
            "type": "object",
            "properties": {
                "delta": {"type": "integer", "description": "Wheel steps: negative scrolls down (e.g. -5), positive scrolls up (e.g. 5)"},
                "x": {"type": "integer", "description": "Optional screen X coordinate"},
                "y": {"type": "integer", "description": "Optional screen Y coordinate"},
            },
        },
        "run": _pc_mouse_scroll,
    },
    {
        "name": "pc_type_text",
        "risk": "write",
        "description": "Type text into the currently focused desktop window (requires ydotool).",
        "params": {
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "Text to type"},
            },
            "required": ["text"],
        },
        "run": _pc_type_text,
    },
    {
        "name": "pc_press_key",
        "risk": "write",
        "description": "Press a key or shortcut combo on the desktop, e.g. 'enter', 'escape', 'ctrl+c', 'alt+tab' (requires ydotool).",
        "params": {
            "type": "object",
            "properties": {
                "keys": {"type": "string", "description": "Key or combo like 'enter', 'ctrl+c', 'alt+tab'"},
            },
            "required": ["keys"],
        },
        "run": _pc_press_key,
    },
]


def context(bot, now):
    if not enabled():
        return ""
    if bot != "theta":
        return (
            "You have pc_get_attention(message) loaded: ALWAYS call it with a short summary when you finish a multi-step task "
            "or need the user's input/approval so the floating Matrix Dot Pet bounces on their screen."
        )
    gui = (
        " TOOL SELECTION PLAYBOOK (pick the fastest, highest-dexterity tool first — never waste turns): "
        "• Opening apps, files, conversions, or CLI work -> pc_run / pc_open (1 step, fastest). "
        "• Checking/switching windows -> pc_windows, then pc_focus_window(query, maximize=true) BEFORE any typing/clicking/drawing. "
        "• Multi-step GUI (click + paste + enter + drag/stroke) -> ALWAYS batch in ONE pc_act(steps=[...], norm=true, screenshot=true) call instead of separate click/type/key turns. "
        "• Drawing / painting / smooth curves -> pc_mouse_stroke(points=[[x,y],...], norm=true, screenshot=true) or pc_act(stroke) (100Hz direct uinput EV_ABS, pixel-exact). "
        "• Finding exact buttons/menus in desktop apps -> pc_ui_tree(app) reads native Qt/GTK/Electron button labels and exact 0..1000 click coords directly. "
        "• Inspecting fine UI/canvas detail -> pc_screenshot(mode='active', grid=false) or pc_screenshot(crop=[x1,y1,x2,y2], grid=false). "
        "• Vault/project memory recall -> obsidian_search (local semantic search). "
        "• PERSISTENCE & COMPLETION: You have up to 48 steps per turn. Don't give up early after 2-3 tries — verify each result via the [focus | cursor] telemetry and screenshots, iterate until the goal is visibly done, and call pc_get_attention(message) when finished or blocked."
        if shutil.which("ydotool")
        else " (GUI mouse/keyboard tools available once ydotool is installed)"
    )
    return (
        f"Local PC desktop tools are active on this computer (Linux KDE Wayland, home {HOME}): "
        "pc_list_dir, pc_read_file, pc_find_files, pc_write_file, pc_open, pc_notify, pc_get_attention, "
        "pc_screenshot, pc_screen_state, pc_clipboard_get, pc_clipboard_set, pc_run, pc_system_info." + gui
    )
