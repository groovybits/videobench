#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Use FRAMEALIGN_BIN to select a local FrameAlign build with --rate-map."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

TOOL = Path(__file__).resolve().parents[2]/'tools/framealign-lab'
LAB = runpy.run_path(str(TOOL))


class RateReview(unittest.TestCase):
    def test_coverage_is_per_picture_and_gaps_survive(self):
        base = dict(left_count=3, right_count=4, left_timing={}, right_timing={})
        output = dict(base, format='framealign/1', settings={'rate_map': True},
                      status='partial', file_recovery='local', matched_count=3,
                      pairs=[[0, 0, 1], [0, 1, 1], [2, 3, 2]],
                      left_gaps=[[1, 'flat']], right_gaps=[[2, 'ambiguous']])
        review = LAB['rate_review'](output, 0, base)
        self.assertEqual(review['left']['covered'], 2)
        self.assertEqual(review['right']['covered'], 3)
        self.assertEqual(review['left']['reused'], [[0, 2]])
        self.assertEqual(review['right']['gaps'], output['right_gaps'])
        self.assertEqual(review['scoring'], 'excluded')
        # Default coverage, including the main quality path, stays one-to-one.
        with self.assertRaises(LAB['Problem']):
            LAB['check_pairs'](output, 0)
        for change in (dict(status='complete'), dict(left_gaps=[]), dict(right_count=5),
                       dict(right_timing={'pts_us': [0, 1, 2, 3]}), dict(settings={}),
                       dict(pairs=[[0, 0, 1], [0, 0, 1], [2, 3, 2]]),
                       dict(pairs=[[0, 1, 1], [0, 0, 1], [2, 3, 2]])):
            with self.subTest(change=change), self.assertRaises(LAB['Problem']):
                LAB['rate_review']({**output, **change}, 0, base)
        none = dict(output, status='unresolved', matched_count=0, pairs=[],
                    left_gaps=[[i, 'flat'] for i in range(3)],
                    right_gaps=[[i, 'flat'] for i in range(4)])
        self.assertEqual(LAB['rate_review'](none, 2, base)['right']['covered'], 0)

    def test_both_directions_preserve_scores_and_exact_picture_ids(self):
        binary = os.environ.get('FRAMEALIGN_BIN', 'framealign')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            a, b = root/'a.nut', root/'b.nut'
            def movie(path, *args):
                subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-n', *args, '-pix_fmt',
                                'yuv420p', '-c:v', 'ffv1', '-threads', '1', path],
                               check=True, timeout=20)
            movie(a, '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=2')
            movie(b, '-i', a, '-vf', 'fps=30')

            def pictures(path):
                raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-nostdin', '-i', path,
                                               '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'],
                                              timeout=20)
                step = 320 * 180 * 3 // 2
                return [raw[i:i+step] for i in range(0, len(raw), step)]

            # Find the ground truth from decoded lossless pictures, independent of clocks.
            master, variant = pictures(a), pictures(b)
            self.assertEqual((len(set(master)), len(variant)), (48, 60))
            ids = [[master.index(frame), i] for i, frame in enumerate(variant)]
            for order, slow in [((a, b), 'left'), ((b, a), 'right')]:
                def compare(name, *flags):
                    folder = root/(slow+name)
                    subprocess.run([sys.executable, '-IB', TOOL, '--framealign', binary, '--compare',
                                    '--picture', 'reference', '--range-a', 'limited', '--range-b',
                                    'limited', '--timing', 'exact', '--out', folder, *flags, *order],
                                   stdout=subprocess.PIPE, check=True, timeout=45)
                    return json.loads((folder/'results.json').read_text())

                plain = compare('plain')
                self.assertNotIn('rate_review', plain)
                mapped = compare('mapped', '--rate-map')
                for key in ('alignment', 'coverage', 'timeline_review', 'picture_metrics', 'scoring'):
                    self.assertEqual(mapped[key], plain[key])
                review = mapped['rate_review']
                self.assertEqual(review['links'], 60)
                self.assertEqual(review[slow]['covered'], 48)
                self.assertEqual(review[slow]['extra_uses'], 12)
                expected = ids if slow == 'left' else [row[::-1] for row in ids]
                self.assertEqual([row[:2] for row in review['pairs']], expected)


if __name__ == '__main__':
    unittest.main()
