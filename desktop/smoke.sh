#!/usr/bin/env bash
# Checks that a packaged app starts: it runs for some seconds in a home of its own, beside the user's copy, and must
# still be running then with no error in its log. It cannot read what package managers installed, as other Macs do not
# have it. Usage: desktop/smoke.sh <tau.app>
set -euo pipefail
home="$(mktemp -d)"
others='(version 1)(allow default)(deny file-read* (subpath "/nix") (subpath "/opt") (subpath "/usr/local"))'
HOME="$home" CFFIXED_USER_HOME="$home" sandbox-exec -p "$others" "$1/Contents/MacOS/tau" > "$home/out.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; wait $pid 2>/dev/null || true; rm -rf "$home"' EXIT
sleep 6
data="$home/Library/Application Support/dev.tau.desktop"
if ! kill -0 $pid 2>/dev/null || [ ! -d "$data" ] || grep -rE "ERROR|panicked" "$data" "$home/out.log" >&2; then
	echo "the app does not start" >&2
	cat "$home/out.log" >&2
	exit 1
fi
echo "the app starts"
