#!/usr/bin/env python3
"""Independently check synthetic anamorphic MPEG-2 sources and their handoff.

Run: python3 -B tests/ui/test-mpeg2-anamorphic.py .scratch/anamorphic/reference.json
"""
import hashlib
import importlib.util
import json
from fractions import Fraction
from pathlib import Path
import sys
import unittest

spec = importlib.util.spec_from_file_location('fields', Path(__file__).with_name('mpeg2-verify-fields.py'))
fields = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fields)

EXPECTED = {
    '1440x1080i25-tff': (1440, 1080, '25', '4:3', '16:9', 'tff'),
    '1440x1080i25-bff': (1440, 1080, '25', '4:3', '16:9', 'bff'),
    '1440x1080i2997-tff': (1440, 1080, '30000/1001', '4:3', '16:9', 'tff'),
    '1440x1080i2997-bff': (1440, 1080, '30000/1001', '4:3', '16:9', 'bff'),
    '704x480i-4x3-bff': (704, 480, '30000/1001', '10:11', '4:3', 'bff'),
    '704x576i-16x9-tff': (704, 576, '25', '16:11', '16:9', 'tff'),
}


class AnamorphicSources(unittest.TestCase):
    def test_sources(self):
        manifest = json.loads(self.reference.read_text())
        self.assertEqual(manifest['schema'], 'videobench.mpeg2-playback.v1')
        self.assertEqual(set(manifest['cases']), set(EXPECTED))
        total = 0
        for name, expected in EXPECTED.items():
            with self.subTest(case=name):
                entry = manifest['cases'][name]
                keys = ('width', 'height', 'rate', 'sample_aspect_ratio', 'display_aspect_ratio', 'field_order')
                self.assertEqual(tuple(entry[key] for key in keys), expected)
                self.assertEqual(entry['expected'], 'play')
                width, height, rate, sar, dar, order = expected
                self.assertEqual(Fraction(width, height) * Fraction(sar.replace(':', '/')),
                                 Fraction(dar.replace(':', '/')))
                path = self.reference.parent / entry['file']
                self.assertEqual(entry['file'], name + '.ts')
                self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), entry['sha256'])
                self.assertEqual(path.stat().st_size, entry['bytes'])
                total += entry['bytes']
                times = fields.source_times(path, entry)
                self.assertEqual(len(times), 2 * len(entry['video_pts']))
                self.assertEqual(len(entry['decoded_motion_centers']), len(times))
                for before, after in zip(times, times[1:]):
                    self.assertAlmostEqual(float(after - before), float(1 / (2 * Fraction(rate))), delta=0.0001)
                parities = (0, 1) if order == 'tff' else (1, 0)
                size = width * fields.STRIP_HEIGHT
                for index, strip in enumerate(fields.reference_strips(path, entry['video_selector'], len(times) // 2, size)):
                    for field, parity in enumerate(parities):
                        rows = [y for y in fields.MARKER_ROWS if y % 2 == parity]
                        centers = fields.markers(strip, width, rows)
                        target = 12.5 + 3 * (2 * index + field)
                        self.assertAlmostEqual(entry['decoded_motion_centers'][2 * index + field], target, delta=1)
                        self.assertTrue(fields.agrees(centers, target),
                                        f'{name} frame {index} parity {parity}: {centers} vs {target}')
                    self.assertAlmostEqual(float(times[2 * index + 1] - times[2 * index]),
                                           float(1 / (2 * Fraction(rate))), places=9)
        self.assertEqual(total, manifest['media_bytes'])


if __name__ == '__main__':
    AnamorphicSources.reference = Path(sys.argv.pop(1))
    unittest.main()
