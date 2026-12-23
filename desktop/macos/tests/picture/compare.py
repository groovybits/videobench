#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check reference-size preparation, source clocks and CSV coverage in the hidden Mac player."""
import argparse
import csv
from fractions import Fraction
import json
from pathlib import Path
import runpy
import subprocess
import tempfile

MAC = Path(__file__).resolve().parents[2]
BACKGROUND = MAC/'tests/background'
SMOKE = runpy.run_path(str(BACKGROUND/'run.py'))
run = SMOKE['run']
COUNT = 40


def fixtures(folder):
    a, b = folder/'reference.mp4', folder/'small.mp4'
    tags = 'setparams=range=tv:colorspace=bt709:color_trc=bt709:color_primaries=bt709'
    # Preserve equal presentation times with different track clocks. Copying
    # A's raw PTS or time base onto B must fail even if the offset is zero.
    for path, source, vf, scale in [
        (a, ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30000/1001'], tags, '90000'),
        (b, ['-i', a], 'scale=320:180:flags=area,'+tags, '30000'),
    ]:
        run('ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-filter_threads', '1', *source,
            '-vf', vf, '-frames:v', str(COUNT), '-c:v', 'libx264', '-crf', '16', '-threads:v', '1',
            '-video_track_timescale', scale, '-movie_timescale', scale, path)
    return a, b


def clock(path, size):
    data = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=time_base:frame=pts,width,height,interlaced_frame,color_range,color_space,color_transfer,color_primaries',
        '-of', 'json', path], timeout=20))
    base = Fraction(data['streams'][0]['time_base'])
    ticks = [f['pts'] for f in data['frames']]
    if len(ticks) != COUNT or any(pts*base != Fraction(i*1001, 30000) for i, pts in enumerate(ticks)):
        raise ValueError(f'Unexpected timing on {path.name}')
    for f in data['frames']:
        if ((f['width'], f['height']) != size or f['interlaced_frame'] or f.get('color_range') != 'tv'
                or any(f.get(k) != 'bt709' for k in ('color_space', 'color_primaries', 'color_transfer'))):
            raise ValueError(f'Expected progressive limited BT.709 on {path.name}')
    return base, ticks


def driver():
    # Only extend the background test driver. The controls, matcher and export
    # are the staged app's own code, including both native picture readouts.
    script = (BACKGROUND/'page.js').read_text()
    start, export = "el('compare').click();", 'const rows=await csv();'
    if script.count(start) != 1 or script.count(export) != 1:
        raise ValueError('Review the background driver before inserting picture checks.')
    controls = """
el('tab-cadence').click();
el('picture-settings').open=true;
if (el('scan-controls').hidden || el('picture-on').disabled || el('picture-on').checked)
    throw Error('Expected available, opt-in picture controls');
el('picture-on').click();
if (el('picture-options').hidden) throw Error('Picture settings unavailable');
for (const [id, value] of [['picture-target','reference'], ['picture-kernel','lanczos'],
                          ['range-a','limited'], ['range-b','auto']]) {
    const control=el(id);
    control.value=value;
    if (control.disabled || control.value!==value) throw Error('Cannot set '+id);
    control.dispatchEvent(new Event('input',{bubbles:true}));
}
"""
    evidence = r"""
if (el('bay-cadence').hidden) el('tab-cadence').click();
const total=EXPECTED_COUNT, paired=rows.trim().split('\n').length-1;
if (Number(el('count').textContent)!==paired) throw Error('Pair count disagrees with CSV');
for (const side of ['a','b']) {
    const readout=el('scan-readout-'+side);
    if (readout.hidden || !readout.textContent.includes('640×360 · lanczos · 8-bit limited → limited'))
        throw Error('Missing reference preparation on '+side+': '+readout.textContent);
    if (el('coverage-'+side).textContent!==(paired*100/total).toFixed(1)+'%' ||
        el('unpaired-'+side).textContent!==(total-paired)+' of '+total+' unpaired')
        throw Error('Coverage disagrees with source and CSV on '+side);
}
""".replace('EXPECTED_COUNT', str(COUNT))
    return script.replace(start, controls+start).replace(export, export+evidence)


def verify(report, clocks):
    with report.open(encoding='utf-8-sig', newline='') as source:
        rows = list(csv.DictReader(source, strict=True))
    previous = -1
    for row in rows:
        i = int(row['a_source_index'])
        if not previous < i < COUNT or int(row['b_minus_a_us']) != 0:
            raise ValueError(f'Repeated, out-of-order or shifted match at A index {i}')
        previous = i
        for side, (base, ticks) in clocks.items():
            when = int(ticks[i]*base*1_000_000 + Fraction(1, 2))
            if not row[side+'_picture'].startswith('640×360 · lanczos · 8-bit limited → limited'):
                raise ValueError(f'Unexpected picture settings on {side.upper()}')
            if (int(row[side+'_source_index']) != i or int(row[side+'_sample']) != i+1 or
                    int(row[side+'_source_pts']) != ticks[i] or Fraction(row[side+'_time_base']) != base or
                    int(row[side+'_time_us']) != when or row[side+'_scan'] != 'off' or row[side+'_field'] != ''):
                raise ValueError(f'Wrong match or source timing on {side.upper()} at A index {i}')
        if any(int(row[k]) for k in ('a_capture_warning', 'b_capture_warning', 'a_truncated', 'b_truncated',
                                     'seek_preview', 'identical_files', 'a_partial', 'b_partial')):
            raise ValueError(f'Unexpected capture warning, incomplete capture or shortcut at index {i}')
    if len(rows) != COUNT:
        raise ValueError(f'Only {len(rows)}/{COUNT} correct pairs on the generated resize control')
    print(f'PASS 640×360 vs 320×180 · {len(rows)}/{COUNT} pairs · both source clocks verified · zero shifts')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path, default=MAC/'build/VideoBench.app')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='picture-compare-') as directory:
        root = Path(directory).resolve()
        exe = SMOKE['build'](args.app, root)
        planner = exe.parents[1]/'Resources/Experiment/picture_plan.py'
        if planner.read_bytes() != (MAC.parents[1]/'tools/picture_plan.py').read_bytes():
            raise ValueError('Rebuild the app with the current picture planner.')
        a, b = fixtures(root)
        clocks = dict(a=clock(a, (640, 360)), b=clock(b, (320, 180)))
        if clocks['a'][0] == clocks['b'][0]:
            raise ValueError('Expected distinct source time bases.')
        page, report = root/'page.js', root/'pairs.csv'
        page.write_text(driver())
        run(exe, a, b, report, page, '0', '0', timeout=60)
        verify(report, clocks)
