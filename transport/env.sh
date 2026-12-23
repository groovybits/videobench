#!/usr/bin/env bash
# Source in a Bash subshell from the crate root. Keep tool paths configurable.
if [[ -n ${TOOLS_PREFIX:-} ]]; then
    export PATH="$TOOLS_PREFIX/bin:$PATH"
    export ACLOCAL_PATH="$TOOLS_PREFIX/share/aclocal${ACLOCAL_PATH:+:$ACLOCAL_PATH}"
    export PKG_CONFIG_PATH="$TOOLS_PREFIX/lib/pkgconfig:$TOOLS_PREFIX/share/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
fi
if [[ -z ${LIBTOOLIZE:-} ]] && command -v glibtoolize >/dev/null; then
    export LIBTOOLIZE=glibtoolize
fi
if [[ $(uname -s) == Darwin ]]; then
    if [[ -z ${SDKROOT:-} ]]; then
        SDKROOT=$(xcrun --sdk macosx --show-sdk-path)
        export SDKROOT
    fi
    if [[ -z ${LIBCLANG_PATH:-} ]]; then
        clang_path=$(xcrun --find clang)
        clang_lib=$(cd "$(dirname "$clang_path")/../lib" && pwd -P)
        if [[ -f "$clang_lib/libclang.dylib" ]]; then
            export LIBCLANG_PATH="$clang_lib"
        fi
    fi
fi
if [[ -n ${SDKROOT:-} && -z ${BINDGEN_EXTRA_CLANG_ARGS:-} ]]; then
    export BINDGEN_EXTRA_CLANG_ARGS="-isysroot \"$SDKROOT\""
fi
# An exported U is interpreted by Make as the suffix for replacement objects.
export -n U
