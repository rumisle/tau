#!/usr/bin/env bash
# Builds tau.app for this Mac, signed with its development identity (notifications need a signed app, and the keychain
# knows the app by its signature), and puts it in /Applications; `--open` opens it. Its Rust (ext/) needs Rust 1.97.
set -euo pipefail
cd "$(dirname "$0")"
# The app's Rust makes NSH's runner the app's own to build. NSH's settings for it save size (one unit a crate, then all
# of them optimized as one); these use every core.
export CARGO_PROFILE_RUNNER_LTO=false CARGO_PROFILE_RUNNER_CODEGEN_UNITS=16
identity=$(security find-identity -v -p codesigning | awk -F'"' '/Apple Development|Developer ID Application/ {print $2; exit}')
nsh package App.tsx --target macos --sign "${identity:--}"
osascript -e 'quit app "tau"' || true
rm -rf /Applications/tau.app
cp -R .nsh/out/tau.app /Applications/
[ "${1:-}" = --open ] && open /Applications/tau.app
echo "installed /Applications/tau.app"
