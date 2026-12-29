#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# Generated variable-rate H.264 with WebKit's conflicting MP4 and coded tags.
set -eu
umask 077
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
app="$tmp/Check.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources/Experiment"
plutil -create xml1 "$app/Info.plist"
plutil -insert CFBundleExecutable -string check "$app/Info.plist"
plutil -insert CFBundlePackageType -string APPL "$app/Info.plist"
for name in scaled_vmaf scan_prepare picture_plan; do
    cp "../../tools/$name.py" "$app/Resources/Experiment/"
done
cp ../../lab/videobench/bench.js "$tmp/bench.js"
ffmpeg -v error -nostdin -n -f lavfi -i 'testsrc2=s=640x480:r=30:d=2' \
    -f lavfi -i 'anullsrc=r=48000:cl=stereo:d=2' \
    -vf 'settb=1/600,setpts=if(eq(N\,31)\,601\,N*20)' -enc_time_base:v 1:600 -fps_mode:v passthrough \
    -video_track_timescale 600 -c:v libx264 -threads 2 -bf 0 -pix_fmt yuv420p -c:a aac -color_range tv "$tmp/input.mp4"
# This fixture is deliberately inconsistent. No assumption can authorize
# measurement of the original. The native File command creates a separate copy.
for name in camera other; do
    transfer=iec61966-2-1
    if test "$name" = other; then transfer=bt709; fi
    ffmpeg -v error -nostdin -n -i "$tmp/input.mp4" -map 0 -c copy \
        -bsf:v h264_metadata=colour_primaries=2:transfer_characteristics=2:matrix_coefficients=2:video_full_range_flag=0 \
        -color_range pc -colorspace bt709 -color_primaries bt709 -color_trc "$transfer" \
        -video_track_timescale 600 -movflags +write_colr "$tmp/$name.mp4"
done
if test "${1:-}" = "--webkit"; then
    node tests/camera-copy/webkit.cjs "$tmp/bars.mp4"
fi
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/SelectedFile.swift Sources/Tape.swift Sources/TapePair.swift Sources/RecentTapes.swift \
    Sources/VMAFJob.swift Sources/StaticServer.swift Sources/AV1ReviewFile.swift Sources/DeliveryEncode.swift Sources/MovieReader.swift Sources/QuickEncodes.swift \
    Sources/PlaybackCopy.swift Sources/CameraCopy.swift tests/camera-copy/main.swift -o "$app/MacOS/check"
"$app/MacOS/check" "$tmp"
