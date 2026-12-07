#!/usr/bin/env bash
set -euo pipefail
APP_DIR="/home/cee/.gemini/antigravity/scratch/theta-protos/desktop"
cd "$APP_DIR"
# Use XWayland + explicit WM_CLASS=Theta so KDE Task Manager pinning and transparent overlays work cleanly
exec "$APP_DIR/node_modules/.bin/electron" --ozone-platform=x11 --class=theta-protos "$APP_DIR" "$@"
