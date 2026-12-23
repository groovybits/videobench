#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Run from desktop/macos using the app's Homebrew FFmpeg and Python.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Lossless gray bars with a non-square sample aspect and explicit range.
ffmpeg -nostdin -v error -f lavfi \
    -i "nullsrc=s=160x96:r=25,geq=lum='if(lt(X,W/2),16,235)':cb=128:cr=128,setsar=4/3" \
    -frames:v 4 -c:v libx264 -qp 0 -threads 2 -video_track_timescale 90000 \
    -x264-params "colorprim=bt709:transfer=bt709:colormatrix=bt709:range=tv" "$tmp/bars.mp4"
# Mark the same codes full-range, without changing a sample.
ffmpeg -nostdin -v error -i "$tmp/bars.mp4" -c:v copy -bsf:v h264_metadata=video_full_range_flag=1 \
    -color_range pc "$tmp/full.mp4"
ffmpeg -nostdin -v error -i "$tmp/bars.mp4" -c:v copy -bsf:v h264_metadata=transfer_characteristics=16 \
    -color_trc smpte2084 "$tmp/hdr.mp4"
ffmpeg -nostdin -v error -display_rotation:v:0 90 -i "$tmp/bars.mp4" -c copy "$tmp/rotated.mp4"
# A nonzero origin and a half-tick second field exercise the original clock.
ffmpeg -nostdin -v error -f lavfi -i testsrc2=s=160x96:r=60000/1001 \
    -vf "tinterlace=mode=interleave_top,setpts=PTS+4" -frames:v 5 \
    -flags +ilme+ildct -x264-params "tff=1:colorprim=bt709:transfer=bt709:colormatrix=bt709:range=tv" \
    -c:v libx264 -threads 2 -fps_mode passthrough -video_track_timescale 90000 \
    -movie_timescale 90000 "$tmp/top.mp4"

# Exercise real Bundle.main lookup without installing or opening an app.
contents="$tmp/Check.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources/Experiment"
cp ../../tools/picture_plan.py "$contents/Resources/Experiment/"
plutil -create xml1 "$contents/Info.plist"
plutil -insert CFBundleExecutable -string check "$contents/Info.plist"
plutil -insert CFBundlePackageType -string APPL "$contents/Info.plist"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/VMAFJob.swift Sources/QuickEncodes.swift \
    Sources/FieldReader.swift Sources/PicturePlan.swift tests/picture/main.swift -o "$contents/MacOS/check"
"$contents/MacOS/check" "$tmp"
