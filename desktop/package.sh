#!/usr/bin/env bash
# Builds tau.app for this Mac and puts it in /Applications; `--open` opens it. It is signed, because notifications need
# that and the keychain knows the app by its signature: with a Developer ID as releases are, or a development identity.
# Its Rust (ext/) needs Rust 1.97.
set -euo pipefail
cd "$(dirname "$0")"
# The app's Rust makes NSH's runner the app's own to build. NSH's settings for it save size (one unit a crate, then all
# of them optimized as one); these use every core.
export CARGO_PROFILE_RUNNER_LTO=false CARGO_PROFILE_RUNNER_CODEGEN_UNITS=16
password="$HOME/.config/tau/developer-id/keychain-password"
[ -f "$password" ] && security unlock-keychain -p "$(cat "$password")" "$HOME/Library/Keychains/tau-signing.keychain-db"
identity=$(security find-identity -v -p codesigning | awk -F'"' '/Developer ID Application|Apple Development/ {print $2}' | sort -r | head -n 1)
# Linked by Apple's tools with the system's libraries only: with a package manager's, the app starts on this Mac alone.
unset LIBRARY_PATH
export CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER=/usr/bin/cc
nsh package App.tsx --target macos --sign "${identity:--}"
foreign=$(otool -L ".nsh/out/tau.app/Contents/MacOS/tau" | tail -n +2 | grep -vE '^[[:space:]]+/(usr/lib|System/Library)/' || true)
[ -z "$foreign" ] || { echo "the app needs libraries other Macs do not have:" "$foreign" >&2; exit 1; }
osascript -e 'quit app "tau"' || true
rm -rf /Applications/tau.app
cp -R .nsh/out/tau.app /Applications/
[ "${1:-}" = --open ] && open /Applications/tau.app
echo "installed /Applications/tau.app"
