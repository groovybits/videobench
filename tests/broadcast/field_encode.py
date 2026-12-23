#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Separate delivery compression from field timing using two short generated TS clips."""
from fractions import Fraction
import json
import os
from pathlib import Path
import subprocess
import tempfile

LAB = Path(__file__).resolve().parents[2] / 'tools/framealign-lab'


def run(*args):
    subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True, timeout=60)


def ff(*args):
    run('ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-threads', '1', '-filter_threads', '1', *args)


def check(folder, rate):
    a, lossless, compressed = folder/'source.ts', folder/'control.nut', folder/'encode.mp4'
    ff('-f', 'lavfi', '-i', f'testsrc2=s=480x270:r={rate}', '-vf', 'pad=480:272,tinterlace=mode=interleave_top',
       '-frames:v', '30', '-c:v', 'libx264', '-flags', '+ildct+ilme', '-x264-params', 'tff=1',
       '-crf', '17', '-threads:v', '1', a)
    for target, codec in ((lossless, ['ffv1']), (compressed, ['libx264', '-crf', '24'])):
        ff('-i', a, '-map', '0:v:0', '-vf', 'bwdif=send_field:tff:interlaced',
           '-fps_mode', 'passthrough', '-c:v', *codec, '-threads:v', '1', target)
        for reverse in (False, True):
            files, modes = [a, target], ['tff-field', 'off']
            if reverse:
                files.reverse()
                modes.reverse()
            dest = folder / (codec[0] + str(int(reverse)))
            run(LAB, '--compare', '--scan-a', modes[0], '--scan-b', modes[1], '--out', dest,
                '--framealign', os.getenv('FRAMEALIGN_BIN', 'framealign'), *files)
            result = json.loads((dest/'results.json').read_text())
            # Test the clocks independently of the number of accepted pairs.
            for side, mode in zip('ab', modes):
                deck = result['scan'][side]
                times = [Fraction(i['presentation_seconds']) for i in deck['pictures']]
                if len(times) != 60 or any(t != times[0] + i/rate for i, t in enumerate(times)):
                    raise ValueError('Missing picture or incorrect output time')
                if bool(deck['filter']) != (mode != 'off'):
                    raise ValueError('Prepared the wrong deck')
            pairs = result['alignment']['pairs']
            wrong = sum(i != j for i, j, _ in pairs)
            print(rate, codec[0], 'B→A' if reverse else 'A→B', f'{len(pairs)}/60 accepted, {wrong} wrong')
            if wrong or not pairs or (target == lossless and len(pairs) != 60):
                raise ValueError('Check ordered pairs against the progressive control')


if __name__ == '__main__':
    for speed in (Fraction(50), Fraction(60000, 1001)):
        with tempfile.TemporaryDirectory() as folder:
            check(Path(folder), speed)
