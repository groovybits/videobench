#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Compare decoded FFV1 working Y planes against exact 8- and 10-bit H.264 ramps."""
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

LAB = runpy.run_path(str(Path(__file__).resolve().parents[2]/'tools/framealign-lab'))
SCAN = LAB['load_tool']('scan', 'scan_prepare.py')
PICTURE = LAB['load_tool']('picture', 'picture_plan.py')
AVC = LAB['avc']
WIDTH, HEIGHT, COUNT = 128, 64, 2


def ff(*args):
    return subprocess.check_output(['ffmpeg', '-nostdin', '-n', '-v', 'error', '-xerror',
                                    '-filter_threads', '1', '-threads', '1', *args], timeout=20)


def ramp(path, fmt, bits, levels):
    # Every code, including excursions, appears in every frame. Offset the second
    # frame by one code so substituting the first frame cannot pass.
    mid = 1 << (bits-1)
    filters = (f"geq=lum='mod(X+{WIDTH}*Y+N,{1 << bits})':cb={mid}:cr={mid},"
               f"setparams=range={levels}:colorspace=bt709:color_trc=bt709:color_primaries=bt709")
    ff('-f', 'lavfi', '-i', f'color=s={WIDTH}x{HEIGHT}:r=24,format={fmt}', '-vf', filters,
       '-frames:v', str(COUNT), '-c:v', 'libx264', '-qp', '0', '-threads:v', '1', '-pix_fmt', '+', path)


def samples(path, bits):
    raw = ff('-i', path, '-vf', 'extractplanes=y', '-fps_mode', 'passthrough',
             '-pix_fmt', '+', '-f', 'rawvideo', '-')
    return memoryview(raw).cast('B' if bits == 8 else 'H')


class PicturePixels(unittest.TestCase):
    def test_prepared_ramps(self):
        for bits in (8, 10):
            for chroma in (420, 422, 444):
                for levels in ('tv', 'pc'):
                    with self.subTest(bits=bits, chroma=chroma, levels=levels), tempfile.TemporaryDirectory() as tmp:
                        self.check_ramp(Path(tmp), bits, chroma, levels)

    def check_ramp(self, root, bits, chroma, levels):
        src, dst = root/'source.mp4', root/'prepared.nut'
        fmt = f'yuv{chroma}p' + ('10le' if bits == 10 else '')
        ramp(src, fmt, bits, levels)
        media = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                                    '-show_frames', '-of', 'json', src], timeout=20))
        self.assertEqual(media['streams'][0]['color_range'], levels)
        settings = dict(scan='off', range='auto', crop=[0, 0, 0, 0], target=[], kernel='bicubic')
        working = PICTURE.plan(media, settings)
        recipe = SCAN.plan(media['streams'][0], media['frames'], 'off')
        recipe.update(working=working, filter=working['filter'])
        self.assertEqual(SCAN.prepare(src, dst, recipe, AVC, 2**20), dst)
        _, frames = SCAN.probe(dst, AVC)
        self.assertEqual([(f['width'], f['height'], f['pix_fmt']) for f in frames],
                         [(WIDTH, HEIGHT, fmt)]*COUNT)

        # No resize. Limited samples must survive exactly, even outside black
        # and white. Full samples map once to the nearest nominal code.
        codes = range(1 << bits)
        black, span = (16, 219) if bits == 8 else (64, 876)
        expected = [x if levels == 'tv' else black + round(x*span / codes[-1]) for x in codes]
        source, prepared = samples(src, bits), samples(dst, bits)
        self.assertEqual(len(source), WIDTH*HEIGHT*COUNT)
        self.assertEqual(len(prepared), len(source))
        for i, (x, y) in enumerate(zip(source, prepared)):
            code = (i + i//(WIDTH*HEIGHT)) % len(codes)
            if x != code or y != expected[code]:
                self.fail(f'Sample {i}: expected Y {code} → {expected[code]}, decoded {x} → {y}')


if __name__ == '__main__':
    unittest.main()
