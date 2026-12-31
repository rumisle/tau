#!/usr/bin/env bash
# Builds the app on a Mac and signs it, as notifications and the keychain need. It needs Rust 1.97 or later (native/).
# Usage: desktop/scripts/package-mac.sh --install        puts it in this Mac's /Applications and opens it
#        desktop/scripts/package-mac.sh <build number>   makes what a release has, in desktop/.nsh/release/: a disk image
#          notarized by Apple, and an archive the app updates itself from. scripts/release.sh runs it (docs/release.md,
#          which says what the keys are).
set -euo pipefail
[ -n "${1:-}" ] || { sed -n '3,6s/^# //p' "$0" >&2; exit 2; }
build="$1"
cd "$(dirname "$0")/.."
keys="$HOME/.config/tau"
[ -f "$keys/release.env" ] && . "$keys/release.env"
nsh --version | grep -q "^nsh 0\.12\." || { echo "the app needs NSH 0.12, not $(nsh --version)" >&2; exit 1; }

keychain="$HOME/Library/Keychains/tau-signing.keychain-db"
password="$keys/developer-id/keychain-password"
[ -f "$password" ] && security unlock-keychain -p "$(cat "$password")" "$keychain"
if [ "$build" = --install ]; then
	identity=$(security find-identity -v -p codesigning | awk -F'"' '/Developer ID Application|Apple Development/ {print $2}' | sort -r | head -n 1)
	# NSH builds its runner to be small, which takes long. This uses every core.
	export CARGO_PROFILE_RUNNER_LTO=false CARGO_PROFILE_RUNNER_CODEGEN_UNITS=16
	options=(--sign "${identity:--}")
else
	identity=$(security find-identity -v -p codesigning "$keychain" | awk -F'"' '/Developer ID Application/ {print $2; exit}')
	[ -n "$identity" ] || { echo "no Developer ID certificate in $keychain" >&2; exit 1; }
	options=(--build "$build" --sign "$identity")
fi
# Linked by Apple's tools with the system's libraries only: with a package manager's, the app starts on this Mac alone.
unset LIBRARY_PATH
export CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER=/usr/bin/cc
nsh package App.tsx --target macos "${options[@]}"
app="$PWD/.nsh/out/tau.app"
foreign=$(otool -L "$app/Contents/MacOS/tau" | tail -n +2 | grep -vE '^[[:space:]]+/(usr/lib|System/Library)/' || true)
[ -z "$foreign" ] || { echo "the app needs libraries other Macs do not have:" "$foreign" >&2; exit 1; }

if [ "$build" = --install ]; then
	osascript -e 'quit app "tau"' || true
	rm -rf /Applications/tau.app
	cp -R "$app" /Applications/
	open /Applications/tau.app
	echo "installed /Applications/tau.app"
	exit
fi

out="$PWD/.nsh/release"
rm -rf "$out" && mkdir -p "$out"
version=$(plutil -extract version raw nsh.json)
image="$(mktemp -d)"
home="$(mktemp -d)"
trap 'rm -rf "$image" "$home"' EXIT
ditto "$app" "$image/tau.app"
ln -s /Applications "$image/Applications"
hdiutil create -quiet -volname tau -srcfolder "$image" -format ULFO -ov "$out/tau.dmg"
codesign --sign "$identity" --timestamp "$out/tau.dmg"

echo "notarizing"
key=$(ls "$keys"/asc_AuthKey_*.p8 | head -n 1)
id=$(basename "$key" .p8)
notary=(--key "$key" --key-id "${id#asc_AuthKey_}" --issuer "$(tr -d '[:space:]' < "$keys/asc_issuer")")
xcrun notarytool submit "$out/tau.dmg" "${notary[@]}" --wait --timeout 30m | tee "$out/notary.log"
if ! grep -q "status: Accepted" "$out/notary.log"; then
	xcrun notarytool log "$(awk '/ id: / {print $2; exit}' "$out/notary.log")" "${notary[@]}" >&2
	exit 1
fi
rm "$out/notary.log"
# The image's ticket covers the app in it.
xcrun stapler staple -q "$out/tau.dmg"
xcrun stapler staple -q "$app"
spctl --assess --type execute "$app"

# It starts, beside the user's own, in a home of its own and without what package managers installed, and says nothing of
# an error.
others='(version 1)(allow default)(deny file-read* (subpath "/nix") (subpath "/opt") (subpath "/usr/local"))'
HOME="$home" CFFIXED_USER_HOME="$home" sandbox-exec -p "$others" "$app/Contents/MacOS/tau" > "$home/out.log" 2>&1 &
pid=$!
sleep 6
data="$home/Library/Application Support/dev.tau.desktop"
if ! kill -0 $pid 2>/dev/null || [ ! -d "$data" ] || grep -rE "ERROR|panicked" "$data" "$home/out.log" >&2; then
	kill $pid 2>/dev/null || true
	echo "the app does not start" >&2
	cat "$home/out.log" >&2
	exit 1
fi
kill $pid
wait $pid 2>/dev/null || true
echo "the app starts"

COPYFILE_DISABLE=1 tar -czf "$out/tau-$version-macos-$(uname -m | sed s/arm64/aarch64/).tar.gz" -C "$(dirname "$app")" tau.app
ls -l "$out"
