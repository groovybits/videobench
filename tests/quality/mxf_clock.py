# SPDX-License-Identifier: LGPL-2.1-or-later
"""Mac input inspection only. Run with python3 -IB tests/quality/mxf_clock.py."""
from fractions import Fraction
from pathlib import Path
import runpy
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest


api = runpy.run_path(str(Path(__file__).resolve().parents[2] / 'tools/scaled_vmaf.py'))


class ProResClock(unittest.TestCase):
    def setUp(self):
        self.path = Path('source.MXF')
        self.header = dict(codec_name='prores', avg_frame_rate='0/0', time_base='1/60000', duration_ts=6006)
        self.stream = dict(time_base='1/60000', avg_frame_rate='0/0')
        self.frames = [dict(pts=17+i*2002, duration=2002) for i in range(3)]

    def test_fractional_rate_with_nonzero_origin(self):
        rate = api['input_rate'](self.path, self.header, self.stream, self.frames, 'A')
        self.assertEqual(rate, Fraction(30000, 1001))
        self.assertEqual([f['pts'] for f in self.frames], [17, 2019, 4021])

    def test_no_fallback_for_other_inputs(self):
        for path, codec in [(Path('source.mov'), 'prores'), (self.path, 'mpeg2video')]:
            with self.subTest(path=path, codec=codec), self.assertRaisesRegex(api['Failure'], '^profile-B$'):
                api['input_rate'](path, dict(self.header, codec_name=codec), self.stream, self.frames, 'B')
        self.assertEqual(api['input_rate'](self.path, dict(self.header, avg_frame_rate='25/1'),
                                           self.stream, self.frames, 'B'), 25)

    def test_incomplete_or_inconsistent_clock(self):
        for key, args in {
            'wrong total': (dict(self.header, duration_ts=6005), self.stream, self.frames),
            'no duration': (dict(self.header, duration_ts=None), self.stream, self.frames),
            'different time base': (self.header, dict(self.stream, time_base='1/30'), self.frames),
            'different rate': (self.header, dict(self.stream, avg_frame_rate='25/1'), self.frames),
            'one picture': (dict(self.header, duration_ts=2002), self.stream, self.frames[:1]),
            'missing final duration': (self.header, self.stream, self.frames[:2]+[dict(pts=4021)]),
            'different final duration': (self.header, self.stream, self.frames[:2]+[dict(pts=4021, duration=2001)]),
            'zero duration': (dict(self.header, duration_ts=0), self.stream, [dict(pts=1, duration=0)]*3),
            'gap': (self.header, self.stream, self.frames[:2]+[dict(pts=4022, duration=2002)]),
        }.items():
            with self.subTest(key=key), self.assertRaisesRegex(api['Failure'], '^cadence-B$'):
                api['input_rate'](self.path, *args, 'B')

    def test_rate_ceiling_remains_in_force(self):
        clock = '1/180180'
        rate = api['input_rate'](self.path, dict(self.header, time_base=clock),
                                 dict(self.stream, time_base=clock), self.frames, 'A')
        self.assertEqual(rate, 90)
        self.assertFalse(api['supported_clock'](rate, [Fraction(i, 90) for i in range(3)], Fraction(clock)))

    @unittest.skipUnless(shutil.which('ffmpeg') and shutil.which('ffprobe'), 'requires local FFmpeg tools')
    def test_generated_prores_mxf(self):
        tools = {name: Path(shutil.which(name)).resolve() for name in ('ffmpeg', 'ffprobe')}
        with TemporaryDirectory() as folder:
            clip = Path(folder) / 'source.mxf'
            subprocess.run([tools['ffmpeg'], '-nostdin', '-v', 'error', '-n', '-f', 'lavfi',
                            '-i', 'testsrc2=size=720x576:rate=25,'
                            'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
                            '-frames:v', '6',
                            '-c:v', 'prores_ks', '-threads', '2', '-profile:v', '3', '-pix_fmt', 'yuv422p10le',
                            '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
                            '-color_range', 'tv', clip], check=True, timeout=30)
            result = api['inspect'](api['Media'](tools), clip, api['DEFAULT'], False, 'A')
            self.assertEqual(result['rate'], 25)
            self.assertEqual(result['times_us'], [i*40000 for i in range(6)])
            self.assertFalse(result['assumed'])


if __name__ == '__main__':
    unittest.main()
