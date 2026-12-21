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
ffmpeg -v error -n -f lavfi -i testsrc2=size=1920x1080:rate=24:duration=2 -an \
    -vf setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709 \
    -c:v libx264 -crf 13 -threads 2 samples/reference.mp4
ffmpeg -v error -n -i samples/reference.mp4 -vf "select='not(eq(n,15))',setpts=N/(24*TB)" \
    -an -c:v libx264 -crf 21 -threads 2 samples/encode.mp4
sh tools/native/analyze.sh "$engine"
(cd samples/reports.* && python3 -I - <<'PY'
import json, re
from pathlib import Path
report = json.loads(Path('quality.json').read_bytes())
quality = report['frames']
assert report['models'] == {'neg':'vmaf_v0.6.1neg', 'v1':'vmaf_v1.0.16_3d0h', 'legacy':'vmaf_v0.6.1'}
assert report['vmaf_alias'] == 'neg'
assert report['pooled_metrics']['vmaf'] == report['pooled_metrics']['neg']
assert all(q['metrics']['vmaf'] == q['metrics']['neg'] for q in quality)
signals = json.loads(Path('signals.json').read_bytes())['decks']
pairs = re.findall(r'pair=(\d+) reference=(\d+) candidate=(\d+)', Path('alignment.log').read_text())
keys = {'vmaf','psnr_y','psnr_cb','psnr_cr','float_ssim','cambi_source','cambi','cambi_full_reference'}
assert len(quality) == 47 and all((keys | report['models'].keys()) <= q['metrics'].keys() for q in quality)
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
mv samples/reports.* only
mv samples/reference.mp4 depth.mp4
for vf in 'scale=640:360' 'setparams=color_trc=smpte2084' 'setparams=color_trc=unknown'; do
    ffmpeg -v error -n -i original.mp4 -vf "$vf" -an -c:v libx264 -threads 1 -crf 13 samples/reference.mp4
    if sh tools/native/analyze.sh "$engine"; then
        echo "Unexpected quality score for $vf." >&2
        exit 1
    fi
    (cd samples/reports.* && test -s signals.json && test ! -e quality.json)
    mv samples/reports.* "$(mktemp -d ./rejected.XXXXXXXX)/run"
    rm samples/reference.mp4
done
for deck in reference encode; do
    ffmpeg -v error -y -f lavfi -i testsrc2=size=256x144:rate=24:duration=1 -an \
        -vf setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709 \
        -c:v libx264 -threads 1 -crf 16 "samples/$deck.mp4"
done
sh tools/native/analyze.sh "$engine"
(cd samples/reports.* && python3 -I - <<'PY'
import json
report = json.load(open('quality.json'))
assert not report['models'] and report['vmaf_alias'] is None and report['frames']
for row in report['frames']:
    assert {'psnr_y', 'psnr_cb', 'psnr_cr', 'float_ssim'} <= row['metrics'].keys()
    assert not {'vmaf', 'neg', 'v1', 'legacy'} & row['metrics'].keys()
PY
)
echo 'Passed 47/47 pairs, model labels, CAMBI, signals-only, depth, resolution and transfer checks.'
