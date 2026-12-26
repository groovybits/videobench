# SPDX-License-Identifier: LGPL-2.1-or-later
"""Local Mac check with generated, progressive, color-tagged camera fixtures."""
from fractions import Fraction
import json
from pathlib import Path
import runpy
import subprocess
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest


replay = runpy.run_path(str(Path(__file__).with_name('scaled_replay.py')))
api = replay['API']


class CameraClock(unittest.TestCase):
    def test_bunched_presentations(self):
        check = api['supported_clock']
        ticks = [Fraction(i, 30) for i in range(65)]
        ticks[31] = ticks[30] + Fraction(1, 600)
        self.assertTrue(check(30, ticks, 0))
        self.assertFalse(check(61, ticks, 0))
        self.assertFalse(check(30, ticks[:2] + ticks, 0))
        self.assertFalse(check(30, [0, 0], 0))
        self.assertFalse(check(30, [Fraction(i, 90) for i in range(50)], 0))
        self.assertTrue(check(60, [Fraction((i*1000)//60, 1000) for i in range(80)], Fraction(1, 1000)))

    def test_capture(self):
        tools = replay['programs']()
        with TemporaryDirectory() as temp:
            output = Path(temp)
            cam = output/'take.mp4'
            enc = output/'record.mp4'

            def run(*args):
                subprocess.run([tools['ffmpeg'], '-nostdin', '-v', 'error', *args], check=True, timeout=60)
            # A pair just one tick apart, followed by a return to the original clock.
            run('-f', 'lavfi', '-i', 'testsrc2=s=640x480:r=30:d=2',
                '-vf', r'settb=1/600,setpts=if(eq(N\,31)\,601\,N*20)',
                '-enc_time_base', '1:600', '-fps_mode', 'passthrough',
                '-c:v', 'libx264', '-x264-params', 'colorprim=bt709:transfer=iec61966-2-1:colormatrix=bt709:range=tv', '-bf', '0', '-pix_fmt', 'yuv420p',
                '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1',
                '-colorspace', 'bt709', '-color_range', 'tv', str(cam))
            run('-i', str(cam), '-vf', 'colorspace=ispace=bt709:iprimaries=bt709:itrc=srgb:irange=tv:all=bt709:range=tv:format=yuv420p:fast=0',
                '-enc_time_base', '1:600', '-fps_mode', 'passthrough',
                '-c:v', 'libsvtav1', '-preset', '10', '-crf', '22',
                '-colorspace', 'bt709', '-color_trc', 'bt709',
                '-color_primaries', 'bt709', '-color_range', 'tv', str(enc))
            media = api['Media'](tools)
            stream, frames = api['scan'].probe(cam, media, display_matrix=True)
            # A full-range container and limited-range coded pictures must
            # remain a conflict even if the user permits missing tags.
            with patch.object(api['scan'], 'probe', return_value=(dict(stream, color_range='pc'), frames)):
                for assume in [True, False]:
                    with self.assertRaisesRegex(api['Failure'], 'range-conflict-A'):
                        api['inspect'](media, cam, api['DEFAULT'], assume, 'A')
            data = json.loads(api['score']([cam, enc], {}, tools, output))
            plan = data['working']['decks']
            self.assertIn('colorspace=', plan[0]['filter'])
            self.assertNotIn('colorspace=', plan[1]['filter'])
            self.assertEqual(plan[1]['codec'], 'av1')
            self.assertEqual(data['working']['assumed709'], [False, False])
            a = data['alignment']
            self.assertEqual((a['reference_count'], a['candidate_count']), (60, 60))
            self.assertEqual(a['times_us'][0][30:32], [1000000, 1001667])
            self.assertEqual(len(a['pairs']), 60)
            self.assertTrue(all(i == j for i, j, distance in a['pairs']))
            print('Generated capture to AV1:', len(a['pairs']), 'pairs')


if __name__ == '__main__':
    unittest.main()
