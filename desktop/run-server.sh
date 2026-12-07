#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="/home/cee/.gemini/antigravity/scratch/theta-protos"
CONFIG_ENV="/home/cee/.config/theta-protos/.env"
DATA_DIR="/home/cee/.local/share/theta-protos"

mkdir -p "$DATA_DIR"

# Load repo .env if present, then user config .env (user config wins)
load_env_file() {
  local f="$1"
  [[ -f "$f" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" == *=* ]] || continue
    local key="${line%%=*}"
    local val="${line#*=}"
    key="${key#"${key%%[![:space:]]*}"}"
    key="${key%"${key##*[![:space:]]}"}"
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    if [[ "$val" =~ ^\".*\"$ || "$val" =~ ^\'.*\'$ ]]; then
      val="${val:1:${#val}-2}"
    fi
    if [[ -n "$key" && -n "$val" ]]; then
      export "$key=$val"
    fi
  done < "$f"
}

load_env_file "$REPO_DIR/.env"
load_env_file "$CONFIG_ENV"

export HOST="${HOST:-127.0.0.1}"
export PORT="${PORT:-8780}"
export PROTOS_DATA="${PROTOS_DATA:-$DATA_DIR}"
export VANTAGE_BUNDLED="${VANTAGE_BUNDLED:-1}"
export PROTOS_DESKTOP_TOOLS="${PROTOS_DESKTOP_TOOLS:-1}"
export PROTOS_MAX_STEPS="${PROTOS_MAX_STEPS:-48}"
export PROTOS_TURN_SECONDS="${PROTOS_TURN_SECONDS:-600}"
export CALL_AMD="${CALL_AMD:-0}"
export PYTHONUNBUFFERED=1

export OLLAMA_CONTEXT_LENGTH="${OLLAMA_CONTEXT_LENGTH:-32768}"
# Auto-start local Ollama server if installed and not already running
if command -v ollama >/dev/null 2>&1; then
  if ! curl -sf --max-time 1 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
    OLLAMA_HOST=127.0.0.1:11434 OLLAMA_CONTEXT_LENGTH="$OLLAMA_CONTEXT_LENGTH" nohup ollama serve >> "$DATA_DIR/ollama.log" 2>&1 &
  fi
  export LOCAL_LLM_URL="${LOCAL_LLM_URL:-http://127.0.0.1:11434/v1}"
  export LOCAL_LLM_MODEL="${LOCAL_LLM_MODEL:-qwen3:14b}"
fi

unset RAILWAY_ENVIRONMENT PROTOS_PUBLIC

cd "$REPO_DIR"
if [[ -x "$REPO_DIR/.venv/bin/python" ]]; then
  exec "$REPO_DIR/.venv/bin/python" -m server
else
  exec python3 -m server
fi
