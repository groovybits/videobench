#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise the Mac field reader through the hidden WebKit player and its pair CSV."""
import argparse
import csv
import json
import subprocess
from fractions import Fraction
from pathlib import Path
import runpy
import tempfile

MAC = Path(__file__).resolve().parents[2]
BACKGROUND = MAC / 'tests/background'
SMOKE = runpy.run_path(str(BACKGROUND / 'run.py'))
run = SMOKE['run']


def clock(path):
    data = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=time_base:frame=pts', '-of', 'json', path], timeout=20))
    return Fraction(data['streams'][0]['time_base']), [frame['pts'] for frame in data['frames']]


def verify(report, rate, order, side, clocks):
    other = 'b' if side == 'a' else 'a'
    with report.open() as source:
        rows = list(csv.DictReader(source))
    if len(rows) != 40:
        raise ValueError(f'Expected 40 pairs, got {len(rows)}')
    for k, row in enumerate(rows):
        parity = ('top', 'bottom')[(order == 'bff') ^ (k % 2)]
        for key in (side, other):
            field = key == side
            index = k//2 if field else k
            # Fractional field times can lie between 90 kHz ticks. On the
            # progressive MP4 compare to its actual stored PTS, including
            # alternating 1502/1501 increments. On the original compare to
            # the source frame PTS and the exact derived field phase.
            base, ticks = clocks[key]
            when = ticks[index] * base
            if field:
                if when != index * 2 / rate:
                    raise ValueError('Unexpected interlaced fixture time')
                when += (k % 2) / rate
            if (int(row[key+'_sample']) != k+1 or int(row[key+'_source_index']) != index or
                    row[key+'_scan'] != (order+'-field' if field else 'off') or
                    row[key+'_field'] != (parity if field else '') or
                    int(row[key+'_source_pts']) != ticks[index] or Fraction(row[key+'_time_base']) != base or
                    abs(int(row[key+'_time_us']) - 1_000_000*when) > Fraction(1, 2)):
                raise ValueError(f'Unexpected source clock or field on deck {key}, picture {k+1}')
    print(f'PASS {rate} {order} on {side.upper()} · 40 pairs with source PTS and field identity', flush=True)


def exercise(folder, exe, rate, order):
    src, copy = folder/(order+'.mp4'), folder/(order+'-copy.mp4')
    weave = 'top' if order == 'tff' else 'bottom'
    run('ffmpeg', '-nostdin', '-n', '-v', 'error', '-f', 'lavfi', '-i', f'testsrc2=size=320x192:rate={rate}',
        '-vf', f'tinterlace=mode=interleave_{weave}', '-frames:v', '20', '-flags', '+ilme+ildct',
        '-x264-params', order+'=1', '-c:v', 'libx264', '-threads', '1', '-video_track_timescale', '90000', src)
    run('ffmpeg', '-nostdin', '-n', '-v', 'error', '-i', src, '-vf', f'bwdif=send_field:{order}:interlaced',
        '-c:v', 'libx264', '-crf', '16', '-threads', '1', '-video_track_timescale', '90000', copy)
    # Only the test driver changes. Exercise the real player and the actual CSV writer.
    original = (BACKGROUND/'page.js').read_text()
    trigger = "el('compare').click();"
    if original.count(trigger) != 1:
        raise ValueError('Check the background test driver before inserting the field selection')
    measured = {p: clock(p) for p in (src, copy)}
    if len(measured[src][1]) != 20 or len(measured[copy][1]) != 40:
        raise ValueError('Unexpected fixture length')
    for side, a, b in [('a', src, copy), ('b', copy, src)]:
        page, report = folder/(order+side+'.js'), folder/(order+side+'.csv')
        page.write_text(original.replace(trigger, f"""el('tab-cadence').click();
const control=el('scan-{side}');
if (control.disabled || el('scan-controls').hidden) throw Error('Field control unavailable');
control.value='{order}-field';
control.dispatchEvent(new Event('change'));
{trigger}"""))
        run(exe, a, b, report, page, '0', '0', timeout=60)
        verify(report, rate, order, side, dict(a=measured[a], b=measured[b]))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app', type=Path, default=MAC/'build/VideoBench.app')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='field-compare-') as directory:
        root = Path(directory).resolve()
        executable = SMOKE['build'](args.app, root)
        exercise(root, executable, Fraction(50), 'tff')
        exercise(root, executable, Fraction(60000, 1001), 'bff')
