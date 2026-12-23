#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Exercise original Y counting with lossless generated ramps and native FFmpeg."""
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

measure = runpy.run_path(str(Path(__file__).resolve().parents[2]/'tools/luma_evidence.py'))['measure']
INPUTS = ['-f', 'nut', '-protocol_whitelist', 'file', '-threads', '1']
WIDTH, HEIGHT, COUNT = 512, 256, 3


def ramp(path, depth, levels, expression):
    fmt = 'yuv420p' if depth == 8 else 'yuv422p10le'
    # Opposite chroma extremes catch accidental U/V counting.
    source = (f'color=s={WIDTH}x{HEIGHT}:r=25,format={fmt},'
              f"geq=lum='{expression}':cb=0:cr={(1 << depth) - 1}")
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-n', '-f', 'lavfi', '-i', source,
                    '-vf', 'setparams=range=' + levels, '-color_range', levels,
                    '-frames:v', str(COUNT), '-c:v', 'ffv1',
                    '-threads:v', '1', '-pix_fmt', '+' + fmt, path], check=True, timeout=20)


class LumaEvidence(unittest.TestCase):
    def test_all_codes(self):
        with tempfile.TemporaryDirectory() as folder:
            for depth, black, white in [(8, 16, 235), (10, 64, 940)]:
                for nominal, levels in [('limited', 'tv'), ('full', 'pc')]:
                    with self.subTest(depth=depth, nominal=nominal):
                        path = Path(folder)/f'{depth}-{levels}.nut'
                        total = WIDTH * HEIGHT * COUNT
                        end = (1 << depth) - 1
                        repeat = total // (end + 1)
                        ramp(path, depth, levels, f'mod(X+{WIDTH}*Y+N,{end + 1})')
                        result = measure(path, INPUTS, WIDTH, HEIGHT, depth, nominal, COUNT, 20)
                        self.assertEqual(result, dict(samples=total, minimum=0, maximum=end,
                            below=black * repeat if nominal == 'limited' else 0,
                            above=(end - white) * repeat if nominal == 'limited' else 0))

    def test_endpoints_and_failures(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'private source.nut'
            ramp(path, 10, 'tv', 'if(eq(X,0),63,if(eq(X,W-1),941,if(mod(X,2),64,940)))')

            def check(depth=10, count=COUNT, timeout=20):
                return measure(path, INPUTS, WIDTH, HEIGHT, depth, 'limited', count, timeout)

            # Only the outermost columns are out of range. A crop would lose both.
            self.assertEqual(check(), dict(samples=WIDTH * HEIGHT * COUNT, minimum=63,
                             maximum=941, below=HEIGHT * COUNT, above=HEIGHT * COUNT))
            for kwargs in [dict(count=COUNT+1), dict(count=COUNT-1), dict(depth=8),
                           dict(timeout=1e-9)]:
                with self.subTest(**kwargs), self.assertRaises(ValueError) as caught:
                    check(**kwargs)
                self.assertNotIn(folder, str(caught.exception))
                self.assertNotIn(path.name, str(caught.exception))
                if 'timeout' in kwargs:
                    self.assertIn('timed out', str(caught.exception))


if __name__ == '__main__':
    unittest.main()
