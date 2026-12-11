#!/usr/bin/env sh
# AGY Aurora — macOS / Linux installer.
# Copies the plugin into Antigravity's standard plugins directory.
# It never modifies any other plugin.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ is required. Install it from https://nodejs.org/ and retry." >&2
  exit 1
fi

cd "$ROOT"
exec node scripts/install.mjs "$@"
