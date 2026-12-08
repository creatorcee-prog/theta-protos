#!/usr/bin/env bash
set -euo pipefail
APP_DIR="/home/cee/.gemini/antigravity/scratch/theta-protos/desktop"
cd "$APP_DIR"
# Use Electron's native binary directly so system Node.js shared-lib updates never block launching Theta
ELECTRON_BIN="$APP_DIR/node_modules/electron/dist/electron"
[ -x "$ELECTRON_BIN" ] || ELECTRON_BIN="$APP_DIR/node_modules/.bin/electron"
# Use XWayland + explicit WM_CLASS=Theta so KDE Task Manager pinning and transparent overlays work cleanly
exec "$ELECTRON_BIN" --ozone-platform=x11 --class=theta-protos "$APP_DIR" "$@"
