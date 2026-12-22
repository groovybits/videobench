#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
cd "$(dirname "$0")"
build=$(mktemp -d .test.XXXXXXXX)
trap 'rm -rf "$build"' EXIT
src=framealign-0.3.0-alpha.9-bridge.14
rustc --edition=2021 --crate-name framealign --crate-type rlib -C opt-level=2 \
   "$src/bridge.rs" -o "$build/libframealign.rlib"
rustc --edition=2021 --crate-name native -C opt-level=2 --extern "framealign=$build/libframealign.rlib" \
    native.rs -o "$build/native"
node test.mjs "$build/native" "${1:-.}"
