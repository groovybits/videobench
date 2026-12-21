"""Offline, synthetic MP4 checks. Run with python3 tests/quality/inspect_video.py."""
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import random
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


TOOL = Path(__file__).resolve().parents[2] / 'tools/inspect_video.py'
spec = spec_from_file_location('inspector', TOOL)
inspector = module_from_spec(spec)
spec.loader.exec_module(inspector)


def sample(path, graph, codec, *options):
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-f', 'lavfi', '-i', graph,
                    '-c:v', codec, '-threads', '1', '-fps_mode', 'passthrough',
                    *options, str(path)], check=True, timeout=30)


def inspect(a, b):
    return subprocess.run([sys.executable, '-B', str(TOOL), str(a), str(b)],
                          capture_output=True, text=True, timeout=60)


class InspectVideo(unittest.TestCase):
    def test_activity(self):
        ramp = bytes(220 - 6*(i % 32) for i in range(1024))
        self.assertEqual(inspector.mean64(ramp), 0xaa00000000000000)
        self.assertIsNone(inspector.mean64(bytes([16])*1024))
        # Only the bottom-right of nine tiles changes. A flat gap invalidates
        # its own reading and the next one. A sustained rate change is allowed.
        record = bytes(220 - 6*(i % 32) for i in range(inspector.RECORD))
        edited = bytearray(record)
        for y in range(96, 128):
            edited[y*96+64:y*96+96] = ramp[31::-1]
        frames = [dict(delta_ms=t) for t in [None,40,40,40,40,80,80,0,40,100,40]]
        inspector.activity(frames, record + edited + bytes(len(record)) + record*8)
        self.assertEqual(frames[1]['activity_bits'], 0)
        self.assertEqual(frames[1]['activity_tiles'], 9)
        self.assertGreater(frames[1]['activity_peak_bits'], 0)
        self.assertEqual(frames[1]['activity_peak_pct'], frames[1]['activity_peak_bits'] * 100/64)
        self.assertEqual([f['activity_gap'] for f in frames],
                         ['first'] + [None]*6 + ['clock', None, 'interval', None])
        for i in (0, 2, 3, 7, 9):
            self.assertIsNone(frames[i]['activity_pct'])
            self.assertIsNone(frames[i]['activity_peak_pct'])
        for i in (4, 5, 6, 8, 10):
            self.assertEqual(frames[i]['activity_peak_bits'], 0)

    @unittest.skipUnless(shutil.which('rustc'), 'Rust toolchain optional')
    def test_agrees_with_rust(self):
        # Compare all bits, including the validity guard, to the pinned matcher.
        source = next(TOOL.parents[1].glob('matcher/framealign-*/mean64.rs'))
        rust = '''
use std::io::{self, Read};
fn main() {
    let mut input = io::stdin().lock();
    let mut image = [0; 1024];
    let hash = mean64::Mean64::new();
    while input.read_exact(&mut image).is_ok() {
        match hash.hash(&image) { Some(bits) => println!("{bits}"), None => println!("None") }
    }
}
'''
        rng = random.Random(11032)
        samples = [bytes([v])*1024 for v in (0, 16, 128, 236, 255)]
        samples += [rng.randbytes(1024) for _ in range(256)]
        with TemporaryDirectory() as folder:
            subprocess.run(['rustc', '--edition=2021', '--crate-type=rlib', '--crate-name=mean64',
                            source, '-o', 'libmean64.rlib'], cwd=folder, check=True)
            subprocess.run(['rustc', '--edition=2021', '--extern', 'mean64=libmean64.rlib',
                            '-', '-o', 'hash'], cwd=folder, input=rust.encode(), check=True)
            expected = subprocess.check_output([str(Path(folder)/'hash')], input=b''.join(samples))
        self.assertEqual(expected.decode().splitlines(), [str(inspector.mean64(f)) for f in samples])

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
            self.assertEqual(report['videobench_signals'], 2)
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
            self.assertIsNone(frames[0]['activity_bits'])
            self.assertIsNone(frames[1]['activity_peak_bits'])
            self.assertEqual(enc['frames'][5]['delta_ms'], 200)
            self.assertEqual(enc['frames'][5]['activity_gap'], 'interval')
            self.assertIsNone(enc['frames'][5]['activity_bits'])
            self.assertIsNone(enc['frames'][5]['activity_peak_bits'])
            self.assertGreater(enc['frames'][6]['activity_peak_bits'], 0)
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
