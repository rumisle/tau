#!/usr/bin/env bash
# Publishes a release of tau on GitHub: the server with its installer, and the apps for Mac and Windows
# (docs/release.md). The version is desktop/nsh.json's, and CHANGES.md starts with its notes. The apps are built over ssh,
# on the Mac that TAU_MAC or ~/.config/tau/mac names and the Windows machine that TAU_WINDOWS or ~/.config/tau/windows does.
# Usage: scripts/release.sh [--build-only]
set -euo pipefail
cd "$(dirname "$0")/.."
die() { echo "$*" >&2; exit 1; }
publish=1
[ "${1:-}" = --build-only ] && publish=

version=$(node -p 'require("./desktop/nsh.json").version')
tag="v$version"
mac="${TAU_MAC:-$(cat ~/.config/tau/mac 2>/dev/null || true)}"
windows="${TAU_WINDOWS:-$(cat ~/.config/tau/windows 2>/dev/null || true)}"
[ -n "$mac" ] || die "no Mac to build the app on: set TAU_MAC"
[ -n "$windows" ] || die "no Windows machine to build the app on: set TAU_WINDOWS"
# Asked first, as the builds take minutes.
ssh -o BatchMode=yes "$windows" exit < /dev/null || die "cannot reach $windows"
[ -z "$(git status --porcelain)" ] || die "commit first: a release is built from a commit"
if [ -n "$publish" ]; then
	git fetch -q origin main
	git merge-base --is-ancestor HEAD origin/main || die "push first: a release is a commit of main"
	! gh release view "$tag" > /dev/null 2>&1 || die "$tag is out already: raise the version in desktop/nsh.json"
fi

out="$PWD/dist/$tag"
rm -rf "$out" && mkdir -p "$out"
awk -v head="## $version" '/^## /{on = $0 == head; next} on' CHANGES.md | sed '/./,$!d' > "$out/notes.md"
[ "$(grep -m 1 '^## ' CHANGES.md)" = "## $version" ] && [ -s "$out/notes.md" ] || die "CHANGES.md does not start with the notes of $version"

(cd desktop && nsh check && nsh test && node scripts/check.mjs)
(cd extension-host && npm ci --silent && npm test)
scripts/build-release.sh "$version"
mv "dist/tau-server-$version.tar.gz" "dist/tau-server-$version-arm64.tar.gz" "$out/"
cp scripts/install.sh "$out/"

work=work/tau-release
run() { ssh -o BatchMode=yes "$mac" "$@" < /dev/null; }
run "mkdir -p $work"
source="$(mktemp -d)"
trap 'rm -rf "$source"' EXIT
git archive HEAD desktop client extensions extension-host/examples | tar -x -C "$source"
cp "$out/notes.md" "$source/notes.md"
rsync -a --delete --exclude .nsh --exclude target "$source/" "$mac:$work/"
build=$(git rev-list --count HEAD)
windows_app() {
	local old='Get-ChildItem client, desktop, extensions, extension-host -Exclude .nsh, target -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force'
	tar -C "$source" -cf - desktop client extensions extension-host | ssh -o BatchMode=yes "$windows" "New-Item -ItemType Directory -Force tau-release | Out-Null; cd tau-release; $old; cmd /c 'tar -xf -'"
	ssh -o BatchMode=yes "$windows" "powershell -NoProfile -ExecutionPolicy Bypass -File tau-release/desktop/scripts/package-windows.ps1 $build" < /dev/null
	scp -q -o BatchMode=yes "$windows:tau-release/desktop/.nsh/release/*" "$out/"
}
windows_app > "$out/windows.log" 2>&1 &
windows_built=$!
url="https://github.com/$(gh repo view --json nameWithOwner --jq .nameWithOwner)/releases/download/$tag"
run "cd $work && desktop/scripts/package-mac.sh $build"
wait $windows_built || { cat "$out/windows.log" >&2; die "the Windows app was not built"; }
rm "$out/windows.log"
# Both apps read the same latest.json, which only the Mac has the key to sign.
rsync -a "$out"/tau-*-windows-*.zip "$mac:$work/desktop/.nsh/release/"
run "{ [ ! -f ~/.config/tau/release.env ] || . ~/.config/tau/release.env; } && cd $work/desktop/.nsh/release && nsh update-manifest tau-$version-*.tar.gz tau-$version-*.zip --entry ../.. --notes ../../../notes.md --key ~/.config/tau/update.secret --base-url $url"
rsync -a "$mac:$work/desktop/.nsh/release/" "$out/"

ls -l "$out"
[ -n "$publish" ] || exit 0
# A draft until every file is there: tau upgrade, install.sh and the app all read the latest release.
gh release create "$tag" --draft --target "$(git rev-parse HEAD)" --title "tau $version" --notes-file "$out/notes.md" \
	"$out"/*.tar.gz "$out"/*.zip "$out/install.sh" "$out/tau.dmg" "$out/tau-setup.exe" "$out/latest.json" "$out/latest.json.sig"
gh release edit "$tag" --draft=false --latest
echo "released $version"
