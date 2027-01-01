#!/bin/sh
# Build two separate 8-bit libaom reactors in an isolated work directory.
set -eu
cd "$(dirname "$0")"
root=$(pwd -P)
sdk="$root/sdk"
adapter=src
output=./libaom-out
mkdir "$output"
build="$output/.build"
trap 'rm -rf "$build"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$build/tmp"
TMPDIR="$root/${build#./}/tmp"
export TMPDIR
export LC_ALL=C

build_aom() {
    name=$1
    encoder=$2
    decoder=$3
    cxx_flags=$4
    dir="$build/obj-$name"
    c_flags='-O2 -DNDEBUG -msimd128 -mllvm -wasm-enable-sjlj -mexception-handling'

    cmake -S aom -B "$dir" -G Ninja \
        -DCMAKE_TOOLCHAIN_FILE="$sdk/share/cmake/wasi-sdk.cmake" \
        -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_C_FLAGS_RELEASE="$c_flags" -DCMAKE_CXX_FLAGS_RELEASE="$cxx_flags" \
        -DAOM_TARGET_CPU=generic -DBUILD_SHARED_LIBS=OFF \
        -DCONFIG_AV1_ENCODER="$encoder" -DCONFIG_AV1_DECODER="$decoder" \
        -DCONFIG_AV1_HIGHBITDEPTH=0 -DCONFIG_REALTIME_ONLY=1 \
        -DCONFIG_MULTITHREAD=0 -DCONFIG_RUNTIME_CPU_DETECT=0 \
        -DCONFIG_LIBYUV=0 -DCONFIG_WEBM_IO=0 \
        -DENABLE_DOCS=OFF -DENABLE_EXAMPLES=OFF -DENABLE_TESTS=OFF -DENABLE_TOOLS=OFF
    if [ "$name" = av1 ]; then
        # The supplied encoder cache resets Release C flags after libaom's
        # first configure appends its default C flags (including -std=c99).
        cmake -S aom -B "$dir" -DCMAKE_C_FLAGS_RELEASE="$c_flags"
    fi
    cmake --build "$dir" --target aom --parallel "$BUILD_JOBS"
}

link_module() {
    module=$1
    archive=$2
    shift 2
    "$sdk/bin/clang" -O2 -DNDEBUG -msimd128 -mllvm -wasm-enable-sjlj \
        -mexception-handling -mexec-model=reactor -I aom \
        -Wl,--strip-all,-z,stack-size=4194304,--max-memory=536870912 \
        -Wl,--export=finish,--export=begin,--export=result "$@" \
        "$adapter/$module.c" "$archive" -lsetjmp -o "$build/$module.wasm"
    mv "$build/$module.wasm" "$output/$module.wasm"
}

build_aom av1 1 0 '-O2 -DNDEBUG -msimd128'
build_aom read 0 1 '-O2 -DNDEBUG -msimd128 -mllvm -wasm-enable-sjlj -mexception-handling'
archive_dir=$build
link_module soft-av1 "$archive_dir/obj-av1/libaom.a" -Wl,--export=planes,--export=push
link_module soft-read "$archive_dir/obj-read/libaom.a" -Wl,--export=reserve,--export=decode

