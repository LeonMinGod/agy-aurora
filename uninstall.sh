#!/usr/bin/env sh
# AGY Aurora — macOS / Linux uninstaller.
# Removes ONLY plugins/agy-aurora/. Your media files are never deleted.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ is required. Install it from https://nodejs.org/ and retry." >&2
  exit 1
fi

cd "$ROOT"
exec node scripts/uninstall.mjs "$@"
