#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Run in the unzipped source directory with wasm32-unknown-unknown installed.
set -eu
cd "$(dirname "$0")"
dest="${1:-framealign.wasm}"
src=framealign-0.3.0-alpha.9-bridge.16
build=$(mktemp -d .build.XXXXXXXX)
trap 'rm -rf "$build"' EXIT
# Hide the native FFmpeg exports from this browser module. Only their
# no_mangle attributes change, in a temporary copy. All scoring stays intact.
cp -R "$src/regional" "$build/regional"
for rs in "$src"/*.rs; do
    sed '/^#\[no_mangle\]$/d' "$rs" > "$build/${rs##*/}"
done
compile () {
    if [ -n "${TARGET_SYSROOT:-}" ]; then
        set -- --sysroot "$TARGET_SYSROOT" "$@"
    fi
    rustc --edition=2021 --target wasm32-unknown-unknown \
        --remap-path-prefix="$build=framealign" -C opt-level=s -C panic=abort -C codegen-units=1 "$@"
}
compile --crate-name framealign --crate-type rlib \
    "$build/bridge.rs" -o "$build/libframealign.rlib"
compile --crate-name videobench --crate-type cdylib \
    -C lto=fat -C strip=symbols -C link-arg=--max-memory=67108864 \
    --extern "framealign=$build/libframealign.rlib" web.rs -o "$dest"
