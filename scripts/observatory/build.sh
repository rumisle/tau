#!/usr/bin/env bash
# Builds the observatory (lab/observatory) into lab/observatory/dist, which the server serves under /observatory/ from
# a checkout and a release carries: Vite's production build for that path, without source maps.
# Usage: scripts/observatory/build.sh [out dir]
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
out="$(realpath -m "${1:-$root/lab/observatory/dist}")"
cd "$root/lab/observatory"
bun install --frozen-lockfile --silent
node_modules/.bin/vite build --base /observatory/ --outDir "$out" --emptyOutDir --logLevel error
find "$out" -name '*.map' -delete
echo "$out ($(du -sh "$out" | cut -f1))"
