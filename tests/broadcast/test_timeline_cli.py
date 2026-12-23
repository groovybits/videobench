#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated timing comparisons. Requires FFmpeg with FFV1 and BWDIF, FFprobe and FrameAlign."""
from fractions import Fraction as F
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

LAB = Path(__file__).resolve().parents[2]/'tools/framealign-lab'


def make(path, shift, fields=False):
    rate = '60000/1001' if fields else '30000/1001'
    weave = 'tinterlace=mode=interleave_top,' if fields else ''
    subprocess.run(['ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-filter_threads', '1',
                    '-threads', '1', '-copyts', '-f', 'lavfi', '-i', f'testsrc2=s=192x128:r={rate}',
                    '-vf', f'{weave}setpts=PTS+{shift}', '-frames:v', '8', '-fps_mode', 'passthrough',
                    '-enc_time_base:v', 'filter', '-c:v', 'ffv1', '-threads:v', '1',
                    '-avoid_negative_ts', 'disabled', path], check=True, timeout=20)


class TimingCLI(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(suffix='.nosync')
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.a, self.b = self.root/'a.nut', self.root/'b.nut'

    def compare(self, name, *options, tool=LAB, inputs=None, error=None, compare=True):
        out = self.root/name
        cmd = [sys.executable, '-IB', tool, '--framealign', os.getenv('FRAMEALIGN_BIN', 'framealign'),
               '--out', out, *(['--compare'] if compare else []), *options, *(inputs or (self.a, self.b))]
        proc = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
        if error:
            self.assertEqual(proc.returncode, 2, proc.stderr)
            self.assertIn(error, proc.stderr)
            self.assertFalse(out.exists())
            return
        self.assertEqual(proc.returncode, 0, proc.stderr)
        if '--dry-run' in options:
            self.assertIn('Timing review only', proc.stdout)
            self.assertFalse(out.exists())
            return
        return json.loads((out/'results.json').read_text())

    def test_origins_preserve_metrics(self):
        make(self.a, 3)
        make(self.b, 5)
        # The ordinary command must work with no installed timing helper.
        for name in (LAB.name, 'encode-variants.py', 'scan_prepare.py', 'picture_plan.py', 'precision_evidence.py', 'motion_evidence.py'):
            shutil.copyfile(LAB.with_name(name), self.root/name)
        picture = ('--picture', 'reference', '--range-a', 'limited', '--range-b', 'limited')
        plain = self.compare('plain', *picture, tool=self.root/LAB.name)
        self.assertNotIn('timeline_review', plain)
        self.assertEqual(plain['picture_metrics']['pair_count'], 8)
        exact = self.compare('exact', *picture, '--timing', 'exact', '--b-offset', '1001/15000')
        near = self.compare('near', *picture, '--timing', 'nearest', '--tolerance', '1/60',
                            '--b-offset', '4003/60000')
        for report in (exact, near):
            for key in ('picture_metrics', 'coverage', 'scoring'):
                self.assertEqual(report[key], plain[key])
            for side in 'ab':
                for key in ('pictures', 'source_time_base', 'output_time_base'):
                    self.assertEqual(report['scan'][side][key], plain['scan'][side][key])
            self.assertEqual(report['alignment']['pairs'], plain['alignment']['pairs'])
            t = report['timeline_review']
            self.assertEqual(t['measurement'], dict(scoring='psnr',model=None,enhancement_gain=None,peak=255))
            self.assertEqual(t['a']['origin_seconds'], '1001/10000')
            self.assertEqual(t['b']['origin_seconds'], '1001/6000')
            self.assertEqual(t['a']['review_origin_seconds'], '1001/10000')
            # B starts 1/60000 s late in nearest mode. No extrapolation across its head.
            expected = ['0']*8 if report is exact else [None]+['1/60000']*7
            self.assertEqual([p['accepted_delta'] for p in t['positions']], [expected[-1]]*8)
            self.assertEqual([p['delta'] for p in t['positions']], expected)
            self.assertEqual([p['agrees'] for p in t['positions']], [x is not None for x in expected])
        self.assertEqual(exact['timeline_review']['shared_elapsed']['fraction'], '1')
        scaled = self.compare('scaled', *picture, '--match-profile', 'scaled-vmaf', '--timing', 'exact')
        self.assertEqual(scaled['align_argv'][1:6],
                         ['--sadd', '--file-recovery', '--regional-recovery', '--phash', 'mean64'])
        self.assertEqual(scaled['alignment']['pairs'], plain['alignment']['pairs'])
        self.assertEqual(scaled['picture_metrics'], plain['picture_metrics'])
        reverse = self.compare('reverse', '--timing', 'exact', '--b-offset=-1001/15000',
                               inputs=(self.b, self.a))['timeline_review']
        self.assertEqual(reverse['b']['review_origin_seconds'], '1001/6000')
        self.assertTrue(all(p['agrees'] for p in reverse['positions']))

    def test_two_field_moments(self):
        make(self.a, 3, fields=True)
        result = self.compare('field', '--scan-a', 'tff-field', '--scan-b', 'tff-field',
                              '--timing', 'exact', inputs=(self.a, self.a))
        timing = result['timeline_review']
        self.assertEqual(timing['reuse_count'], 0)
        self.assertEqual(timing['shared_elapsed']['fraction'], '1')
        for side in 'ab':
            pictures = result['scan'][side]['pictures']
            self.assertEqual(len(pictures), 16)
            self.assertEqual(timing[side]['stable_fps'], '60000/1001')
            for i, p in enumerate(pictures):
                self.assertEqual(p['source'], i//2)
                self.assertEqual(p['source_pts'], pictures[i-i%2]['source_pts'])
                self.assertEqual(p['retained_field'], ('top', 'bottom')[i%2])
                self.assertEqual(F(p['presentation_seconds']), F((6+i)*1001, 60000))

    def test_validation_and_dry_run(self):
        self.compare('bad', '--timing', 'exact', compare=False, error='with --compare')
        self.compare('bad', '--timing', 'nearest', error='positive tolerance')
        self.compare('bad', '--timing', 'exact', '--tolerance', '0', error='nearest only')
        self.compare('bad', '--b-offset', '1', error='with --timing')
        self.compare('bad', '--timing', 'exact', '--b-offset', '1/0', error='exact seconds')
        make(self.a, 1)
        self.compare('dry', '--dry-run', '--timing', 'nearest', '--tolerance', '0.02',
                     inputs=(self.a, self.a))


if __name__ == '__main__':
    unittest.main()
