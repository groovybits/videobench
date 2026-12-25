# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/caption_roundtrip.py · offline generated AVC caption delivery."""
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
PYTHON = [sys.executable, '-IB']
CHECK_CC1 = runpy.run_path(str(ROOT / 'transport/caption_samples.py'))['check_captions']
EXACT = {'CC1': 'exact', 'S1': 'exact'}


def run(*args, status=0):
    result = subprocess.run(args, capture_output=True, timeout=60)
    if result.returncode != status:
        detail = (result.stderr or result.stdout).decode(errors='replace')
        raise AssertionError(f'{args[0]} exited {result.returncode}, expected {status}\n{detail}')
    return result.stdout


def copy(source, target, *options):
    run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n', '-protocol_whitelist', 'file',
        '-i', source, '-map', '0:v:0', '-map', '0:a:0', '-c', 'copy', *options, target)


class CaptionDelivery(unittest.TestCase):
    def compare(self, source, *output, expected=EXACT):
        # The reader compares actual words, layout, display and clear PTS in
        # service order. Only aggregate counts and deltas appear in its report.
        passed = expected == EXACT
        report = json.loads(run('node', ROOT / 'tools/check-delivered-services.mjs',
                                source, *output, status=0 if passed else 1))
        self.assertEqual(report['pass'], passed)
        self.assertEqual(report['clockHz'], 90000)
        self.assertEqual(report['source'], dict(lastVideoPts=239 * 3000, readerWarnings=0,
                                                invalidPackets=0, crcErrors=0))
        self.assertEqual(report['source'], report['delivered'])
        services = report['services']
        self.assertEqual({k: v['status'] for k, v in services.items()}, expected)
        for row in services.values():
            self.assertEqual(row['source'], dict(starts=3, clears=3, unavailable=0, issues=0))
            if row['status'] == 'exact':
                self.assertEqual(row['delivered'], row['source'])
                for key in ('startDeltaMs', 'clearDeltaMs'):
                    self.assertEqual(row[key], dict(min=0, max=0))
            else:
                self.assertEqual(row['delivered'], dict(starts=0, clears=0, unavailable=0, issues=0))

    def test_caption_roundtrip(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        run(*PYTHON, ROOT / 'tests/ui/build-teletext-reels.py', root / 'source')
        original = root / 'source/teletext-a.ts'
        master, reference = root / 'master.mp4', root / 'reference.ts'
        # Mapping only video and audio from TS drops both teletext pages
        # before encoding. Add a separate subtitle to check the export warning.
        line = root / 'line.srt'
        line.write_text('1\n00:00:00,000 --> 00:00:01,000\nLocal subtitle\n')
        run('ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-n', '-i', original, '-i', line,
            '-map', '0:v:0', '-map', '0:a:0', '-map', '1:s:0', '-c', 'copy', '-c:s', 'mov_text', master)
        copy(master, reference)
        CHECK_CC1(master, 0)
        self.compare(original, reference, expected={**EXACT, '888': 'missing', '889': 'missing'})

        sweep, delivery = root / 'sweep', root / 'delivery'
        log = run(*PYTHON, ROOT / 'tools/encode-variants.py', master, sweep, '--seconds', 'end',
                  '--variant', '22:fast:60:2:::320x180::96', '--variant', '22:fast:60:2:::320x180:30:96')
        self.assertIn(b'Separate subtitle tracks will be omitted', log)
        record = json.loads((sweep / 'manifest.json').read_text())
        self.assertEqual(record['source']['separate_subtitle_tracks'], 1)
        self.assertNotIn('Local subtitle', json.dumps(record))
        for item in record['variants']:
            self.assertNotIn('separate_subtitle_tracks', item)
            self.assertTrue(item['same_window_pts'])
            self.assertNotIn('fps=fps=', ' '.join(item['encode_argv']))
        run(*PYTHON, ROOT / 'tools/package-variants.py', '--sweep', sweep, '--output', delivery,
            '--segment-seconds', '2')
        for slot, rate in [('VB01', 'inherited'), ('VB02', '30 fps')]:
            transport = delivery / (slot + '.ts')
            playlist = delivery / slot / 'index.m3u8'
            with self.subTest(rate=rate, stage='encoded MP4'):
                CHECK_CC1(next(sweep.glob(slot + '-*.mp4')), 0)
            with self.subTest(rate=rate, stage='continuous TS'):
                self.compare(reference, transport)
            with self.subTest(rate=rate, stage='HLS'):
                # The first cue spans a cut. Keep one decoder state and read
                # actual playlist order, with an independent FFmpeg CC1 check.
                files = [s for s in playlist.read_text().splitlines() if s and not s.startswith('#')]
                self.assertEqual(files, [f'seg-{i:05d}.ts' for i in range(4)])
                self.compare(reference, '--segments', *(playlist.parent / name for name in files))
                CHECK_CC1(playlist, 0)

        stripped = root / 'stripped.ts'
        copy(delivery / 'VB01.ts', stripped, '-bsf:v', 'filter_units=remove_types=6')
        self.compare(reference, stripped, expected={'CC1': 'missing', 'S1': 'missing'})


if __name__ == '__main__':
    unittest.main()
