#!/usr/bin/env bash
# Builds the server as a release (docs/deploy.md): one bundle with pi in it, the image worker beside it, the two
# WebAssembly packages the bundle resolves at run time, so a machine needs only Node, not vendor/pi, and the web app it
# serves (docs/web.md) with the observatory (lab/observatory).
# In tree/ is what the user's extensions are made with (scripts/release-tree.ts), and in it NSH and TypeScript, which are
# for one processor (scripts/setup-nsh.sh): so there is another archive for arm64.
# Needs Rust and Zig the first time.
# Usage: scripts/build-release.sh [version]   -> dist/tau-server-<version>.tar.gz, dist/tau-server-<version>-arm64.tar.gz
# scripts/release.sh gives the version; alone, it is the commit's date and short hash (2026.10.27-9830ece).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
pi="$root/vendor/pi"
[ -d "$pi/packages/durable/dist" ] || { echo "no vendor/pi: run scripts/setup-pi.sh" >&2; exit 1; }
version="${1:-$(git log -1 --format=%cd --date=format:%Y.%m.%d)-$(git rev-parse --short HEAD)}"
revision="$(cat PI_REVISION)"
scripts/setup-nsh.sh linux-x64 linux-arm64
name="tau-server-$version"
out="$root/dist/$name"
rm -rf "$out" && mkdir -p "$out"
esbuild="$pi/node_modules/.bin/esbuild"

# CommonJS dependencies call require: the bundle gets one.
banner='import { createRequire as __tauRequire } from "node:module"; const require = __tauRequire(import.meta.url);'
# What the extensions that come with tau import (server/src/extensions/built-in.ts).
extensions=(--alias:tau/server=./server/src/extensions/api.ts --alias:tau/durable=./server/src/extensions/durable.ts --alias:tau=./desktop/core/contract.ts)
common=(--bundle --platform=node --format=esm --target=node22 --log-level=warning --legal-comments=none "--banner:js=$banner")
"$esbuild" server/src/release.ts "${common[@]}" "${extensions[@]}" --outfile="$out/tau-server.js" \
	--define:TAU_VERSION="\"$version\"" --define:TAU_PI_REVISION="\"$revision\""
# Workers start from files beside the bundle (new URL("./<name>.js", import.meta.url)): durable's image worker, code
# mode's QuickJS worker, and the search index's.
"$esbuild" "$pi/packages/durable/dist/images/node-worker.js" "${common[@]}" --outfile="$out/node-worker.js"
"$esbuild" "$pi/packages/codemode/dist/runtime/worker.js" "${common[@]}" --outfile="$out/worker.js"
"$esbuild" server/src/search/backfill-worker.ts "${common[@]}" --outfile="$out/backfill-worker.js"

# Resolved with createRequire from the bundle: node_modules beside it.
for package in quickjs-wasi @silvia-odwyer/photon; do
	mkdir -p "$out/node_modules/$package"
	cp -R "$pi/node_modules/$package/." "$out/node_modules/$package/"
done
rm -rf "$out/node_modules/quickjs-wasi/dist" "$out/node_modules/quickjs-wasi/src"

# The web app the server serves on its port (docs/web.md): web/ beside the bundle.
scripts/web/build.sh "$out/web" > /dev/null
# The observatory, under /observatory/: observatory/ beside it.
scripts/observatory/build.sh "$out/observatory" > /dev/null

node --no-warnings scripts/release-tree.ts "$out" linux-x64 linux-arm64

mkdir -p "$out/bin"
cp scripts/tau "$out/bin/tau"
chmod +x "$out/bin/tau"
cp LICENSE "$out/"
cat > "$out/package.json" <<JSON
{ "name": "tau-server", "version": "$version", "type": "module", "engines": { "node": ">=22.18" }, "piRevision": "$revision" }
JSON

# It works: says its version, and on a database of its own runs a command, code mode and search (scripts/check-release.ts).
[ "$(node "$out/tau-server.js" --version)" = "$version" ] || { echo "the bundle does not say its version" >&2; exit 1; }
(cd server && node --no-warnings ../scripts/check-release.ts "$out") || { echo "the release does not work: not packed" >&2; exit 1; }
pack() { # suffix, the system left out
	# Checking it has unpacked the tools.
	tar -C "$root/dist" --exclude="$name/tree/vendor/nsh/$2" --exclude="$name/tree/vendor/nsh/*/nsh" --exclude="$name/tree/vendor/nsh/*/typescript/lib/tsc" -czf "$root/dist/$name$1.tar.gz" "$name"
	echo "$root/dist/$name$1.tar.gz ($(du -h "$root/dist/$name$1.tar.gz" | cut -f1))"
}
pack "" linux-arm64
pack -arm64 linux-x64
