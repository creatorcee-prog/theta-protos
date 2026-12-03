# theta-protos

Theta's next shape: Theta runs on a Linux box (models, memory, Vantage) and
the phone app (a PWA in `web/`) is where you text it. Contract: `docs/SPEC.md`.

## Run

```sh
DEEPSEEK_API_KEY=sk-... PROTOS_KEY=change-me python3 -m server   # http://localhost:8780
python3 tests/test_core.py && python3 tests/test_router.py       # no network, fake models
```

Python 3.11+; the server's own code is standard library only. `requirements.txt` lists optional packages. With
uvicorn, starlette and a2wsgi installed, `python -m server` is the same as
`uvicorn server.asgi:asgi_app --host 0.0.0.0 --port $PORT` (every HTTP route unchanged, plus the WebSocket live
calls stream over); without them it runs the threaded stdlib server.

## Environment

| Var | What |
|---|---|
| `PORT`, `HOST` | listen address (default `0.0.0.0:8780`) |
| `PROTOS_KEY` | app key (`x-protos-key` header, or `/api/login` for a session cookie). Unset = no auth, local dev only |
| `PROTOS_DATA` | data dir for `protos.db` (default `./data`) |
| `PROTOS_WEB` | web root (default `./web`) |
| `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY` | model providers; any subset |
| `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`), `ANTHROPIC_QUICK_MODEL`, `GEMINI_MODEL`, `GEMINI_THINK_MODEL`, `GROQ_MODEL`, `GROQ_THINK_MODEL` | model id overrides |
| `LOCAL_LLM_URL`, `LOCAL_LLM_MODEL`, `LOCAL_LLM_KEY` | OpenAI-compatible local model (Ollama, LM Studio), `.../v1` URL |
| `PROTOS_LOCAL_FIRST=1` | try the local model first in every tier |
| `TAVILY_API_KEY` | live web search for the search tier (otherwise Theta says it couldn't check live) |
| `PROTOS_CLASSIFIER=0` | never make the tiny routing-classifier call |
| `PROTOS_TZ` | fallback time zone (the app's `tz` setting wins; default America/Denver) |
| `PROTOS_TICK=0` | don't run `proactive.run()` every 5 minutes |
| `PROTOS_ASGI=0` | run the threaded stdlib server even when uvicorn is installed (no live calls) |
| `GEMINI_LIVE_MODEL` (default `gemini-3.8-live`), `GEMINI_AFFECTIVE=1` (try affective dialog; off by default), `CALL_SILENCE_MS` (pause that ends a caller's turn, default 350), `CALLS_LIVE=0`, `TELNYX_L16_ORDER` (`little`/`big`, default: detected) | full-duplex calls over Telnyx + Gemini Live (`server/livecall.py`; needs `GEMINI_API_KEY` and Telnyx) |
| `PROTOS_MAX_TOKENS`, `PROTOS_LLM_TIMEOUT` | reply length cap (1200), provider timeout seconds (90) |
| `GARAGE_GYM_SECRET` (same value as Garage Gym's `HUB_SECRET`), `GARAGE_GYM_URL` (default: the deployed app) | the Health page's Garage Gym link (`server/gym.py`). Apple Health needs no setting: the iPhone Shortcut posts with a token made on the Health page (`server/vitals.py`) |
| `VERCEL_TOKEN` (secret), `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` | `run_code`: Theta and its agents run Python in a throwaway Vercel Sandbox, never on this server (`server/coderun.py`). Free on Vercel's Hobby plan up to its monthly allowance; past it, new sandboxes pause until the month resets |
| `VANTAGE_URL`, `VANTAGE_KEY`, `VANTAGE_DIR` | Optional: Vantage elsewhere. Without them, Railway runs the bundled `vantage/` copy (see `server/vantage.py`) |

## Layout

```
server/app.py        WSGI app, routes, SSE chat, static web/, threaded dev server, 5-minute tick
server/db.py         SQLite (WAL, one connection per thread): messages, settings, push subs, seen, turns
server/models.py     streaming providers over urllib: deepseek, anthropic, gemini, groq, local
server/router.py     heuristics (+ optional tiny classifier) -> tier -> candidate models, Tavily search
server/persona.py    one system prompt for every model (persona/SOUL.md), clean(), ack templates
server/push.py       Web Push (VAPID)            server/proactive.py  Theta texts first
server/vantage.py    Vantage bridge              web/                 the phone app
tests/               python3 tests/test_*.py
```

Chat streams `event: user`, `route`, (`ack` for think/search turns), `delta`..., then `done` (or `error`).
`GET /api/turns?limit=` shows the per-turn routing and latency log.
