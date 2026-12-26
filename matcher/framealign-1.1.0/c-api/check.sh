#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
out=$1
export PKG_CONFIG_PATH="$out/test/lib/pkgconfig"
"$PKG_CONFIG" --exact-version="$2" libframealign
ccflags="-Wall -Wextra -Werror -pedantic $("$PKG_CONFIG" --cflags libframealign)"
# Check both dynamic loading and an explicitly selected archive. With both
# installed, pkg-config --static alone can still resolve the shared object.
shared=$("$PKG_CONFIG" --libs libframealign)
private=$("$PKG_CONFIG" --libs --static libframealign | sed 's/-lframealign//g')
"$CC" -std=c11 $ccflags test.c $shared -Wl,-rpath,"$out/test/lib" -o "$out/shared"
"$CC" -std=c11 $ccflags test.c "$out/test/lib/libframealign.a" $private -o "$out/static"
"$out/shared"
"$out/static"
"$CC" -std=c99 $ccflags drop.c $shared -Wl,-rpath,"$out/test/lib" -o "$out/c-drop"
"$RUSTC" --edition=2021 --crate-name framealign --crate-type=rlib ../bridge.rs --out-dir "$out"
"$RUSTC" --edition=2021 --extern "framealign=$out/libframealign.rlib" drop.rs -o "$out/rust-drop"
"$out/c-drop" > "$out/c-map"
"$out/rust-drop" > "$out/rust-map"
diff -u "$out/rust-map" "$out/c-map"
echo 'C99 and Rust matched the same 11 pairs after the drop'
