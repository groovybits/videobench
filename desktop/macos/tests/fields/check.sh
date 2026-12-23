#!/bin/sh
# Run from desktop/macos using the app's Homebrew FFmpeg.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for rate in 50 60000/1001; do
    for order in top bottom; do
        stem="$tmp/${rate%/*}-$order"
        first=tff
        [ "$order" = top ] || first=bff
        # Use gray motion to compare retained rows even after RGBA conversion.
        # Four nonzero frame intervals expose accidental PTS rebasing.
        ffmpeg -nostdin -v error -f lavfi -i "testsrc2=size=160x96:rate=$rate" \
          -vf "hue=s=0,tinterlace=mode=interleave_$order,setpts=PTS+4" -frames:v 9 \
          -flags +ilme+ildct -x264-params "$first=1" -c:v libx264 -threads 2 \
          -fps_mode passthrough -video_track_timescale 90000 -movie_timescale 90000 "$stem.mp4"
        ffmpeg -nostdin -v error -i "$stem.mp4" -fps_mode passthrough \
          -c:v rawvideo -pix_fmt rgba -threads:v 1 -f rawvideo "$stem.rgba"
    done
done
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=160x96:rate=25 -frames:v 4 \
   -c:v libx264 -threads 2 "$tmp/progressive.mp4"
ffmpeg -nostdin -v error -i "$tmp/progressive.mp4" -fps_mode passthrough \
   -c:v rawvideo -pix_fmt rgba -threads:v 1 -f rawvideo "$tmp/progressive.rgba"
ffmpeg -nostdin -v error -f lavfi -i testsrc2=size=160x96:rate=50 -frames:v 9 \
   -vf "tinterlace=mode=interleave_top,select='not(eq(n,3))'" -fps_mode passthrough \
   -flags +ilme+ildct -x264-params tff=1 -c:v libx264 -threads 2 "$tmp/gap.mp4"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/FieldReader.swift tests/fields/main.swift -o "$tmp/check"
"$tmp/check" "$tmp"
