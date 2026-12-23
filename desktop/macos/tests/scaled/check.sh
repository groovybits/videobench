#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# From desktop/macos. Requires the same Homebrew tools as the app.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
contents="$tmp/Scoring.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources/Experiment"
for script in picture_plan scan_prepare scaled_vmaf; do
    cp "../../tools/$script.py" "$contents/Resources/Experiment/"
done
plutil -create xml1 "$contents/Info.plist"
plutil -insert CFBundleExecutable -string check "$contents/Info.plist"
plutil -insert CFBundlePackageType -string APPL "$contents/Info.plist"
xcrun swiftc -target "$(uname -m)-apple-macos14.0" -module-cache-path "${SWIFT_MODULE_CACHE_PATH:-$tmp/cache}" \
    Sources/VMAFJob.swift tests/scaled/main.swift -o "$contents/MacOS/check"
if [ "${1:-}" = "--formats" ]; then
    ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=s=640x360:r=24 -frames:v 8 \
        -threads 1 -c:v libx264 -crf 14 -color_range tv -colorspace bt709 -color_trc bt709 \
        -color_primaries bt709 "$tmp/master.mp4"
    make_variant() {
        ffmpeg -nostdin -n -v error -i "$tmp/master.mp4" -vf scale=320:180 \
            -threads 1 -color_range tv -colorspace bt709 -color_trc bt709 -color_primaries bt709 "$@"
    }
    make_variant -c:v prores_ks -profile:v 3 -pix_fmt yuv422p10le "$tmp/prores.mov"
    make_variant -c:v prores_ks -profile:v 4 -pix_fmt yuv444p10le "$tmp/4444.mov"
    make_variant -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p10le \
        -x265-params log-level=error:pools=1:frame-threads=1 "$tmp/hevc.mov"
    make_variant -c:v ffv1 -pix_fmt yuv444p10le "$tmp/ffv1.mkv"
    make_variant -c:v libvpx-vp9 "$tmp/vp9.webm"
    make_variant -c:v mpeg4 "$tmp/mpeg4.avi"
    make_variant -c:v ffv1 -pix_fmt yuv422p10le "$tmp/ffv1.nut"
    hdr() {
        transfer=$1
        shift
        ffmpeg -nostdin -n -v error -f lavfi \
            -i "testsrc2=s=320x180:r=60,format=yuv420p10le,setparams=range=limited:color_primaries=bt2020:color_trc=$transfer:colorspace=bt2020nc" \
            -frames:v 8 -threads 1 -color_range tv -colorspace bt2020nc -color_trc "$transfer" -color_primaries bt2020 "$@"
    }
    hdr smpte2084 -c:v libx264 "$tmp/hdr.mov"
    hdr arib-std-b67 -c:v libx264 "$tmp/hlg.mp4"
    # Keep a one-tick increment every other picture on the HEVC input,
    # independently from the exact 60 Hz presentation clock on the MP4.
    hdr arib-std-b67 -vf 'settb=1/600,setpts=10*N+floor(N/2)' -enc_time_base:v filter \
        -fps_mode passthrough -c:v libx265 -tag:v hvc1 \
        -x265-params log-level=error:pools=1:frame-threads=1 "$tmp/hlg.mov"
    printf '#EXTM3U\n#EXTINF:1,\nmaster.mp4\n' > "$tmp/list.mov"
    ffmpeg -nostdin -n -v error -i "$tmp/master.mp4" -map 0:v -map 0:v -c copy "$tmp/dual.mkv"
    "$contents/MacOS/check" --formats "$tmp"
    exit 0
fi
# Two complete files without color tags. B omits one real picture.
ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=s=640x360:r=24 -frames:v 72 \
    -c:v libx264 -crf 16 -threads 1 "$tmp/a.mp4"
ffmpeg -nostdin -n -v error -i "$tmp/a.mp4" -vf "select='not(eq(n,25))',scale=320:180,setpts=N/(24*TB)" \
    -c:v libx264 -crf 18 -threads 1 "$tmp/b.mp4"
"$contents/MacOS/check" "$tmp/a.mp4" "$tmp/b.mp4" gap
# Optional extra control with two equally timed, untagged 360p and 180p movies.
if [ "$#" = 2 ]; then "$contents/MacOS/check" "$1" "$2" equal; fi
