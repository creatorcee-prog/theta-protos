"""Native Model Context Protocol (MCP) stdio client for Theta.

Reads standard `mcpServers` config from ~/.config/theta-protos/mcp.json (same format as
Claude Desktop / Cursor / OpenClaw):
  {"mcpServers": {"my-server": {"command": "npx", "args": ["-y", "..."], "env": {}}}}

Exposes:
- Tools: `mcp_list_tools`, `mcp_call`
- Routes: GET/POST /api/mcp/servers
"""

import json
import os
import subprocess
import threading
from pathlib import Path

from .tools import ToolError

MCP_CONFIG = Path.home() / ".config" / "theta-protos" / "mcp.json"


def _load_config():
    if not MCP_CONFIG.is_file():
        return {}
    try:
        data = json.loads(MCP_CONFIG.read_text(encoding="utf-8"))
        srvs = data.get("mcpServers") if isinstance(data, dict) else {}
        return srvs if isinstance(srvs, dict) else {}
    except Exception:
        return {}


def _save_config(servers):
    MCP_CONFIG.parent.mkdir(parents=True, exist_ok=True)
    MCP_CONFIG.write_text(json.dumps({"mcpServers": servers}, indent=2), encoding="utf-8")


class _StdioServer:
    def __init__(self, name, spec):
        self.name = name
        self.spec = spec
        self.lock = threading.Lock()
        self.proc = None
        self.req_id = 0
        self.tools = None

    def _start(self):
        if self.proc and self.proc.poll() is None:
            return
        cmd = [str(self.spec.get("command") or "")] + [str(a) for a in (self.spec.get("args") or [])]
        if not cmd[0]:
            raise ToolError(f"MCP server '{self.name}' has no command configured.")
        env = dict(os.environ)
        for k, v in (self.spec.get("env") or {}).items():
            env[str(k)] = str(v)
        self.proc = subprocess.Popen(
            cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            text=True, bufsize=1, env=env,
        )
        # Standard MCP initialize handshake
        self._rpc("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "theta-protos", "version": "0.4.0"},
        })
        self._notify("notifications/initialized", {})

    def _notify(self, method, params):
        msg = json.dumps({"jsonrpc": "2.0", "method": method, "params": params}) + "\n"
        self.proc.stdin.write(msg)
        self.proc.stdin.flush()

    def _rpc(self, method, params, timeout=20):
        self.req_id += 1
        rid = self.req_id
        msg = json.dumps({"jsonrpc": "2.0", "id": rid, "method": method, "params": params}) + "\n"
        self.proc.stdin.write(msg)
        self.proc.stdin.flush()
        # Read lines until matching id arrives
        for _ in range(200):
            line = self.proc.stdout.readline()
            if not line:
                raise ToolError(f"MCP server '{self.name}' closed stdout unexpectedly.")
            line = line.strip()
            if not line:
                continue
            try:
                resp = json.loads(line)
            except ValueError:
                continue
            if resp.get("id") == rid:
                if "error" in resp:
                    err = resp["error"]
                    raise ToolError(f"MCP {self.name}/{method} error: {err.get('message') if isinstance(err, dict) else err}")
                return resp.get("result") or {}
        raise ToolError(f"MCP server '{self.name}' timed out on {method}.")

    def list_tools(self, refresh=False):
        with self.lock:
            self._start()
            if self.tools is None or refresh:
                res = self._rpc("tools/list", {})
                self.tools = res.get("tools") or []
            return list(self.tools)

    def call_tool(self, tool_name, arguments):
        with self.lock:
            self._start()
            res = self._rpc("tools/call", {"name": tool_name, "arguments": arguments or {}})
            content = res.get("content") or []
            parts = []
            for item in content:
                if isinstance(item, dict) and item.get("text"):
                    parts.append(str(item["text"]))
                elif isinstance(item, dict):
                    parts.append(json.dumps(item)[:800])
            text = "\n".join(parts).strip() or json.dumps(res)[:1200]
            if res.get("isError"):
                raise ToolError(f"MCP {self.name}/{tool_name}: {text[:400]}")
            return text[:8000]

    def stop(self):
        with self.lock:
            if self.proc and self.proc.poll() is None:
                try:
                    self.proc.terminate()
                except Exception:
                    pass
            self.proc = None
            self.tools = None


_pool_lock = threading.Lock()
_pool = {}


def _get_server(name):
    cfg = _load_config()
    if name not in cfg:
        raise ToolError(f"Unknown MCP server '{name}'. Configured: {', '.join(cfg) or 'none'} (edit {MCP_CONFIG}).")
    with _pool_lock:
        if name not in _pool:
            _pool[name] = _StdioServer(name, cfg[name])
        return _pool[name]


def _t_mcp_list(args, ctx):
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        raise ToolError("Local stdio MCP servers are only available on desktop.")
    cfg = _load_config()
    if not cfg:
        return f"No MCP servers configured yet. Add them to {MCP_CONFIG} (standard mcpServers JSON format)."
    target = (args.get("server") or "").strip()
    names = [target] if target else list(cfg.keys())
    lines = []
    for n in names:
        try:
            tl = _get_server(n).list_tools(refresh=bool(args.get("refresh")))
            lines.append(f"MCP Server '{n}' ({len(tl)} tools):")
            for t in tl[:30]:
                desc = str(t.get("description") or "").splitlines()[0][:100]
                lines.append(f"  - {t.get('name')}: {desc}")
        except Exception as e:  # noqa: BLE001
            lines.append(f"MCP Server '{n}': error ({e})")
    return "\n".join(lines)


def _t_mcp_call(args, ctx):
    if os.environ.get("RAILWAY_ENVIRONMENT"):
        raise ToolError("Local stdio MCP servers are only available on desktop.")
    srv = str(args.get("server") or "").strip()
    tool = str(args.get("tool") or "").strip()
    if not srv or not tool:
        raise ToolError("server and tool are required.")
    return _get_server(srv).call_tool(tool, args.get("arguments") if isinstance(args.get("arguments"), dict) else {})


def _r_mcp_servers(req, start):
    from .app import HTTPError, respond_json
    if req.method == "GET":
        cfg = _load_config()
        return respond_json(start, {
            "config_path": str(MCP_CONFIG),
            "servers": [{"name": k, "command": v.get("command", ""), "args": v.get("args") or []} for k, v in cfg.items()],
        })
    if req.method == "POST":
        b = req.json() or {}
        action = str(b.get("action") or "set").lower()
        name = str(b.get("name") or "").strip()
        cfg = _load_config()
        if action == "remove":
            if name in cfg:
                cfg.pop(name, None)
                _save_config(cfg)
                with _pool_lock:
                    old = _pool.pop(name, None)
                    if old:
                        old.stop()
            return respond_json(start, {"ok": True, "servers": list(cfg.keys())})
        if not name or not b.get("command"):
            raise HTTPError(400, "name and command are required")
        cfg[name] = {"command": str(b["command"]), "args": list(b.get("args") or []), "env": dict(b.get("env") or {})}
        _save_config(cfg)
        with _pool_lock:
            old = _pool.pop(name, None)
            if old:
                old.stop()
        return respond_json(start, {"ok": True, "name": name, "config_path": str(MCP_CONFIG)})
    raise HTTPError(405, "method not allowed")


ROUTES = {"/api/mcp/servers": _r_mcp_servers}

TOOLS = [
    {
        "name": "mcp_list_tools",
        "risk": "read",
        "description": "List all configured local MCP (Model Context Protocol) servers and their available tools.",
        "params": {
            "type": "object",
            "properties": {
                "server": {"type": "string", "description": "Optional specific MCP server name"},
                "refresh": {"type": "boolean", "description": "Force re-querying tools/list"},
            },
        },
        "run": _t_mcp_list,
    },
    {
        "name": "mcp_call",
        "risk": "write",
        "description": "Call a tool exposed by a configured local MCP server (discover tools first with mcp_list_tools).",
        "params": {
            "type": "object",
            "properties": {
                "server": {"type": "string", "description": "MCP server name"},
                "tool": {"type": "string", "description": "Tool name exposed by that MCP server"},
                "arguments": {"type": "object", "description": "JSON arguments object for the MCP tool"},
            },
            "required": ["server", "tool"],
        },
        "run": _t_mcp_call,
    },
]
RELEVANT = r"\b(mcp|model context protocol|mcp server)\b"
