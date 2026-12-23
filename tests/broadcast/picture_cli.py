#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated --compare picture controls. Requires FFmpeg with 8/10-bit libx264, FFprobe and FrameAlign."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

LAB = Path(__file__).resolve().parents[2]/'tools/framealign-lab'
FRAMES = 8


def clip(path, *, sar='1/1', depth=8, levels='tv', transfer='bt709', ramp=False):
    fmt = {8: 'yuv420p', 10: 'yuv420p10le'}[depth]
    size = '256x64' if ramp else '192x128'
    filters = ['setsar='+sar]
    if ramp:
        # Every possible code appears equally often, including both nominal endpoints.
        y = 'mod(X+N,256)' if depth == 8 else '4*mod(X+N,256)+mod(Y,4)'
        mid = 1 << (depth-1)
        filters.append(f"geq=lum='{y}':cb={mid}:cr={mid}")
    if transfer:
        filters.append(f'setparams=range={levels}:colorspace=bt709:color_trc={transfer}:color_primaries=bt709')
    # Avoid implicit conversions that can clamp the excursions before encoding.
    subprocess.run(['ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror', '-filter_threads', '1',
                    '-f', 'lavfi', '-i', f'testsrc2=s={size}:r=24,format={fmt}', '-vf', ','.join(filters),
                    '-frames:v', str(FRAMES), '-c:v', 'libx264', '-qp', '0', '-threads:v', '1',
                    '-pix_fmt', '+', path], check=True, timeout=20)
    return path


class Pictures(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def compare(self, name, a, b, *options, reject=False):
        out = self.root/name
        before = set(self.root.iterdir())
        cmd = [LAB, '--compare', '--out', out, '--framealign', os.getenv('FRAMEALIGN_BIN', 'framealign'),
               *options, a, b]
        run = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
        self.assertEqual(run.returncode, 2 if reject else 0, run.stderr)
        if reject or '--dry-run' in options:
            self.assertEqual(set(self.root.iterdir()), before)
            self.assertNotIn('Comparison failed.', run.stderr)
            return
        self.assertEqual(set(self.root.iterdir()), before | {out})
        self.assertEqual(list(out.iterdir()), [out/'results.json'])
        raw = (out/'results.json').read_text()
        self.assertNotIn(str(self.root), raw)
        report = json.loads(raw)
        for side in ('left', 'right'):
            self.assertEqual(report['alignment'][side+'_count'], FRAMES)
        return tuple(report['scan'][side]['working'] for side in 'ab')

    def test_geometry(self):
        a = clip(self.root/'wide.mp4', sar='4/3')
        b = clip(self.root/'square-pixels.mp4')
        # Crop in coded pixels, then apply SAR. (192 - 24) * 4/3 = 224.
        options = ['--picture', 'reference', '--crop-a', '12,4,12,12', '--kernel', 'lanczos']
        self.compare('preview', a, b, *options, '--dry-run')
        left, right = self.compare('reference', a, b, *options)
        for deck in (left, right):
            self.assertEqual(deck['target'], [224, 112])
            self.assertEqual(deck['kernel'], 'lanczos')
        self.assertEqual(left['crop'], [12, 4, 12, 12])
        self.assertEqual(left['content'], [224, 112])
        self.assertEqual(left['pad'], [0, 0, 0, 0])
        self.assertEqual(right['content'], [168, 112])
        self.assertEqual(right['pad'], [28, 0, 28, 0])
        self.assertEqual(left['source_luma']['samples'], 192*128*FRAMES)

        left, right = self.compare('fixed', a, b, '--picture', '208x144', '--crop-b', '24,0,40,0',
                                   '--kernel', 'bilinear')
        for deck in (left, right):
            self.assertEqual(deck['target'], [208, 144])
            self.assertEqual(deck['kernel'], 'bilinear')
        self.assertEqual(left['content'], [208, 104])
        self.assertEqual(left['pad'], [0, 20, 0, 20])
        self.assertEqual(right['crop'], [24, 0, 40, 0])
        self.assertEqual(right['content'], [144, 144])
        self.assertEqual(right['pad'], [32, 0, 32, 0])

        # 168 * 9/8 = 189 rounds up to even. A centered 11-pixel offset would split chroma.
        odd = clip(self.root/'odd-display.mp4', sar='9/8')
        left, right = self.compare('rounding', odd, b, *options)
        self.assertEqual(left['target'], [190, 112])
        self.assertEqual(right['content'], [168, 112])
        self.assertIn(right['pad'], ([10, 0, 12, 0], [12, 0, 10, 0]))

    def test_source_levels(self):
        a = clip(self.root/'eight.mp4', ramp=True)
        b = clip(self.root/'ten.mp4', depth=10, levels='pc', ramp=True)
        samples = 256*64*FRAMES
        for name, ra, rb in [('tags', 'auto', 'auto'), ('override', 'full', 'limited')]:
            with self.subTest(name=name):
                left, right = self.compare(name, a, b, '--picture', 'reference', '--kernel', 'bicubic',
                                           '--range-a', ra, '--range-b', rb)
                for deck, bits, low, high, limited in [(left, 8, 16, 235, name == 'tags'),
                                                       (right, 10, 64, 940, name == 'override')]:
                    self.assertEqual(deck['range'], 'limited' if limited else 'full')
                    copies = samples // (1 << bits)
                    maximum = (1 << bits)-1
                    expected = dict(samples=samples, minimum=0, maximum=maximum,
                                    below=low*copies if limited else 0,
                                    above=(maximum-high)*copies if limited else 0)
                    self.assertEqual({k: deck['source_luma'][k] for k in expected}, expected)

    def test_missing_tags(self):
        a = clip(self.root/'untagged.mp4', transfer=None)
        b = clip(self.root/'reference.mp4')
        left, right = self.compare('explicit', a, b, '--picture', 'reference', '--range-a', 'limited')
        self.assertIsNone(left['tagged_range'])
        self.assertIn('range supplied', left['warnings'])
        for field in ['matrix', 'primaries', 'transfer']:
            self.assertIsNone(left[field])
            self.assertIn('unknown '+field, left['warnings'])
            self.assertEqual(right[field], 'bt709')

    def test_reject(self):
        a = clip(self.root/'video.mp4')
        b = clip(self.root/'copy.mp4')
        for bad in [('--picture', 'wide'), ('--picture', '192x30'), ('--picture', '193x128'),
                    ('--picture', '4096x2160'), ('--picture', '4098x128'), ('--crop-a', '0,0,0'),
                    ('--crop-b', '96,0,96,0'), ('--range-a', 'studio'), ('--kernel', 'fast')]:
            with self.subTest(bad=bad):
                prefix = [] if bad[0] == '--picture' else ['--picture', 'reference']
                self.compare('invalid', a, b, *prefix, *bad, '--dry-run', reject=True)
        for transfer in (None, 'smpte2084', 'arib-std-b67'):
            with self.subTest(transfer=transfer):
                bad = clip(self.root/f'{transfer}.mp4', transfer=transfer, depth=10)
                self.compare('unsafe', a, bad, '--picture', 'reference', reject=True)


if __name__ == '__main__':
    unittest.main()
