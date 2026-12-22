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
# Only score the display condition we can verify. Preserve signals for all other inputs.
profile=$(python3 -I - <<'CHECK'
from fractions import Fraction
import json
import subprocess

expected = dict(pix_fmt='yuv420p', color_range='tv',
                color_space='bt709', color_transfer='bt709', color_primaries='bt709',
                interlaced_frame=0)
sizes = set()
for name, deck in zip(('reference', 'encode'), json.load(open('signals.json'))['decks'], strict=True):
    if not deck['frames'] or deck['truncated']:
        raise SystemExit('A deck is empty or truncated. Keep signals.json.')
    info = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-threads', '1', '-protocol_whitelist', 'file', '-f', 'mov',
        '-enable_drefs', '0', '-use_absolute_path', '0', '-max_pixels', '2073600',
        '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate:frame=width,height,' + ','.join(expected),
        '-of', 'json', '/work/' + name + '.mp4'], timeout=60))
    if (info['streams'][0]['avg_frame_rate'] == '0/0'
            or not 0 < Fraction(info['streams'][0]['avg_frame_rate']) <= 30
            or len(info['frames']) != len(deck['frames'])
            or any(f.get(k) != v for f in info['frames'] for k, v in expected.items())):
        raise SystemExit(f'{name} requires progressive, tagged limited-range BT.709 SDR YUV420P at up to 30 fps. Keep signals.json.')
    sizes.update((f['width'], f['height']) for f in info['frames'])
if len(sizes) != 1:
    raise SystemExit('Expected equal, fixed dimensions. Keep signals.json.')
print('1080p' if sizes == {(1920, 1080)} else 'metrics')
CHECK
)
models=''
features='name=psnr|name=float_ssim'
if [ "$profile" = 1080p ]; then
    models='path=/opt/vmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json\:name=v1\:cambi.enc_width=1920\:cambi.enc_height=1080\:cambi.enc_bitdepth=8|version=vmaf_v0.6.1neg\:name=neg|version=vmaf_v0.6.1\:name=legacy'
    features="$features|name=cambi\:full_ref=true"
else
    echo 'Outside 1920x1080. Running PSNR and SSIM only.'
fi
ffmpeg-phalign -hide_banner -nostdin -nostats -xerror -noauto_conversion_filters -filter_complex_threads 1 \
    -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i /work/reference.mp4 \
    -protocol_whitelist file -f mov -enable_drefs 0 -use_absolute_path 0 -i /work/encode.mp4 \
    -filter_complex "[0:v:0][1:v:0]framealign=file_recovery=1:regional_recovery=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1[vr][vc];[vc][vr]libvmaf=model='$models':n_threads=1:feature='$features':log_fmt=json:log_path=quality.json[q]" \
    -map '[q]' -f null - 2>alignment.log || {
        echo 'Scoring failed. Keep signals.json for both decks. Check the bridge limits and use short, equal-size limited-range 8-bit YUV420P clips.' >&2
        exit 1
    }

# Exclusive creation also rejects symlinks appearing after the initial check.
python3 -I - "$profile" <<'PY'
import json
import math
from pathlib import Path
import re
import shutil
import sys

report = Path('quality.json')
if not report.is_file() or not 0 < report.stat().st_size <= 4 * 1024**2:
    raise SystemExit('Missing or oversized quality report.')
data = json.loads(report.read_bytes())
frames = data.get('frames', [])
pairs = re.findall(rb'pair=(\d+) reference=\d+ candidate=\d+', Path('alignment.log').read_bytes())
if not 1 <= len(frames) <= 2048 or list(map(int, pairs)) != list(range(len(frames))):
    raise SystemExit('No usable matched frames.')
full = sys.argv[1] == '1080p'
data['models'] = dict(v1='vmaf_v1.0.16_3d0h', neg='vmaf_v0.6.1neg', legacy='vmaf_v0.6.1') if full else {}
data['vmaf_alias'] = 'neg' if full else None
for i, row in enumerate(frames):
    metrics = row['metrics']
    keys = ['psnr_y', 'psnr_cb', 'psnr_cr', 'float_ssim', *data['models']]
    if row['frameNum'] != i or not all(math.isfinite(metrics[key]) for key in keys):
        raise SystemExit('Invalid model trace.')
    if full:
        metrics['vmaf'] = metrics['neg']
    elif 'vmaf' in metrics:
        raise SystemExit('Unexpected model active outside 1080p.')
if full:
    data['pooled_metrics']['vmaf'] = data['pooled_metrics']['neg']
report.write_text(json.dumps(data, allow_nan=False, separators=(',', ':')))
for name in ('quality.json', 'alignment.log'):
    with open(name, 'rb') as src, open('/work/' + name, 'xb') as dst:
        shutil.copyfileobj(src, dst)
PY
echo 'Created quality.json and alignment.log.'
