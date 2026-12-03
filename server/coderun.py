"""run_code: Theta and its agents run Python in a throwaway sandbox (owner, Dec 3). Never on this server: the server holds
every key and the database, so code (which a poisoned page could steer) runs somewhere that has neither.

The sandbox is a Vercel Sandbox (a disposable Linux VM): free on Vercel's Hobby plan up to its monthly allowance, and when
that runs out Vercel pauses new sandboxes instead of billing (https://vercel.com/docs/sandbox/pricing). Each run makes one
VM with 1 vCPU, sends nothing of ours into it (no env, no files but the code), lets it reach only PyPI (to pip install
the packages asked for), runs `python3 -c <code>`, reads the output, and stops the VM in every case.

    env: VERCEL_TOKEN (a Vercel access token; a secret, set on Railway), VERCEL_TEAM_ID, VERCEL_PROJECT_ID (not secret:
         which account and project the sandboxes count against)

Setting "coderun_usage" {"YYYY-MM": {runs, cpu_ms}} counts what the runs used, read back from Vercel.
(A WebAssembly runner on this server for quick, package-free jobs is planned beside this; not built yet.)
"""
import json
import os
import re
import time
import urllib.error
import urllib.request

from . import db

API = "https://api.vercel.com"
OUT_MAX = 8000
CODE_MAX = 60000
PKG = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-]*(\[[A-Za-z0-9,_\-]+\])?([<>=!~]=?[A-Za-z0-9.*+\-]+)?$")
ALLOW = ["pypi.org", "files.pythonhosted.org"]


class RunError(Exception):
    pass


def _env(k):
    return (os.environ.get(k) or "").strip().strip("\"'").strip()


def ready():
    return all(_env(k) for k in ("VERCEL_TOKEN", "VERCEL_TEAM_ID", "VERCEL_PROJECT_ID"))


def _call(method, path, body=None, timeout=60, raw=False):
    q = ("&" if "?" in path else "?") + "teamId=" + _env("VERCEL_TEAM_ID")
    req = urllib.request.Request(API + path + q, data=json.dumps(body).encode() if body is not None else None, method=method,
                                 headers={"Authorization": f"Bearer {_env('VERCEL_TOKEN')}", "Content-Type": "application/json",
                                          "User-Agent": "theta-protos/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        if e.code in (401, 403) and "limit" not in detail.lower():
            raise RunError("Vercel refused the token (VERCEL_TOKEN on Railway): it may be wrong, expired, or not for this team") from None
        if e.code in (402, 429) or re.search(r"quota|limit|exceeded|paused", detail, re.I):
            raise RunError("Vercel's free sandbox time is used up for this month, so new sandboxes are paused until it resets") from None
        raise RunError(f"Vercel answered {e.code}: {detail}") from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise RunError(f"couldn't reach Vercel ({e})") from None
    return data if raw else (json.loads(data) if data.strip() else {})


def _check(code, packages):
    if not isinstance(code, str) or not code.strip():
        raise RunError("send the Python to run in code")
    if len(code) > CODE_MAX:
        raise RunError(f"code is {len(code):,} characters; keep it under {CODE_MAX:,}")
    pk = [str(p).strip() for p in (packages or []) if str(p).strip()]
    bad = [p for p in pk if not PKG.match(p)]
    if bad:
        raise RunError(f"not a package name pip takes: {', '.join(bad)}")
    return pk[:10]


def _logs(sid, cid):
    out, err = [], []
    for line in _call("GET", f"/v2/sandboxes/sessions/{sid}/cmd/{cid}/logs", raw=True).splitlines():
        try:
            j = json.loads(line)
        except ValueError:
            continue
        (out if j.get("stream") == "stdout" else err).append(str(j.get("data") if not isinstance(j.get("data"), dict) else j["data"].get("message", "")))
    return "".join(out), "".join(err)


def _cmd(sid, command, args, timeout_s):
    c = _call("POST", f"/v2/sandboxes/sessions/{sid}/cmd", {"command": command, "args": args, "timeout": timeout_s * 1000})
    cid = c["command"]["id"]
    done = _call("GET", f"/v2/sandboxes/sessions/{sid}/cmd/{cid}?wait=true", timeout=timeout_s + 30)
    out, err = _logs(sid, cid)
    return done.get("command", {}).get("exitCode"), out, err


def _count(stop, now):
    s = (stop or {}).get("session") or {}
    month = time.strftime("%Y-%m", time.gmtime(now))
    u = db.get_setting("coderun_usage") or {}
    m = u.setdefault(month, {"runs": 0, "cpu_ms": 0})
    m["runs"] += 1
    m["cpu_ms"] += int(s.get("activeCpuDurationMs") or 0)
    db.set_setting("coderun_usage", {k: v for k, v in u.items() if k >= time.strftime("%Y-%m", time.gmtime(now - 100 * 86400))})


def run(code, packages=None, timeout_s=60, now=None):
    """{exit, stdout, stderr, seconds, installed} from one fresh sandbox. Raises RunError with a plain reason."""
    if not ready():
        raise RunError("the code sandbox isn't set up: Railway needs VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID")
    pk = _check(code, packages)
    timeout_s = max(5, min(int(timeout_s or 60), 300))
    t0 = time.time()
    made = _call("POST", "/v3/sandboxes", {"projectId": _env("VERCEL_PROJECT_ID"), "persistent": False, "timeout": (timeout_s + 120) * 1000,
                                           "resources": {"vcpus": 1, "memory": 2048},
                                           "networkPolicy": {"mode": "custom", "allowedDomains": ALLOW}})
    sid = (made.get("session") or {}).get("id") or (made.get("sandbox") or {}).get("currentSessionId")
    if not sid:
        raise RunError("Vercel made no sandbox session")
    stop = None
    try:
        if pk:
            rc, o, e = _cmd(sid, "pip3", ["install", "--user", "-q", "--disable-pip-version-check", *pk], 120)
            if rc:
                return {"exit": rc, "stdout": "", "stderr": ("pip install failed:\n" + (e or o))[-OUT_MAX:], "seconds": round(time.time() - t0, 1),
                        "installed": []}
        rc, o, e = _cmd(sid, "python3", ["-c", code], timeout_s)
        return {"exit": rc, "stdout": o[-OUT_MAX:], "stderr": e[-OUT_MAX:], "seconds": round(time.time() - t0, 1), "installed": pk,
                "cut": len(o) > OUT_MAX or len(e) > OUT_MAX}
    finally:
        try:
            stop = _call("POST", f"/v2/sandboxes/sessions/{sid}/stop", {})
        except RunError:
            pass  # it stops itself at its timeout anyway
        _count(stop, now or time.time())


def usage(now=None):
    return (db.get_setting("coderun_usage") or {}).get(time.strftime("%Y-%m", time.gmtime(now or time.time())), {"runs": 0, "cpu_ms": 0})


def _t_run(args, ctx):
    try:
        r = run(args.get("code"), args.get("packages"), args.get("timeout_s") or 60)
    except RunError as e:
        return f"Error: {e}"
    parts = [f"exit code {r['exit']} in {r['seconds']} s" + (f" (installed {', '.join(r['installed'])})" if r["installed"] else "")]
    if r["stdout"]:
        parts.append("stdout:\n" + r["stdout"])
    if r["stderr"]:
        parts.append("stderr:\n" + r["stderr"])
    if r.get("cut"):
        parts.append("(output was long; only the end is shown)")
    if not r["stdout"] and not r["stderr"]:
        parts.append("(no output: print what you need)")
    return "\n".join(parts)


def connections():
    u = usage()
    return [{"id": "codesandbox", "name": "Code sandbox", "connected": ready(), "cat": "Tools",
             "what": "Python in a throwaway Vercel Sandbox: math, data, files, checking things work"
                     + (f" · {u['runs']} runs, {u['cpu_ms'] / 1000:.0f} s CPU this month" if u["runs"] else "")}]


TOOLS = [{"name": "run_code", "risk": "read", "run": _t_run, "untrusted": True,
          "description": "Run Python 3 in a fresh, throwaway sandbox (a separate machine with none of the user's data or keys) and get "
                         "its output. Use it to calculate, analyse data, convert or check something instead of guessing. Put any data "
                         "the code needs inside the code; print the results. packages are pip-installed first (only PyPI is reachable; "
                         "no other internet). Each run starts clean. Example: {\"code\": \"import statistics; print(statistics.median([3,1,4]))\"}",
          "params": {"type": "object", "properties": {"code": {"type": "string"}, "packages": {"type": "array", "items": {"type": "string"}},
                                                      "timeout_s": {"type": "integer", "minimum": 5, "maximum": 300}},
                     "required": ["code"]}}]
# Money and counting questions load it too: "$879 at 7% for 8 years" said none of the words above, so the agent did the
# compounding in its head (owner's blind test, Dec 3).
RELEVANT = (r"\b(calculat\w*|compute|python|script|code|csv|spreadsheet|analy[sz]\w*|average|median|regression|chart|convert|"
            r"simulat\w*|run (it|this)|compound\w*|interest|apr|apy|loan|mortgage|amortiz\w*|invest\w*|savings?|retire\w*|"
            r"percent\w*|how (much|many) (will|would|do|does|did|is|are)|end up with|days? (until|between|since)|how long until)\b|\d\s*%")
