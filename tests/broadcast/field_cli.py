#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated controls for framealign-lab --compare. Requires FFmpeg, FFprobe, libx264 and FrameAlign."""
from fractions import Fraction
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

LAB = Path(__file__).resolve().parents[2]/'tools/framealign-lab'
TOOLS = runpy.run_path(str(LAB))
SCAN = TOOLS['load_tool']('scan', 'scan_prepare.py')
AVC = TOOLS['avc']


def ff(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror',
                                    '-filter_threads', '1', '-threads', '1', '-copyts', *map(str, args)],
                                   stdin=subprocess.DEVNULL, timeout=20)


def make(target, src, vf):
    ff(*src, '-vf', vf, '-frames:v', 20, '-fps_mode', 'passthrough', '-enc_time_base:v', 'filter',
       '-c:v', 'ffv1', '-threads:v', 1, '-avoid_negative_ts', 'disabled', target)


def luma(path):
    raw = ff('-i', path, '-vf', 'extractplanes=y', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-')
    return [raw[i:i+96*64] for i in range(0, len(raw), 96*64)]


def lines(raw, parity):
    return b''.join(raw[i*96:(i+1)*96] for i in range(parity, 64, 2))


def teeth(raw):
    # Specific to the generated moving vertical edge. Count luma samples
    # differing strongly from both neighbours in the column.
    return sum(abs(raw[i]-raw[i-96]) > 40 and abs(raw[i]-raw[i+96]) > 40
               for i in range(96, len(raw)-96))


class Fields(unittest.TestCase):
    def test_retained_rows(self):
        for rate in (Fraction(25), Fraction(30000, 1001)):
            with tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                master = root/'moving.nut'
                # A nonzero start exposes accidental rebasing. The moving edge
                # gives an exact row oracle for both orders and deliberately bad tags.
                make(master, ['-f', 'lavfi', '-i', f'color=black:s=96x64:r={2*rate}'],
                     "geq=lum='if(gt(X,8+3*N),16,235)':cb=128:cr=128,setpts=PTS+14")
                original = luma(master)
                for mode in SCAN.MODES:
                    progressive = SCAN.plan(*SCAN.probe(master, AVC), mode)
                    self.assertEqual(SCAN.prepare(master, root/'unused.nut', progressive, AVC, 0), master)
                    self.assertIsNone(progressive['filter'])
                for order, parity, weave in [('tff', 0, 'top'), ('bff', 1, 'bottom')]:
                    for wrong in (False, True):
                        name = order + str(wrong)
                        inter = root/(name+'.nut')
                        tag = ',setfield=' + ('tff' if parity else 'bff') if wrong else ''
                        make(inter, ['-i', master], 'tinterlace=mode=interleave_'+weave+tag)
                        src, frames = SCAN.probe(inter, AVC)
                        self.assertEqual(len(frames), 10)
                        self.assertTrue(all(teeth(p) > 0 for p in luma(inter)))
                        self.assertIsNone(SCAN.plan(src, frames, 'off')['filter'])
                        for mode, step in [('frame', 2), ('field', 1)]:
                            plan = SCAN.plan(src, frames, order+'-'+mode)
                            self.assertEqual(plan['override'], wrong)
                            out = SCAN.prepare(inter, root/(name+mode+'.nut'), plan, AVC, 2**20)
                            actual, checked = SCAN.probe(out, AVC)
                            self.assertEqual(Fraction(actual['avg_frame_rate']), 2*rate/step)
                            planes = luma(out)
                            self.assertEqual(len(planes), 20//step)
                            for i, (p, f, y) in enumerate(zip(plan['pictures'], checked, planes, strict=True)):
                                k = i*step
                                row = parity ^ (k % 2)
                                self.assertEqual(p['source'], k//2)
                                self.assertEqual(p['source_pts'], frames[k//2]['pts'])
                                self.assertEqual(p['retained_field'], ('top', 'bottom')[row])
                                self.assertEqual(f['pts']*Fraction(actual['time_base']), (14+k)/(2*rate))
                                self.assertEqual(lines(y, row), lines(original[k], row))
                                self.assertEqual(teeth(y), 0)

    def test_unsafe_intervals(self):
        stream = dict(time_base='1/90000')
        f = dict(pts=3003, duration=3003, top_field_first=1, interlaced_frame=1,
                 repeat_pict=0, width=96, height=64, pix_fmt='yuv420p')
        for update in [dict(interlaced_frame=0), dict(repeat_pict=1), dict(pts=9009),
                       dict(pts=3003), dict(duration=0), dict(width=192),
                       dict(top_field_first=0), dict(top_field_first=None), dict(interlaced_frame=None)]:
            with self.subTest(**update), self.assertRaises(SCAN.ScanError):
                SCAN.plan(stream, [f, {**f, 'pts': 6006, **update}], 'tff-field')
        # A real gap can still be represented without inventing another clock.
        plan = SCAN.plan(stream, [f, dict(f, pts=9009)], 'tff-frame')
        self.assertEqual(plan['pictures'][1]['source_pts'], 9009)
        with self.assertRaises(SCAN.ScanError):
            SCAN.plan(stream, [f, dict(f, pts=6006)], 'tff-field', limit=3)

    def test_compare(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            a, b = root/'original.ts', root/'copy.mp4'
            ff('-f', 'lavfi', '-i', 'testsrc2=s=192x128:r=60000/1001',
               '-vf', 'tinterlace=mode=interleave_top', '-frames:v', 10, '-c:v', 'libx264',
               '-flags', '+ildct+ilme', '-x264-params', 'tff=1', '-threads:v', 1, a)
            ff('-i', a, '-map', '0:v:0', '-c', 'copy', '-start_at_zero', b)
            for i, (left, right) in enumerate([('tff-field', 'tff-field'), ('off', 'tff-frame')]):
                out = root/str(i)
                cmd = [LAB, '--compare', '--scan-a', left, '--scan-b', right, '--out', out,
                       '--framealign', os.getenv('FRAMEALIGN_BIN', 'framealign'), a, b]
                subprocess.run(cmd + ['--dry-run'], check=True, capture_output=True, timeout=20)
                self.assertFalse(out.exists())
                subprocess.run(cmd, check=True, capture_output=True, timeout=20)
                self.assertEqual(list(out.iterdir()), [out/'results.json'])
                data = (out/'results.json').read_text()
                self.assertNotIn(folder, data)
                result = json.loads(data)
                decks, report = result['scan'], result['alignment']
                self.assertEqual(result['scoring'], 'unsupported')
                self.assertGreater(decks['a']['pictures'][0]['source_pts'], 0)
                self.assertEqual(decks['b']['pictures'][0]['source_pts'], 0)
                if left == 'off':
                    self.assertIsNone(decks['a']['filter'])
                    self.assertEqual(report['left_count'], 10)
                    self.assertEqual(report['right_count'], 10)
                    self.assertEqual(decks['b']['pictures'][0]['retained_field'], 'top')
                else:
                    self.assertEqual(report['pairs'], [[k, k, 0] for k in range(20)])
                    for x, y, _ in report['pairs']:
                        for side, index in [('a', x), ('b', y)]:
                            row = decks[side]['pictures'][index]
                            self.assertEqual(row['retained_field'], ('top', 'bottom')[index % 2])
                            self.assertEqual(row['source'], index//2)


if __name__ == '__main__':
    unittest.main()
