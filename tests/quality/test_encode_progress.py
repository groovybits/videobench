#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated controls for the direct Mac encoding worker. Requires FFmpeg, FFprobe and libx264."""
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
ENCODE = ROOT / 'tools/encode-variants.py'
RUN = runpy.run_path(str(ENCODE))['run_progress']


class Progress(unittest.TestCase):
    def test_pipe_and_timeout(self):
        frames = []
        script = """import sys
sys.stderr.write('x' * 200000)
for v in ('3','N/A','-1','oops','1','999999999999999','7'):
    print('frame=' + v + '\\nout_time_us=N/A\\nprogress=continue', flush=True)
"""
        errors, last = RUN([sys.executable, '-IBc', script], frames.append, 10)
        self.assertEqual(len(errors), 65536)
        self.assertEqual(frames, [3, 3, 3, 3, 3, 3, 7])
        self.assertEqual(last, 7)
        with self.assertRaises(subprocess.TimeoutExpired):
            RUN([sys.executable, '-IBc', 'import time; time.sleep(5)'], frames.append, .1)

    def test_worker(self):
        with TemporaryDirectory() as folder:
            original = Path.cwd()
            try:
                os.chdir(folder)
                self.check_worker()
            finally:
                os.chdir(original)

    def check_worker(self):
        for item in (ENCODE, ROOT / 'tools/framealign-lab', ROOT / 'desktop/macos/scripts/quick-encode.py'):
            shutil.copyfile(item, item.name)
        movie = Path('master with a private label.mp4')
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=12:duration=3', '-f', 'lavfi', '-i',
                        'sine=frequency=440:duration=3', '-vf', "select='not(eq(n,15))'",
                        '-fps_mode', 'passthrough', '-c:v', 'libx264', '-threads', '1',
                        '-c:a', 'aac', movie], check=True, timeout=15)
        config = dict(schema='videobench.sweep.v1', start_seconds=1, seconds='end',
                      variants=[dict(crf=20, preset='fast', audio_kbps=128),
                                dict(crf=22, preset='fast', fps='24')])
        Path('settings.json').write_text(json.dumps(config))
        worker = runpy.run_path(str(Path('quick-encode.py').resolve()))
        events = []

        def observe(event):
            worker['publish_progress'](event)
            raw = Path('progress.json').read_bytes()
            self.assertLess(len(raw), 256)
            self.assertEqual(json.loads(raw), event)
            self.assertEqual(set(event), {'stage', 'variant', 'variants', 'frame', 'elapsedUs', 'durationUs'})
            self.assertEqual(event['variants'], 2)
            self.assertIn(event['variant'], (1, 2))
            for key in ('frame', 'elapsedUs'):
                self.assertIs(type(event[key]), int)
                self.assertGreaterEqual(event[key], 0)
            if event['stage'] == 'reading':
                self.assertIsNone(event['durationUs'])
            else:
                self.assertEqual(event['durationUs'], 2_000_000)
            if event['stage'] == 'loading':
                self.assertTrue(Path('variants/manifest.json').is_file())
            events.append(event)

        main = worker['main']
        with patch.dict(main.__globals__, publish_progress=observe):
            main(movie)
        self.assertEqual(events[0]['stage'], 'reading')
        self.assertEqual(events[-1]['stage'], 'loading')
        self.assertEqual([(e['variant'], e['frame'], e['elapsedUs']) for e in events
                          if e['stage'] == 'checking'], [(1, 23, 1_916_667), (2, 48, 1_958_333)])
        for index in (1, 2):
            rows = [e for e in events if e['stage'] == 'encoding' and e['variant'] == index]
            clock = [e['elapsedUs'] for e in rows]
            self.assertEqual(clock, sorted(clock))
            self.assertEqual(clock[0], 0)
            self.assertGreater(clock[-1], 0)


if __name__ == '__main__':
    unittest.main()
