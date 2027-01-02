#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check the handoff from mpeg2-profiles.py exercise --matrix acceptance.

Run: python3 -B tests/ui/test-mpeg2-profiles.py .scratch/mpeg2-playback-21/reference.json
"""
from fractions import Fraction
import hashlib
import json
from pathlib import Path
import sys
import unittest


class AcceptanceManifestTest(unittest.TestCase):
    def test_inventory(self):
        self.assertEqual(self.manifest['schema'], 'videobench.mpeg2-playback.v1')
        self.assertEqual(len(self.cases), 24)
        self.assertEqual(len({case['sha256'] for case in self.cases.values()}), 24)
        self.assertEqual({case['expected'] for case in self.cases.values()}, {'play', 'reject'})
        self.assertEqual([name for name, c in self.cases.items() if c['expected'] == 'reject'], ['reject-mpeg1-ts'])
        rejected = self.cases['reject-mpeg1-ts']
        self.assertEqual(rejected['rejection'], 'unsupported playback fixture format: mpegts/mpeg1video')
        self.assertEqual(rejected['video_codec'], 'mpeg1video')
        sizes = []
        for name, case in self.cases.items():
            with self.subTest(case=name):
                self.assertEqual(case['file'], name + '.ts')
                path = self.reference.parent / case['file']
                digest = hashlib.sha256()
                with path.open('rb') as stream:
                    for block in iter(lambda: stream.read(1024 * 1024), b''):
                        digest.update(block)
                self.assertEqual(digest.hexdigest(), case['sha256'])
                self.assertEqual(path.stat().st_size, case['bytes'])
                sizes.append(case['bytes'])
        self.assertEqual(sum(sizes), self.manifest['media_bytes'])
        self.assertLess(sum(sizes), 2_000_000_000)
        build = self.manifest['build']
        self.assertEqual(build['jobs'], 24)
        self.assertGreaterEqual(build['peak_concurrency'], 1)
        self.assertLessEqual(build['peak_concurrency'], build['worker_limit'])
        self.assertLessEqual(build['worker_limit'], 24)
        self.assertGreater(build['wall_seconds'], 0)

    def test_picture_coverage(self):
        playable = [c for c in self.cases.values() if c['expected'] == 'play']
        sd = {(c['height'], c['field_order'], c['display_aspect_ratio']) for c in playable}
        self.assertTrue({(h, order, dar) for h in (480, 576) for order in ('tff', 'bff')
                         for dar in ('4:3', '16:9')}.issubset(sd))
        hd = {(c['rate'], c['field_order']) for c in playable if c['height'] == 1080}
        self.assertTrue({(rate, order) for rate in ('25', '30000/1001') for order in ('tff', 'bff')}.issubset(hd))
        self.assertEqual({c['has_b_frames'] for c in playable if c['field_order'] == 'progressive'}, {True, False})
        for name, case in self.cases.items():
            if case['expected'] != 'play':
                continue
            with self.subTest(case=name):
                sar = Fraction(case['sample_aspect_ratio'].replace(':', '/'))
                dar = Fraction(case['display_aspect_ratio'].replace(':', '/'))
                self.assertEqual(dar, Fraction(case['width'], case['height']) * sar)
                fields_per_frame = 1 if case['field_order'] == 'progressive' else 2
                positions = case['decoded_motion_centers']
                self.assertEqual(len(positions), fields_per_frame * len(case['video_pts']))
                for index, center in enumerate(positions):
                    self.assertLessEqual(abs(center - (12.5 + 3 * index)), 1)

    def test_programs_audio_and_controls(self):
        playable = [c for c in self.cases.values() if c['expected'] == 'play']
        self.assertEqual({c['audio_codec'] for c in playable}, {'aac', 'mp2', 'ac3', None})
        self.assertEqual({c['audio_channels'] for c in playable}, {0, 1, 2, 6})
        self.assertEqual(sum(c['selected_program'] == 202 for c in playable), 3)
        for name, case in self.cases.items():
            if case['expected'] != 'play':
                continue
            with self.subTest(case=name):
                by_id = {p['program_id']: p for p in case['programs']}
                selected = case['selected_program']
                chosen = by_id[selected]
                video, *audio = chosen['streams']
                self.assertEqual(int(video['pid'], 16), chosen['pcr_pid'])
                self.assertEqual(video['pid'], case['selected_video_pid'])
                if selected == 202:
                    self.assertEqual(list(by_id), [101, 202])
                    self.assertEqual([s['pid'] for s in by_id[101]['streams']], ['0x100', '0x101'])
                    self.assertEqual([s['pid'] for s in chosen['streams']], ['0x200', '0x201'])
                if audio:
                    self.assertEqual(audio[0]['pid'], case['selected_audio_pid'])
                    offset = (case['audio_pts'][0] - case['video_pts'][0]) * 1000
                    self.assertAlmostEqual(offset, case['decoded_audio_offset_ms'], delta=.001)
                    container_offset = (audio[0]['start_pts'] * Fraction(audio[0]['time_base'])
                                        - video['start_pts'] * Fraction(video['time_base'])) * 1000
                    self.assertAlmostEqual(container_offset, case['container_audio_offset_ms'], delta=.002)
                    self.assertAlmostEqual(offset, case['expected_audio_offset_ms'], delta=40)
                    self.assertEqual(len(case['decoded_tones_hz']), case['audio_channels'])
                    self.assertEqual(len(case['audio_tones_hz']), case['audio_channels'])
                    for actual, expected in zip(case['decoded_tones_hz'], case['audio_tones_hz']):
                        self.assertAlmostEqual(actual, expected, delta=5)
                else:
                    for key in ('selected_audio_pid', 'audio_selector', 'decoded_audio_offset_ms',
                                'expected_audio_offset_ms', 'container_audio_offset_ms'):
                        self.assertIsNone(case[key])
                    self.assertEqual(case['audio_pts'], [])
        reasons = self.manifest['negative_controls']
        self.assertEqual(set(reasons), {'program_101_picture', 'program_101_audio', 'swapped_stereo',
                                        'swapped_field_order', 'wrong_sample_aspect_ratio'})
        self.assertIn('decoded motion differs', reasons['program_101_picture'])
        self.assertIn('wrong audio tone', reasons['program_101_audio'])
        self.assertIn('wrong audio tone', reasons['swapped_stereo'])
        self.assertIn('decoded motion differs', reasons['swapped_field_order'])
        self.assertIn('aspect ratio differs', reasons['wrong_sample_aspect_ratio'])


if __name__ == '__main__':
    AcceptanceManifestTest.reference = Path(sys.argv.pop(1))
    AcceptanceManifestTest.manifest = json.loads(AcceptanceManifestTest.reference.read_text())
    AcceptanceManifestTest.cases = AcceptanceManifestTest.manifest['cases']
    unittest.main()
