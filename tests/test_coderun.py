"""run_code (server/coderun.py) with Vercel faked: one throwaway sandbox per run, locked to PyPI, sent only the code, stopped
every time (even when the code fails), usage counted; package names checked; plain reasons when it can't run."""
import io, json, os, sys, tempfile, urllib.error
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
os.environ.update(PROTOS_KEY="k", PROTOS_TICK="0", PROTOS_QUIET="1", PROTOS_DATA=tempfile.mkdtemp(), DEEPSEEK_API_KEY="sk-test")
for k in ("VERCEL_TOKEN", "VERCEL_TEAM_ID", "VERCEL_PROJECT_ID"):
    os.environ.pop(k, None)
from server import coderun, db, ext, tools  # noqa: E402

FAILED = []


def check(name, cond, got=None):
    print(("PASS " if cond else "FAIL ") + name + ("" if cond or got is None else f"  got: {got!r}"))
    if not cond:
        FAILED.append(name)


db.init(); ext.reset(); tools._ext_reset(); tools._ext()
T = {t["name"]: t for t in coderun.TOOLS}
r = T["run_code"]["run"]({"code": "print(1)"}, {})
check("not set up: says what Railway needs", r.startswith("Error:") and "VERCEL_TOKEN" in r, r)

os.environ.update(VERCEL_TOKEN=' "tok"\n', VERCEL_TEAM_ID="team_x", VERCEL_PROJECT_ID="prj_y")
calls = []
script = {"exit": 0, "out": "2.5\n", "err": "", "fail": None}


class Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def fake(req, timeout=None):
    body = json.loads(req.data) if req.data else None
    calls.append((req.get_method(), req.full_url.split("api.vercel.com")[1], body, req.headers.get("Authorization")))
    path = req.full_url.split("api.vercel.com")[1].split("?")[0]
    if script["fail"] and path == "/v3/sandboxes":
        code, msg = script["fail"]
        raise urllib.error.HTTPError(req.full_url, code, "x", {}, io.BytesIO(msg.encode()))
    if path == "/v3/sandboxes":
        return Resp(json.dumps({"sandbox": {}, "session": {"id": "sbx_1"}}).encode())
    if path.endswith("/cmd"):
        return Resp(json.dumps({"command": {"id": f"cmd_{len(calls)}", "exitCode": None}}).encode())
    if path.endswith("/logs"):
        lines = [{"stream": "stdout", "data": script["out"]}] + ([{"stream": "stderr", "data": script["err"]}] if script["err"] else [])
        return Resp("\n".join(json.dumps(x) for x in lines).encode())
    if "/cmd/" in path:
        return Resp(json.dumps({"command": {"exitCode": script["exit"]}}).encode())
    if path.endswith("/stop"):
        return Resp(json.dumps({"session": {"activeCpuDurationMs": 1500}}).encode())
    raise AssertionError(path)


coderun.urllib.request.urlopen = fake  # no network in tests
r = T["run_code"]["run"]({"code": "import statistics; print(statistics.mean([1,2,3,4]))"}, {})
create = next(c for c in calls if c[1].startswith("/v3/sandboxes"))
check("the output comes back", "exit code 0" in r and "2.5" in r, r)
check("one throwaway VM, reaching only PyPI, with nothing of ours in it",
      create[2]["persistent"] is False and create[2]["networkPolicy"] == {"mode": "custom", "allowedDomains": coderun.ALLOW}
      and "env" not in create[2] and create[2]["projectId"] == "prj_y", create[2])
check("the token is sent cleaned of a paste's quotes and newline, with the team", create[3] == "Bearer tok" and "teamId=team_x" in create[1], create)
run_cmd = [c for c in calls if c[1].startswith("/v2/sandboxes/sessions/sbx_1/cmd?")]
check("the code runs as python3 -c, no shell", run_cmd and run_cmd[-1][2]["command"] == "python3" and run_cmd[-1][2]["args"][0] == "-c", run_cmd)
check("the VM is stopped afterwards", calls[-1][1].startswith("/v2/sandboxes/sessions/sbx_1/stop"))
check("usage is counted from what Vercel reports", coderun.usage() == {"runs": 1, "cpu_ms": 1500}, coderun.usage())

calls.clear(); script.update(exit=1, out="", err="Traceback: ZeroDivisionError")
r = T["run_code"]["run"]({"code": "1/0", "packages": ["numpy", "pandas>=2"]}, {})
check("packages are pip-installed first", any(c[2] and c[2].get("command") == "pip3" and "numpy" in c[2]["args"] for c in calls), calls)
check("a failing run says so with its error, and the VM is still stopped", "exit code 1" in r and "ZeroDivisionError" in r and calls[-1][1].startswith("/v2/sandboxes/sessions/sbx_1/stop"), r)
r = T["run_code"]["run"]({"code": "print(1)", "packages": ["numpy; rm -rf /"]}, {})
check("a package name pip wouldn't take is refused before any VM", r.startswith("Error:") and "not a package" in r, r)
r = T["run_code"]["run"]({"code": "  "}, {})
check("no code, no run", r.startswith("Error:"), r)

script["fail"] = (402, '{"error": {"message": "Sandbox usage limit exceeded"}}')
r = T["run_code"]["run"]({"code": "print(1)"}, {})
check("the free allowance used up reads plainly", "used up" in r and "paused" in r, r)
script["fail"] = (403, '{"error": {"message": "forbidden"}}')
r = T["run_code"]["run"]({"code": "print(1)"}, {})
check("a bad token reads plainly", "token" in r, r)
check("the tool's output is treated as outside text", T["run_code"]["untrusted"] is True)
check("it shows in Apps with this month's use", any(c["id"] == "codesandbox" and c["connected"] for c in coderun.connections()))

print("FAILS: " + (", ".join(FAILED) if FAILED else "none"))
sys.exit(1 if FAILED else 0)
