#!/usr/bin/env bash
# Publishes a release of tau on GitHub: the server with its installer, and the Mac app (docs/release.md).
# The version is desktop/nsh.json's, and CHANGES.md starts with its notes. The app is built on the Mac that TAU_MAC or
# ~/.config/tau/mac names, over ssh. Usage: scripts/release.sh [--build-only]
set -euo pipefail
cd "$(dirname "$0")/.."
die() { echo "$*" >&2; exit 1; }
publish=1
[ "${1:-}" = --build-only ] && publish=

version=$(node -p 'require("./desktop/nsh.json").version')
tag="v$version"
mac="${TAU_MAC:-$(cat ~/.config/tau/mac 2>/dev/null || true)}"
[ -n "$mac" ] || die "no Mac to build the app on: set TAU_MAC"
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

(cd desktop && nsh check && nsh test && node check-look.ts)
scripts/build-release.sh "$version"
mv "dist/tau-server-$version.tar.gz" "$out/"
cp scripts/install.sh "$out/"

work=work/tau-release
run() { ssh -o BatchMode=yes "$mac" "$@" < /dev/null; }
run "mkdir -p $work"
source="$(mktemp -d)"
trap 'rm -rf "$source"' EXIT
git archive HEAD desktop client | tar -x -C "$source"
cp "$out/notes.md" "$source/notes.md"
rsync -a --delete --exclude .nsh --exclude target "$source/" "$mac:$work/"
url="https://github.com/$(gh repo view --json nameWithOwner --jq .nameWithOwner)/releases/download/$tag"
run "cd $work && desktop/release.sh $(git rev-list --count HEAD) notes.md $url"
rsync -a "$mac:$work/desktop/.nsh/release/" "$out/"

ls -l "$out"
[ -n "$publish" ] || exit 0
# A draft until every file is there: tau upgrade, install.sh and the app all read the latest release.
gh release create "$tag" --draft --target "$(git rev-parse HEAD)" --title "tau $version" --notes-file "$out/notes.md" \
	"$out"/*.tar.gz "$out/install.sh" "$out/tau.dmg" "$out/latest.json" "$out/latest.json.sig"
gh release edit "$tag" --draft=false --latest
echo "released $version"
