#!/bin/sh
# SPDX-License-Identifier: LGPL-2.1-or-later
# From desktop/macos. Requires the same Homebrew tools as the app.
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if [ "${1:-}" = "--long-profile" ]; then
    # Exercise the real match call across the 2,048-frame regional cutoff.
    # No VMAF evaluation is needed to check a known one-to-one source clock.
    ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=s=320x180:r=60 -frames:v 2120 \
        -c:v ffv1 -threads 2 "$tmp/a.nut"
    ffmpeg -nostdin -n -v error -i "$tmp/a.nut" -c:v libx264 -crf 40 -g 60 -threads 2 "$tmp/b.mp4"
    python3 -IB - "$tmp" <<'PYTHON'
from pathlib import Path
import runpy
import shutil
import sys
api = runpy.run_path('../../tools/scaled_vmaf.py')
options = api['match_options']
assert '--regional-recovery' in options([2048, 2048])
assert '--regional-recovery' not in options([2048, 2049])
assert options([2049, 2048]) == options([2048, 2049])
root = Path(sys.argv[1])
media = api['Media']({key: shutil.which(key) for key in ('framealign', 'ffmpeg')})
n = 2120
clock = dict(output_time_base='1/60', pictures=[dict(output_pts=i) for i in range(n)])
pairs = api['match'](media, [root/'a.nut', root/'b.mp4'], [clock, clock], [n, n])
assert all(i == j for i, j, _ in pairs)
assert len(pairs) >= n * 0.95, len(pairs)
print('PASS long-file tracking', len(pairs), '/', n, 'matched, zero wrong pairs')
PYTHON
    exit 0
fi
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
if [ "${1:-}" = "--direct" ]; then
    ffmpeg -nostdin -n -v error -f lavfi -i 'testsrc2=s=1920x1080:r=24' -frames:v 12 \
        -c:v libx264 -crf 14 -threads 2 -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709 "$tmp/A.mp4"
    ffmpeg -nostdin -n -v error -i "$tmp/A.mp4" -vf "select='not(eq(n,5))',setpts=N/(24*TB)" \
        -c:v libx264 -crf 28 -threads 2 -x264-params colorprim=bt709:transfer=bt709:colormatrix=bt709 "$tmp/B.mp4"
    "$contents/MacOS/check" --direct "$tmp"
    exit 0
fi
if [ "${1:-}" = "--phone" ]; then
    python3 -IB - <<'PYTHON'
import runpy
v = runpy.run_path('../../tools/scaled_vmaf.py')
assert v['fit_hd']([2160,3840]) == [1080,1920]
assert v['fit_hd']([3840,2160]) == [1920,1080]
assert v['fit_hd']([2160,2160]) == [1080,1080]
assert v['fit_duration']([1080,1920], [8,8]) == [1080,1920]
assert v['fit_duration']([1080,1920], [8,1440]) == [360,640]
assert v['fit_duration']([1920,1080], [4096,4096]) == [640,360]
assert '--regional-recovery' in v['match_options']([582,582],[360,640])
assert '--regional-recovery' not in v['match_options']([582,583],[360,640])
assert '--regional-recovery' not in v['match_options']([65,64],[1920,1080])
assert v['dimensions'](2160,3840,True)
assert not any(v['dimensions'](*size,True) for size in [(2160,3842),(359,640),(180,800),(178,320)])
print("PASS portrait/landscape grid, duration budget and geometry limits")
PYTHON
    ffmpeg -nostdin -n -v error -f lavfi \
        -i "testsrc2=s=3840x2160:r=60,format=yuv420p10le,setparams=range=limited:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc" \
        -frames:v 8 -threads 2 -color_range tv -colorspace bt2020nc -color_trc arib-std-b67 -color_primaries bt2020 \
        -c:v libx265 -preset ultrafast -tag:v hvc1 -x265-params log-level=error:pools=1:frame-threads=1 "$tmp/coded.mov"
    ffmpeg -nostdin -n -v error -display_rotation -90 -i "$tmp/coded.mov" -c copy "$tmp/phone.mov"
    ffmpeg -nostdin -n -v error -i "$tmp/phone.mov" -vf 'scale=1080:1920:flags=bicubic+accurate_rnd' \
        -color_range tv -colorspace bt2020nc -color_trc arib-std-b67 -color_primaries bt2020 \
        -threads 2 -c:v libx264 -crf 0 -preset ultrafast "$tmp/upright.mp4"
    ffmpeg -nostdin -n -v error -display_rotation 45 -i "$tmp/coded.mov" -c copy "$tmp/tilted.mov"
    ffmpeg -nostdin -n -v error -display_hflip -i "$tmp/coded.mov" -c copy "$tmp/reflected.mov"
    "$contents/MacOS/check" --phone "$tmp"
    exit 0
fi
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
