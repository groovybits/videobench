#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
here=$(cd "$(dirname "$0")" && pwd)
sources="$here/../../Sources"
temp=$(mktemp -d "${TMPDIR:-/tmp}/studio-live-review.XXXXXX")
trap 'rm -rf "$temp"' EXIT
hls_only=${1:-}
player="$here/../../../../lab/videobench/bench.js"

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
xcrun swiftc -D VB_HLS_TEST -target "$(uname -m)-apple-macos14.0" -module-cache-path "$temp/modules" \
    "$@" "$temp/main.swift" -o "$temp/check"
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=160x90:rate=25:duration=19 \
    -f lavfi -i 'aevalsrc=0.125*sin(2*PI*t*if(lt(t\,1)\,440\,if(lt(t\,2)\,880\,1320))):s=48000:d=19' \
    -vf 'drawbox=0:0:48:48:gray:t=fill,drawbox=0:0:48:48:white:t=fill:enable=lt(t\,1),drawbox=0:0:48:48:black:t=fill:enable=gte(t\,2)' \
    -c:v libx264 -bf 0 -g 25 -sc_threshold 0 -threads 1 -c:a aac -f hls -hls_time 1 -hls_list_size 0 \
    -hls_segment_filename "$temp/segment-%02d.ts" "$temp/generated.m3u8"
check_hls_archive() {
    ffmpeg -v error -xerror -nostdin -i "$temp/HLS-whole.ts" -map 0:p:1:v:0 -map 0:p:1:a:0 -f null -
    python3 "$here/hls-content.py" "$temp/HLS-whole.ts" "$temp/HLS-B.mp4"
    node "$here/hls-relink.mjs" "$temp/HLS-B.mp4"
}
if [ "$hls_only" = "--hls-only" ]; then
    "$temp/check" --hls-only "$temp" "$player"
    check_hls_archive
    exit
fi
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
    -c:v libx264 -g 12 -threads 1 -f mpegts "$temp/AVC.ts"
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
    -c:v mpeg2video -g 12 -threads 1 -f mpegts "$temp/MPEG-2.ts"
ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=3 \
    -f lavfi -i sine=frequency=997:sample_rate=48000:duration=3 \
    -c:v libx264 -bf 0 -g 12 -threads 1 -c:a aac -f mpegts "$temp/Encode.ts"
"$temp/check" "$temp" "$temp/AVC.ts" "$temp/MPEG-2.ts" "$player" "$temp/Encode.ts"
check_hls_archive
