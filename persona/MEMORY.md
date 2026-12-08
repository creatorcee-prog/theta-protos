# Environment & Project Memory (`persona/MEMORY.md`)

- **Theta App:** Local FastAPI/Python backend (`theta-protos.service` on `127.0.0.1:8780`) + Electron desktop app + iPhone PWA.
- **Local LLM Sweet Spot:** 16 GB VRAM fits ≤20B models comfortably (`gpt-oss:20b` MoE is primary local model; `qwen3:14b`, `gemma3:12b` also available). Ollama runs with Flash Attention + `q8_0` KV cache.
- **Calendar:** Theta's built-in in-app SQLite calendar works out of the box with no Google OAuth required; supports custom tags and colors.
- **Browser:** Theta's in-app Playwright browser has built-in network + cosmetic ad blocking enabled.

(Edit this file or let Theta's learning loop propose updates. Max ~2,200 chars injected into prompt.)
