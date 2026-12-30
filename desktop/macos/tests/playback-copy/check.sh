#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Run from desktop/macos in a Mac desktop session. Only synthetic fixtures.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ffmpeg -nostdin -v error -n -f lavfi -i testsrc2=s=320x180:r=24000/1001:d=1 \
    -an -c:v libx264 -threads 2 "$tmp/ordinary.mp4"
ffmpeg -nostdin -v error -n -i "$tmp/ordinary.mp4" -f lavfi -i anullsrc=r=48000:cl=stereo:d=1 \
    -vf 'select=not(eq(n\,8))' -fps_mode passthrough -c:v libsvtav1 -preset 11 \
    -crf 35 -pix_fmt yuv420p10le -c:a aac -movflags +faststart "$tmp/delivery.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/MovieReader.swift Sources/VMAFJob.swift Sources/PlaybackCopy.swift \
    tests/playback-copy/main.swift -o "$tmp/check"
python3 -IB tests/playback-copy/audio.py "$tmp"
if test -f "$tmp/verified.mp4"; then
    shasum -a 256 "$tmp/delivery.mp4" "$tmp/verified.mp4" | cut -d ' ' -f1 > "$tmp/expected"
    cmp "$tmp/expected" "$tmp/hashes"
    echo "PASS original and playback SHA-256 in order"
    codec=$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$tmp/verified.mp4")
    test "$codec" = h264
    for name in delivery verified; do
        ffprobe -v error -select_streams a:0 -show_packets -show_data_hash sha256 \
            -show_entries packet=pts,duration,data_hash:packet_side_data= -of csv=p=0 "$tmp/$name.mp4" > "$tmp/$name.audio"
    done
    test -s "$tmp/delivery.audio"
    cmp "$tmp/delivery.audio" "$tmp/verified.audio"
    echo "PASS H.264 with identical AAC data and timestamps"
fi
