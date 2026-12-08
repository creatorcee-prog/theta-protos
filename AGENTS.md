# AGENTS.md — Theta (`theta-protos`)

Engineering & runtime guide for coding agents (Antigravity, Claude Code, Codex) working on Theta.

## 1. Architecture Map
- **`server/`** — Zero-framework Python WSGI/ASGI backend (`127.0.0.1:8780`, systemd `theta-protos.service`, Tailscale HTTPS for iPhone PWA):
  - `app.py`: HTTP routes, chat SSE worker, `/api/events` cross-device sync, `/api/transcribe` voice transcription.
  - `agent.py`: Tool-calling loop, approval cards, `PreToolUse` / `PostToolUse` hook execution.
  - `tools.py`: 7-bucket tool catalog (`BUCKETS`: `calendar`, `pc`, `web`, `notes`, `life`, `comms`, `team`) + `lean=True` tool selection for local GPU models.
  - `hooks.py`: Deterministic lifecycle hooks (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`), built-in local output trimmer, live sync broadcaster, anti-hallucination guard, and optional `~/.config/theta-protos/hooks.json` + `~/.config/theta-protos/AGENTS.md`.
  - `models.py`: Provider adapters (Ollama native `/api/chat` with smart auto-think & `keep_alive: 30m`, Gemini, Anthropic, DeepSeek, OpenAI).
  - `persona.py`: Identity (`persona/SOUL.md`) + `lean=True` prompt mode (`LOCAL_STYLE`) for local models to keep prefix KV cache hot and avoid instruction overload.
  - `desktop_tools.py`: KDE Plasma 6 Wayland PC tools (`spectacle`, `uinput`/`ydotool`, `kioclient`), Desk Pet companion state, live PC ring-buffer JPEG capture, `/api/desktop/status` GPU telemetry.
  - `live.py`: `"Theta's screen"` live casting + remote control (`mode=auto|pc|browser`, `/api/live/stream.mjpg`, `/api/live/stop`).
  - `google.py` / `gcal.py` / `gactions.py`: Calendar tools automatically fall back to Theta's in-app SQLite calendar (`calendar_local`) when Google OAuth isn't connected.
- **`web/`** — Vanilla JS/CSS PWA (no build step, DOM nodes only — never `innerHTML`):
  - `app.js`, `style.css`, `sw.js`, `features.js`, and `features/*.js` (`desktop_shell.js`, `live.js`, `modelswitch.js`, `drawer.js`, etc.).
- **`desktop/`** — Electron Linux desktop shell + floating Matrix Dot Pet (`main.js`, `companion.html`).

## 2. Hard Invariants
- **Visual design:** Keep the **Quiet Matrix** flat OLED aesthetic (`#000` / `#0a0a0c`), preserve all original icons/logos, and keep iPhone PWA (`< 1000px`) and Desktop (`>= 1000px`) in feature parity.
- **Local LLM discipline:** Never bloat local prompts or dump 50+ tool schemas into local models (14B–35B). Keep static system text first and dynamic per-turn context last for Ollama prefix KV cache reuse. Put deterministic rules in `server/hooks.py`, not long prompt essays.
- **Security:** Never print or commit secrets from `~/.config/theta-protos/.env`. Never bypass send-risk approval cards.
- **PWA cache:** Whenever editing files under `web/`, bump `VERSION` in `web/sw.js` so the iPhone PWA pulls fresh assets.

## 3. Verification Checklist (Before Restarting Service)
1. Syntax-check any modified JS: `node -c web/<file>.js`
2. Syntax-check any modified Python: `python3 -m py_compile server/<file>.py`
3. Run tests: `.venv/bin/python tests/test_agent.py` and `.venv/bin/python tests/test_live.py`
4. Restart service: `systemctl --user restart theta-protos.service`
5. Commit locally with clear messages; only `git push` when the user explicitly asks.
