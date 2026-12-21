"""Offline, synthetic MP4 checks. Run with python3 tests/quality/inspect_video.py."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


TOOL = Path(__file__).resolve().parents[2] / 'tools/inspect_video.py'


def sample(path, graph, codec, *options):
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', graph,
                    '-c:v', codec, '-threads', '1', '-fps_mode', 'passthrough',
                    *options, str(path)], check=True, timeout=30)


def inspect(a, b):
    return subprocess.run([sys.executable, '-B', str(TOOL), str(a), str(b)],
                          capture_output=True, text=True, timeout=60)


class InspectVideo(unittest.TestCase):
    def test_signals(self):
        with TemporaryDirectory() as directory:
            a, b = Path(directory) / 'secret file.mp4', Path(directory) / 'test.mov'
            sample(a, 'color=black:s=128x96:r=4:d=1[a];color=red:s=128x96:r=4:d=0.5[b];'
                      'testsrc2=s=128x96:r=4:d=0.5[c];[a][b][c]concat=n=3:v=1:a=0',
                   'mpeg4', '-output_ts_offset', '2')
            sample(b, 'testsrc2=s=128x96:r=10:d=1,format=yuv422p10le,'
                      "setpts='PTS+gte(N,5)'", 'v210')
            result = inspect(a, b)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn('secret', result.stdout + result.stderr)
            self.assertLessEqual(len(result.stdout), 4 * 1024**2)
            report = json.loads(result.stdout, parse_constant=self.fail)
            self.assertEqual(report['videobench_signals'], 1)
            ref, enc = report['decks']
            self.assertEqual((ref['format'], ref['bits']), ('yuv420p', 8))
            frames = ref['frames']
            self.assertEqual([f['time_ms'] for f in frames], list(range(0, 2000, 250)))
            self.assertEqual(frames[0]['pts_ms'], 2000)
            self.assertEqual([f['black'] for f in frames], [1]*4 + [0]*4)
            self.assertEqual([f['black_pct'] for f in frames[:6]], [100]*4 + [0]*2)
            self.assertEqual([f['frozen'] for f in frames], [1]*6 + [0]*2)
            self.assertIsNone(frames[0]['delta_ms'])
            self.assertIsNone(frames[0]['block'])
            self.assertLess(frames[0]['y_bits'], 8)
            self.assertGreater(frames[4]['v_diff'], 60)
            self.assertEqual(ref['max_jitter_ms'], 0)
            self.assertEqual((enc['format'], enc['bits']), ('yuv422p10le', 10))
            self.assertEqual(len(enc['frames']), 10)
            self.assertEqual(enc['frames'][5]['delta_ms'], 200)
            self.assertEqual(enc['frames'][5]['jitter_ms'], 100)
            self.assertEqual(enc['median_delta_ms'], 100)
            self.assertTrue(any(f['y'] > 255 and f['y_bits'] > 8 for f in enc['frames']))
            self.assertTrue(any(f['block'] is not None for f in enc['frames']))
            self.assertFalse(any(f['frozen'] for f in enc['frames']))

    def test_limit_and_rejection(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / 'limited.mp4'
            sample(source, 'color=black:s=64x64:r=50:d=41', 'mpeg4')
            result = inspect(source, source)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertLessEqual(len(result.stdout), 4 * 1024**2)
            for deck in json.loads(result.stdout)['decks']:
                self.assertTrue(deck['truncated'])
                self.assertEqual(len(deck['frames']), 2048)
            result = inspect('https://invalid.example/secret.mp4', source)
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn('secret', result.stderr)
            self.assertEqual(result.stdout, '')


if __name__ == '__main__':
    unittest.main()
