#!/bin/sh
# Developer-only smoke runner for an already-booted iOS simulator.
set -eu

if [ "$#" -ne 3 ] || [ -z "$1" ] || [ -z "$2" ]; then
    printf 'Usage: %s LIBRARY NEW_OUTPUT_DIR SIMULATOR_UUID\n' "$0" >&2
    exit 2
fi

uuid=$3
case "$uuid" in
    *[!0123456789abcdefABCDEF-]*|*-*-*-*-*-*)
        printf 'Expected an exact simulator UUID.\n' >&2
        exit 2
        ;;
    ????????-????-????-????-????????????) ;;
    *) printf 'Expected an exact simulator UUID.\n' >&2; exit 2 ;;
esac

cwd=$(pwd -P)
case "$1" in /*) library=$1 ;; *) library=$cwd/$1 ;; esac
case "$2" in /*) output=$2 ;; *) output=$cwd/$2 ;; esac
if [ ! -f "$library" ] || [ ! -r "$library" ]; then
    printf 'Library is not a readable file: %s\n' "$library" >&2
    exit 2
fi

umask 077
mkdir "$output"
output=$(CDPATH= cd -P "$output" && pwd -P)
cat > "$output/main.c" <<'MAIN'
#include <stdio.h>

extern int vb_smoke(void);

int main(void)
{
    int result = vb_smoke();
    printf("vb_smoke() = %d\n", result);
    return result != 0;
}
MAIN

sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun --sdk iphonesimulator clang \
    -target arm64-apple-ios17.0-simulator -isysroot "$sdk" \
    "$output/main.c" "$library" -o "$output/vb-mobile-smoke" \
    -framework AudioToolbox -framework CoreMedia -framework CoreVideo \
    -framework Foundation -framework VideoToolbox -lc++ -lz

exec xcrun simctl spawn "$uuid" "$output/vb-mobile-smoke"
