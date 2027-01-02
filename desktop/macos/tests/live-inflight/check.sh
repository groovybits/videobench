#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
here=$(cd "$(dirname "$0")" && pwd)
sources="$here/../../Sources"
temp=$(mktemp -d "${TMPDIR:-/tmp}/studio-live-inflight.XXXXXX")
trap 'rm -rf "$temp"' EXIT HUP INT TERM
sed '/^let app = NSApplication.shared$/,$d' "$sources/main.swift" > "$temp/main.swift"
cat "$here/Check.swift" >> "$temp/main.swift"
set --
for source in "$sources"/*.swift; do
    [ "$(basename "$source")" = main.swift ] || set -- "$@" "$source"
done
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$temp/modules" "$@" "$temp/main.swift" -o "$temp/check"
run_case() {
    video=$1 audio=$2
    dir="$temp/$video-$audio"
    mkdir "$dir"
    ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=12 \
        -f lavfi -i sine=frequency=997:sample_rate=48000:duration=12 \
        -c:v "$video" -g 12 -threads 1 -c:a "$audio" -b:a 192k \
        -muxrate 24M -f mpegts "$dir/source.ts"
    "$temp/check" "$dir" "$dir/source.ts"
}
pids=''
for video in libx264 mpeg2video; do
    for audio in aac ac3 mp2; do
        run_case "$video" "$audio" > "$temp/$video-$audio.log" 2>&1 &
        pids="$pids $!"
    done
done
status=0
for pid in $pids; do wait "$pid" || status=1; done
for video in libx264 mpeg2video; do
    for audio in aac ac3 mp2; do
        printf '%s/%s: ' "$video" "$audio"
        cat "$temp/$video-$audio.log"
    done
done
exit "$status"
