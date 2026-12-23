#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated playback clocks, audio and output isolation. No network or UI."""
from array import array
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

TOOL = Path(__file__).resolve().parents[2]/'tools'/'playback-fixtures.py'


class PlaybackKit(unittest.TestCase):
    def generate(self, out, *options, fail=False):
        proc = subprocess.run([sys.executable, '-IB', str(TOOL), str(out), *options],
                              capture_output=True, text=True, timeout=90)
        self.assertEqual(proc.returncode, 2 if fail else 0, proc.stdout+proc.stderr)
        if not fail:
            self.assertLess(sum(f.stat().st_size for f in out.iterdir()), 30*1024**2)
            return json.loads((out/'expectations.json').read_text())

    def test_timing_and_sound(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)/'full'
            data = self.generate(root, '--delivery')
            self.assertEqual(data['schema'], 'videobench.playback.v1')
            cases = {row['case']:row for row in data['cases']}
            files = data['files']
            self.assertEqual(set(cases) | set(data['unavailable']),
                             {'clean','negative','flat','audio-offset','gap','repeat','cut','portrait-60','hevc','av1'})
            self.assertEqual(cases['gap']['b_to_a_us'], files['gap']['pts_us'])
            self.assertEqual(files['gap']['pts_us'][10:12], [625000,750000])
            self.assertEqual(cases['repeat']['b_to_a_us'][10:12], [625000,625000])
            self.assertEqual(cases['cut']['b_to_a_us'][11]-files['cut']['pts_us'][11], 250000)
            self.assertEqual(len(cases['portrait-60']['b_to_a_us']),120)
            for key in ['flat','negative']:
                self.assertEqual(cases[key]['b_to_a_us'], [None]*32)

            def pcm(name):
                raw = subprocess.check_output(['ffmpeg','-nostdin','-v','error','-i', str(root/files[name]['file']),
                                               '-map','0:a:0','-ar','48000','-ac','1','-f','s16le','-'], timeout=5)
                return array('h',raw)

            self.assertEqual(max(map(abs,pcm('cut'))),0)
            for key, hz in [('master',440),('copy',880)]:
                tone = pcm(key)[12000:36000]
                crossings = sum(a <= 0 < b for a,b in zip(tone,tone[1:]))
                self.assertLessEqual(abs(crossings*2-hz),2)
            onset = next(i for i,n in enumerate(pcm('delay')) if abs(n)>1000)
            self.assertLess(abs(onset-6000),48)

    def test_smoke_and_no_overwrite(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)/'smoke'
            data = self.generate(root, '--preset', 'smoke')
            self.assertEqual([item['case'] for item in data['cases']], ['clean','negative'])
            before = (root/'master.mp4').read_bytes()
            self.generate(root, fail=True)
            self.assertEqual(before,(root/'master.mp4').read_bytes())


if __name__ == '__main__':
    unittest.main()
