#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Usage: [FFMPEG_PREFIX=/trusted/install] sh build-inventory.sh OUTPUT
# Otherwise use the system pkg-config or the executable selected by PKG_CONFIG.
set -ef
[ "$#" = 1 ] && [ -n "$1" ] || { echo "Usage: $0 OUTPUT" >&2; exit 2; }
out=$1
[ ! -e "$out" ] && [ ! -L "$out" ] || { echo "Choose a new output file." >&2; exit 2; }
src=$(dirname "$0")/inventory.c
filter=0
if [ -n "$FFMPEG_PREFIX" ]; then
    prefix=$FFMPEG_PREFIX
    case "$prefix" in /*) ;; *) echo 'FFMPEG_PREFIX must be absolute.' >&2; exit 2 ;; esac
    # Never silently substitute system libraries for a missing prefix.
    has_lib() {
        [ -f "$prefix/include/lib$1/$1.h" ] &&
            { [ -f "$prefix/lib/lib$1.dylib" ] || [ -f "$prefix/lib/lib$1.so" ]; }
    }
    for lib in avformat avcodec avutil; do
        has_lib "$lib" || { echo "Missing shared lib$lib or its headers in FFMPEG_PREFIX." >&2; exit 1; }
    done
    set -- -lavformat -lavcodec -lavutil
    if has_lib avfilter; then filter=1; set -- -lavfilter "$@"; fi
    set -- "-I$prefix/include" "-L$prefix/lib" -Xlinker -rpath -Xlinker "$prefix/lib" "$@"
else
    pc=$PKG_CONFIG
    if [ -z "$pc" ]; then pc=pkg-config; fi
    set -- libavformat libavcodec libavutil
    if "$pc" --exists libavfilter; then filter=1; set -- libavfilter "$@"; fi
    flags=$("$pc" --cflags --libs "$@")
    # Split trusted pkg-config flags with pathname expansion disabled.
    set -- $flags
fi
if [ -z "$CC" ]; then CC=cc; fi
exec "$CC" -std=c11 -Wall -Wextra -Werror -DHAVE_AVFILTER="$filter" "$src" "$@" -o "$out"
