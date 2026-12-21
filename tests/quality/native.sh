#!/bin/sh
# Requires a built local analysis image and FFmpeg with libx264.
set -eu
cd "$(dirname "$0")/../.."
engine=${1:-docker}
d=$(mktemp -d "${TMPDIR:-/tmp}/bench-test.XXXXXXXX")
trap 'rm -rf "$d"' EXIT
mkdir -p "$d/tools/native" "$d/samples"
cp tools/native/analyze.sh "$d/tools/native/"
cd "$d"
ffmpeg -v error -n -f lavfi -i testsrc2=size=640x360:rate=24:duration=2 -an \
    -c:v libx264 -crf 13 -threads 2 samples/reference.mp4
ffmpeg -v error -n -i samples/reference.mp4 -vf "select='not(eq(n,15))',setpts=N/(24*TB)" \
    -an -c:v libx264 -crf 21 -threads 2 samples/encode.mp4
sh tools/native/analyze.sh "$engine"
(cd samples/reports.* && python3 -I - <<'PY'
import json, re
from pathlib import Path
quality = json.loads(Path('quality.json').read_bytes())['frames']
signals = json.loads(Path('signals.json').read_bytes())['decks']
pairs = re.findall(r'pair=(\d+) reference=(\d+) candidate=(\d+)', Path('alignment.log').read_text())
keys = {'vmaf','psnr_y','psnr_cb','psnr_cr','float_ssim','cambi_source','cambi','cambi_full_reference'}
assert len(quality) == 47 and all(keys <= q['metrics'].keys() for q in quality)
assert [tuple(map(int,m)) for m in pairs] == [(i,i+int(i>=15),i) for i in range(47)]
assert [len(d['frames']) for d in signals] == [48,47]
assert all(d['frames'][0]['activity_gap'] == 'first' for d in signals)
assert all(any(f['activity_peak_bits'] for f in d['frames'][1:]) for d in signals)
assert all(f['activity_pct'] == f['activity_bits']*100/64
           for d in signals for f in d['frames'] if f['activity_bits'] is not None)
assert all(f['block'] is not None for d in signals for f in d['frames'])
PY
)
mv samples/reports.* aligned
mv samples/reference.mp4 original.mp4
ffmpeg -v error -n -i original.mp4 -pix_fmt yuv420p10le -c:v libx264 -threads 2 -crf 13 samples/reference.mp4
if sh tools/native/analyze.sh "$engine"; then
    echo 'Unexpected 10-bit conversion.' >&2
    exit 1
fi
check_depth() {
    (cd samples/reports.* && test ! -f quality.json && python3 -I - <<'PY'
import json
from pathlib import Path
decks = json.loads(Path('signals.json').read_bytes())['decks']
assert [d['bits'] for d in decks] == [10,8]
assert [len(d['frames']) for d in decks] == [48,47]
PY
    )
}
check_depth
mv samples/reports.* mixed
sh tools/native/analyze.sh "$engine" signals
check_depth
echo 'Passed 47/47 expected pairs, CAMBI, signals-only and mixed-depth rejection.'
