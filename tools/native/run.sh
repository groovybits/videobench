#!/bin/sh
# Run with --network none and mount only a fresh folder of trusted samples.
set -eu
umask 077
case "${1:-all}" in
    all|signals) ;;
    *) echo 'Expected all or signals.' >&2; exit 2 ;;
esac
for name in reference.mp4 encode.mp4; do
    if [ -L "/work/$name" ] || [ ! -f "/work/$name" ]; then
        echo "Expected a regular /work/$name" >&2
        exit 1
    fi
done
for name in quality.json alignment.log signals.json; do
    if [ -L "/work/$name" ] || [ -e "/work/$name" ]; then
        echo "Refusing to overwrite /work/$name" >&2
        exit 1
    fi
done

# Keep FFmpeg's own log writers away from all host-controlled output paths.
tmp=$(mktemp -d /tmp/analysis.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
python3 -I /opt/analysis/inspect_video.py /work/reference.mp4 /work/encode.mp4 >signals.json
# Signal measurements remain useful even when native quality is unsupported.
python3 -I - <<'CHECK'
import shutil
with open('signals.json', 'rb') as src, open('/work/signals.json', 'xb') as dst:
    shutil.copyfileobj(src, dst)
CHECK
echo 'Created signals.json.'
if [ "${1:-all}" = signals ]; then exit 0; fi
ffmpeg-phalign -hide_banner -nostdin -nostats -noauto_conversion_filters \
    -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i /work/reference.mp4 \
    -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i /work/encode.mp4 \
    -filter_complex '[0:v:0][1:v:0]framealign=relock=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1[vr][vc];[vc][vr]libvmaf=model=version=vmaf_v0.6.1:feature=name=psnr|name=float_ssim|name=cambi\\:full_ref=true:log_fmt=json:log_path=quality.json[q]' \
    -map '[q]' -f null - 2>alignment.log || {
        echo 'Scoring failed. Keep signals.json for both decks. Check the bridge limits and use short, equal-size limited-range 8-bit YUV420P clips.' >&2
        exit 1
    }

# Exclusive creation also rejects symlinks appearing after the initial check.
python3 -I - <<'PY'
import json
from pathlib import Path
import shutil

report = Path('quality.json')
if not report.is_file() or not 0 < report.stat().st_size <= 4 * 1024**2:
    raise SystemExit('Missing or oversized quality report.')
if not 1 <= len(json.loads(report.read_bytes()).get('frames', [])) <= 2048:
    raise SystemExit('No usable matched frames.')
for name in ('quality.json', 'alignment.log'):
    with open(name, 'rb') as src, open('/work/' + name, 'xb') as dst:
        shutil.copyfileobj(src, dst)
PY
echo 'Created quality.json and alignment.log.'
