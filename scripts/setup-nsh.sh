#!/usr/bin/env bash
# Builds what the server checks and packs the user's extensions with (extension-host/build.ts) into vendor/nsh/<system>:
# NSH's command line cut down to that, and the TypeScript compiler that NSH checks with. tau has them of its own, so that
# they fit the app, and nobody has to install NSH.
# Usage: scripts/setup-nsh.sh [linux-x64] [linux-arm64]   (this machine's, if none is named)
# Needs Rust, and Zig as the C compiler: they build for both processors on either, and what they build needs no C library.
set -euo pipefail
cd "$(dirname "$0")/.."
root="$PWD"
version=0.12.0
# 1.101 makes it a third larger.
rust=1.98.1
typescript=7.1.2
declare -A sums=(
	[linux-x64]=LSv/JtN5OWFCbptROBUlqgGaYF1f7oF8jDCvrZiGIUQJZZEfCWI6QPVzV3L/o8at0PavPSzrjVhfUPdpJvg0cg==
	[linux-arm64]=zq0kYEeJC23DfgGqh8muxOJEAhNxbWpsHpjz1iSex7sO7mX5tGZsLPmIGQO7IkJPQYNLxSQRX4FHpvH094uT1w==
)
declare -A targets=([linux-x64]=x86_64-unknown-linux-musl [linux-arm64]=aarch64-unknown-linux-musl)
[ $# -gt 0 ] || set -- "$(node -p '`${process.platform}-${process.arch}`')"

mkdir -p vendor/nsh
at="$(cd vendor/nsh && pwd -P)"
patch="$root/extension-host/nsh/small.patch"
made="$version $rust $typescript $(sha256sum "$patch" | cut -c1-16)"

source() {
	[ "$(cat "$at/source/.made" 2>/dev/null)" = "$made" ] && return
	rm -rf "$at/source"
	git -c advice.detachedHead=false clone -q --depth 1 -b "v$version" https://github.com/longbridge/nsh "$at/source"
	git -C "$at/source" apply "$patch"
	# The components an extension can use, as the patch reads them instead of linking them all.
	(cd "$at/source" && cargo "+$rust" run -q -p nsh-base --example sets > sets.json)
	node -e 'const fs = require("fs"), z = require("zlib"); const b = fs.readFileSync(process.argv[1]); fs.writeFileSync(`${process.argv[1]}.br`, z.brotliCompressSync(b))' "$at/source/sets.json"
	printf '#!/bin/sh\nexec zig ar "$@"\n' > "$at/source/target/ar"
	chmod +x "$at/source/target/ar"
	echo "$made" > "$at/source/.made"
}

build() { # system
	local system="$1"
	[ -n "${targets[$system]:-}" ] || { echo "no NSH for $system" >&2; exit 1; }
	out="$at/$system"
	[ "$(cat "$out/made" 2>/dev/null)" = "$made" ] && return
	source
	echo "building NSH $version for $system"
	local target="${targets[$system]}" cc="$at/source/target/cc-$system"
	rustup target add --toolchain "$rust" "$target" 2> /dev/null
	printf '#!/bin/sh\nfor a; do shift; case $a in --target=*) ;; *) set -- "$@" "$a" ;; esac; done\nexec zig cc -target %s "$@"\n' "${target/unknown-/}" > "$cc"
	chmod +x "$cc"
	# The C headers of the system built for, not this one's.
	local zig triple="${target/-unknown/}" headers="-nostdinc"
	zig="$(zig env | sed -n 's/.*lib_dir[^"]*"\(.*\)".*/\1/p')"
	for each in include "libc/include/$triple" libc/include/generic-musl "libc/include/${triple%%-*}-linux-any" libc/include/any-linux-any; do headers+=" -isystem $zig/$each"; done
	(cd "$at/source" && env "BINDGEN_EXTRA_CLANG_ARGS_${target//-/_}=$headers" "CC_${target//-/_}=$cc" "AR_${target//-/_}=$at/source/target/ar" "CFLAGS_${target//-/_}=-Os -fno-asynchronous-unwind-tables -ffunction-sections -fno-sanitize=all" NSH_SETS="$at/source/sets.json.br" \
		RUSTFLAGS="-C linker=rust-lld -C link-self-contained=yes -C force-unwind-tables=no -C link-arg=--icf=all -C link-arg=--gc-sections -C link-arg=--pack-dyn-relocs=relr" \
		cargo "+$rust" build -q -p nsh-cli --profile small --target "$target")
	rm -rf "$out" && mkdir -p "$out"
	cp "$at/source/target/${targets[$system]}/small/nsh" "$out/nsh"
	cp "$at/source/LICENSE-APACHE" "$out/LICENSE"
	curl -fsSL "https://registry.npmjs.org/@typescript/typescript-$system/-/typescript-$system-$typescript.tgz" -o "$out/typescript.tgz"
	[ "$(openssl dgst -sha512 -binary "$out/typescript.tgz" | base64 -w0)" = "${sums[$system]}" ] || { echo "TypeScript for $system is not what it was" >&2; exit 1; }
	mkdir "$out/typescript" && tar -xzf "$out/typescript.tgz" -C "$out/typescript" --strip-components 1 && rm "$out/typescript.tgz"
	pack "$out/nsh" & pack "$out/typescript/lib/tsc"
	wait
	echo "$made" > "$out/made"
}
# For a release: half a minute, and a third of the size.
pack() {
	node -e 'const fs = require("fs"), { brotliCompressSync, constants: c } = require("zlib"), b = fs.readFileSync(process.argv[1]); fs.writeFileSync(`${process.argv[1]}.br`, brotliCompressSync(b, { params: { [c.BROTLI_PARAM_LGWIN]: 27, [c.BROTLI_PARAM_LARGE_WINDOW]: 1, [c.BROTLI_PARAM_SIZE_HINT]: b.length } }))' "$1"
}

for system; do build "$system"; done
# 20 GB
rm -rf "$at/source"
echo "NSH $version and TypeScript $typescript are in vendor/nsh"
