#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Use Rust with the wasm32-unknown-unknown standard library installed.
set -eu
out=${1:-"$(dirname "$0")/../../lab/videobench/caption-core.wasm"}
set -- -o "$out"
if [ -n "${TARGET_SYSROOT:-}" ]; then
    set -- --sysroot "$TARGET_SYSROOT" "$@"
fi
rustc --edition=2021 --crate-type cdylib --crate-name caption_core \
    --target wasm32-unknown-unknown -C opt-level=s -C lto=fat \
    -C codegen-units=1 -C panic=abort -C strip=symbols \
    -C link-arg=--max-memory=33554432 \
    --remap-path-prefix="$(dirname "$0")=caption-core" \
    --remap-path-prefix="$(dirname "$0")/../../transport=transport" \
    "$(dirname "$0")/core.rs" "$@"
chmod a-x "$out"
