#!/usr/bin/env bash
# Builds the app to publish, on a Mac: signed with a Developer ID, notarized by Apple, in a disk image to download and
# an archive the app updates itself from. scripts/release.sh runs it (docs/release.md, which says what the keys are).
# Usage: desktop/release.sh <build number>   -> desktop/.nsh/release/
set -euo pipefail
build="$1"
cd "$(dirname "$0")"
keys="$HOME/.config/tau"
[ -f "$keys/release.env" ] && . "$keys/release.env"
keychain="$HOME/Library/Keychains/tau-signing.keychain-db"
nsh --version | grep -q "^nsh 0\.12\." || { echo "the app needs NSH 0.12, not $(nsh --version)" >&2; exit 1; }
version=$(plutil -extract version raw nsh.json)
out="$PWD/.nsh/release"
rm -rf "$out" && mkdir -p "$out"

security unlock-keychain -p "$(cat "$keys/developer-id/keychain-password")" "$keychain"
identity=$(security find-identity -v -p codesigning "$keychain" | awk -F'"' '/Developer ID Application/ {print $2; exit}')
[ -n "$identity" ] || { echo "no Developer ID certificate in $keychain" >&2; exit 1; }
# Linked by Apple's tools with the system's libraries only: with a package manager's, the app starts on this Mac alone.
unset LIBRARY_PATH
export CARGO_TARGET_AARCH64_APPLE_DARWIN_LINKER=/usr/bin/cc
nsh package App.tsx --target macos --build "$build" --sign "$identity"
app="$PWD/.nsh/out/tau.app"
foreign=$(otool -L "$app/Contents/MacOS/tau" | tail -n +2 | grep -vE '^[[:space:]]+/(usr/lib|System/Library)/' || true)
[ -z "$foreign" ] || { echo "the app needs libraries other Macs do not have:" "$foreign" >&2; exit 1; }

image="$(mktemp -d)"
trap 'rm -rf "$image"' EXIT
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
# The image's ticket covers the app in it.
xcrun stapler staple -q "$out/tau.dmg"
xcrun stapler staple -q "$app"
spctl --assess --type execute "$app"
./smoke.sh "$app"

archive="tau-$version-macos-$(uname -m | sed s/arm64/aarch64/).tar.gz"
COPYFILE_DISABLE=1 tar -czf "$out/$archive" -C "$(dirname "$app")" tau.app
rm "$out/notary.log"
ls -l "$out"
