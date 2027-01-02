#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
set -eu
here=$(cd "$(dirname "$0")" && pwd)
sources="$here/../../Sources"
temp=$(mktemp -d "${TMPDIR:-/tmp}/studio-avc-audio.XXXXXX")
trap 'rm -rf "$temp"' EXIT HUP INT TERM
export PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
sed '/^let app = NSApplication.shared$/,$d' "$sources/main.swift" > "$temp/main.swift"
cat "$here/Check.swift" >> "$temp/main.swift"
set --
for source in "$sources"/*.swift; do
    [ "$(basename "$source")" = main.swift ] || set -- "$@" "$source"
done
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "$temp/modules" "$@" "$temp/main.swift" -o "$temp/check"
for audio in mp2 aac; do
    dir="$temp/$audio"
    mkdir "$dir"
    /opt/homebrew/bin/ffmpeg -v error -nostdin -n -f lavfi -i testsrc2=size=320x180:rate=25:duration=40 \
        -f lavfi -i sine=frequency=997:sample_rate=48000:duration=40 \
        -c:v libx264 -g 12 -threads 1 -c:a "$audio" -b:a 192k -muxrate 24M -f mpegts "$dir/source.ts"
    "$temp/check" "$dir" "$dir/source.ts"
    codec=$(/opt/homebrew/bin/ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of default=nw=1:nk=1 "$dir/playback.mp4")
    printf 'AVC/%s playback audio: %s\n' "$audio" "$codec"
    [ "$codec" = aac ]
done
