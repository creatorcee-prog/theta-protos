"""OS-level execution sandbox for local shell commands using bubblewrap (bwrap).

Provides frontier-harness isolation for `pc_run` on Linux:
- Network disabled by default (`--unshare-net`)
- Root filesystem mounted read-only (`--ro-bind / /`)
- Isolated `/tmp` (`--tmpfs /tmp`), fresh `/proc` and `/dev`
- Secret directories (`~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.config/theta-protos`)
  masked with empty tmpfs mounts at the kernel level
- Only the requested working directory is mounted writable (and never all of `$HOME`)

Controlled by `PROTOS_PC_SANDBOX`:
  - `auto` (default): use bwrap whenever installed and user namespaces work
  - `1` / `strict`: require bwrap (refuse to run unsandboxed if unavailable)
  - `0` / `off`: bypass bwrap (run directly via bash)
"""

import os
import shutil
import subprocess
import threading
from pathlib import Path

SECRET_SUBPATHS = (
    ".ssh",
    ".gnupg",
    ".aws",
    ".config/theta-protos",
    ".kube",
    ".docker",
)

_probe_lock = threading.Lock()
_probe_cache = None  # None = not probed yet, else (ok: bool, reason: str)


def mode() -> str:
    """Sandbox mode. The user's Settings choice (pc_perm, set from the chat pill) wins over env.

    Permissions pill mapping:
      request  -> strict   (never run unsandboxed; if bwrap is missing the command is refused)
      default  -> auto     (bwrap when available)
      auto     -> off      (no bwrap; shell guardrail still applies)
      turbo    -> off      (no bwrap, no shell guardrail)
    """
    try:
        from . import db
        perm = db.get_setting("pc_perm")
    except Exception:
        perm = None
    if perm == "request":
        return "strict"
    if perm == "default":
        return "auto"
    if perm in ("auto", "turbo"):
        return "off"
    v = (os.environ.get("PROTOS_PC_SANDBOX") or "auto").strip().lower()
    if v in ("0", "off", "false", "no"):
        return "off"
    if v in ("1", "strict", "on", "true", "yes"):
        return "strict"
    return "auto"


def probe(force: bool = False) -> tuple[bool, str]:
    """Check whether `bwrap` is installed and usable in this kernel/environment."""
    global _probe_cache
    with _probe_lock:
        if _probe_cache is not None and not force:
            return _probe_cache
        bwrap = shutil.which("bwrap")
        if not bwrap:
            _probe_cache = (False, "bwrap not installed")
            return _probe_cache
        try:
            r = subprocess.run(
                [bwrap, "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--", "/bin/true"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            if r.returncode == 0:
                _probe_cache = (True, bwrap)
            else:
                reason = (r.stderr or r.stdout or f"exit {r.returncode}").strip().splitlines()[0][:140]
                _probe_cache = (False, f"bwrap unavailable in this runtime ({reason})")
        except Exception as e:
            _probe_cache = (False, f"bwrap probe failed ({type(e).__name__}: {e})")
        return _probe_cache


def build_bwrap_argv(
    cmd: str,
    cwd: str | Path,
    *,
    network: bool = False,
    writable_paths: list[str | Path] | None = None,
) -> list[str]:
    """Construct a bubblewrap command line for executing `cmd` safely."""
    bwrap = shutil.which("bwrap") or "/usr/bin/bwrap"
    home = Path.home().resolve()
    cwd_path = Path(cwd).expanduser().resolve()

    argv = [
        bwrap,
        "--die-with-parent",
        "--new-session",
        "--unshare-pid",
    ]
    if not network:
        argv.append("--unshare-net")

    argv += [
        "--ro-bind", "/", "/",
        "--dev", "/dev",
        "--proc", "/proc",
        "--tmpfs", "/tmp",
    ]

    # Bind only specific writable paths; never bind entire $HOME writable automatically
    rw_targets = []
    if cwd_path != home and cwd_path.is_dir():
        rw_targets.append(cwd_path)
    for wp in (writable_paths or []):
        p = Path(wp).expanduser().resolve()
        if p != home and p.is_dir() and p not in rw_targets:
            rw_targets.append(p)
    for p in rw_targets:
        argv += ["--bind", str(p), str(p)]

    # Mask secret directories at the kernel mount level (applied AFTER writable binds so secrets stay hidden)
    for rel in SECRET_SUBPATHS:
        sec = home / rel
        if sec.exists() and sec.is_dir():
            argv += ["--tmpfs", str(sec)]

    argv += ["--chdir", str(cwd_path), "--", "bash", "-lc", cmd]
    return argv


def run_shell(
    cmd: str,
    cwd: str | Path,
    timeout: int = 20,
    *,
    network: bool = False,
    writable_paths: list[str | Path] | None = None,
) -> tuple[subprocess.CompletedProcess, bool]:
    """Run `cmd` inside bwrap if enabled/available, else direct bash. Returns (CompletedProcess, sandboxed)."""
    m = mode()
    if m != "off":
        ok, why = probe()
        if ok:
            argv = build_bwrap_argv(cmd, cwd, network=network, writable_paths=writable_paths)
            res = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
            return res, True
        if m == "strict":
            raise RuntimeError(f"PROTOS_PC_SANDBOX=strict but sandbox is unavailable: {why}")
    res = subprocess.run(["bash", "-lc", cmd], cwd=str(cwd), capture_output=True, text=True, timeout=timeout)
    return res, False


def status() -> dict:
    ok, detail = probe()
    return {
        "mode": mode(),
        "bwrap_available": ok,
        "detail": detail,
        "network_default": False,
        "masked_secret_paths": list(SECRET_SUBPATHS),
    }


def route_sandbox(req, start):
    from .app import HTTPError, respond_json
    if req.method != "GET":
        raise HTTPError(405, "method not allowed")
    return respond_json(start, status())


ROUTES = {"/api/sandbox": route_sandbox}
