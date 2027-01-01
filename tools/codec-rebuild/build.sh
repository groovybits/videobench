#!/bin/sh
# Offline source build in a new directory. No application files are modified.
set -eu
here=$(CDPATH= cd -- "$(dirname "$0")" && pwd -P)
: "${WASI_SDK_PATH:?Set WASI_SDK_PATH to the macOS arm64 WASI SDK 27.0 directory}"
: "${BUILD_JOBS:=4}"
export BUILD_JOBS
test "$(head -1 "$WASI_SDK_PATH/VERSION")" = 27.0 || exit 2
case "$BUILD_JOBS" in ""|*[!0-9]*|0*) echo 'Choose a positive job count' >&2; exit 2;; esac
out=${1:?Provide a new output directory}
mkdir "$out"
out=$(cd "$out" && pwd -P)
build=$(mktemp -d "$out/.work.XXXXXX")
trap 'rm -rf "$build"' EXIT
trap 'exit 1' HUP INT TERM
cd "$here"
shasum -a 256 -c upstream.sha256
mkdir "$build/sdk"
cp -R "$WASI_SDK_PATH/bin" "$WASI_SDK_PATH/lib" "$WASI_SDK_PATH/share" "$build/sdk/"
cp -R upstream obj-kv src build-hevc.py build-aom.sh "$build/"
cd "$build"
tar -xf upstream/aom.tar.gz
mv libaom-3.12.1 aom
python3 -IB build-hevc.py
sh build-aom.sh
cp rebuild-soft-hevc.wasm "$out/soft-hevc.wasm"
cp libaom-out/soft-read.wasm libaom-out/soft-av1.wasm "$out/"
cd "$out"
shasum -a 256 -c "$here/modules.sha256"
