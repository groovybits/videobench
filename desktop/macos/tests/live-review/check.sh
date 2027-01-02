#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
here=$(cd "$(dirname "$0")" && pwd)
sources="$here/../../Sources"
temp=$(mktemp -d "${TMPDIR:-/tmp}/studio-live-review.XXXXXX")
trap 'rm -rf "$temp"' EXIT

# Use the app's types with a command-line entry point. No app bundle or sockets.
sed '/^let app = NSApplication.shared$/,$d' "$sources/main.swift" > "$temp/main.swift"
cat "$here/Check.swift" >> "$temp/main.swift"
set --
for source in "$sources"/*.swift; do
    [ "$(basename "$source")" = main.swift ] || set -- "$@" "$source"
done
if [ -n "${LIVE_REVIEW_LIBAV_PREFIX:-}" ]; then
    libav="$here/../../../../tools/libav-b"
    prefix="$LIVE_REVIEW_LIBAV_PREFIX"
    xcrun clang -target "$(uname -m)-apple-macos14.0" -std=c11 -I "$prefix/include" \
        -c "$libav/inspect.c" -o "$temp/inspect.o"
    set -- "$@" -D VB_LIBAV_CHECK -I "$libav" "$temp/inspect.o" -L "$prefix/lib" \
        -Xlinker -rpath -Xlinker "$prefix/lib" -lavformat -lavcodec -lavutil
fi
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$temp/modules" \
    "$@" "$temp/main.swift" -o "$temp/check"
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
    -c:v libx264 -g 12 -threads 1 -f mpegts "$temp/AVC.ts"
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
    -c:v mpeg2video -g 12 -threads 1 -f mpegts "$temp/MPEG-2.ts"
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
    -f lavfi -i sine=frequency=997:sample_rate=48000:duration=3 \
    -c:v libx264 -bf 0 -g 12 -threads 1 -c:a aac -f mpegts "$temp/Encode.ts"
"$temp/check" "$temp" "$temp/AVC.ts" "$temp/MPEG-2.ts" "$here/../../../../lab/videobench/bench.js" "$temp/Encode.ts"
