# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/resumed_ladder.py · local FFmpeg, libx264 and AAC."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
QUEUE = TOOLS / 'variant-queue.py'
SIZES = {'VB01': (160, 90), 'VB02': (320, 180), 'VB03': (480, 270)}


class Interrupted(Exception):
    pass


def snapshot(folder):
    # Rewriting an earlier success with identical bytes would still be a second publication.
    return {p.relative_to(folder): (p.stat().st_ino, p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).digest())
            for p in folder.rglob('*') if p.is_file()}


class ResumedLadder(unittest.TestCase):
    def test_package_only_after_middle_rendition_recovers(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        master, recipe = root / 'source.mp4', root / 'recipe.json'
        queue, delivery = root / 'queue', root / 'delivery'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-f', 'lavfi', '-i',
                        'testsrc2=size=480x270:rate=30:duration=3', '-f', 'lavfi', '-i',
                        'sine=frequency=880:sample_rate=48000:duration=3', '-c:v', 'libx264',
                        '-threads:v', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0',
                        'language=spa', '-n', master], check=True, timeout=30)
        variants = [dict(width=w, height=h, crf=24, preset='veryfast', max_gop=30, max_b_frames=0,
                         audio_kbps=128) for w, h in SIZES.values()]
        recipe.write_text(json.dumps(dict(schema='videobench.sweep.v1', seconds='end', variants=variants)))

        def run(tool, *args, success=True):
            result = subprocess.run([sys.executable, '-IB', tool, *args], capture_output=True,
                                    text=True, timeout=60)
            self.assertEqual(result.returncode, 0 if success else 1, result.stderr)
            if not success and tool.name == 'package-variants.py':
                self.assertIn('complete, unchanged local queue', result.stderr)
            return result.stdout

        def status(complete):
            report = json.loads(run(QUEUE, 'status', queue, '--verify', success=complete))
            self.assertIs(report['verified'], complete)
            return report['jobs']

        def package(complete):
            run(TOOLS / 'package-variants.py', '--queue', queue, '--output', delivery,
                '--segment-seconds', '1', success=complete)
            self.assertEqual(delivery.exists(), complete)

        run(QUEUE, 'init', queue, master, recipe, '--lease-seconds', '3', '--attempts', '2')
        run(QUEUE, 'worker', queue, '--once', '--name', 'first')
        low = snapshot(queue / 'VB01')
        self.assertEqual(len(low), 2)

        # The second worker has a real, checked MP4 in its staging directory.
        # Let its peer finish the high rendition while the lease is live, then
        # simulate stopping before the middle rendition can be published.
        api = runpy.run_path(str(QUEUE))
        encode = api['avc'].encode

        def interrupt(*args, **kwargs):
            encode(*args, **kwargs)
            run(QUEUE, 'worker', queue, '--once', '--name', 'first')
            raise Interrupted

        with closing(api['connect'](queue)) as db:
            sweep = db.execute('SELECT * FROM sweep').fetchone()
            job = api['claim'](queue, db, sweep, 'second')
            self.assertEqual(job['id'], 'VB02')
            config, specs = api['lab']['validate_settings'](json.loads(sweep['recipe']))
            with patch.object(api['avc'], 'encode', interrupt), self.assertRaises(Interrupted):
                api['encode'](queue, db, sweep, job, config, specs[1])

        paused = status(False)
        self.assertEqual([r['state'] for r in paused], ['done', 'running', 'done'])
        self.assertFalse(any('receipt' in r for r in paused))
        self.assertFalse((queue / 'VB02').exists())
        self.assertEqual(len(list(queue.glob('.part-*/*.mp4'))), 1)
        high = snapshot(queue / 'VB03')
        self.assertEqual(len(high), 2)
        package(False)

        # The ordinary worker waits for expiry and retries just the lost job.
        events = run(QUEUE, 'worker', queue, '--name', 'replacement')
        self.assertEqual([json.loads(line) for line in events.splitlines()], [
            dict(event='claimed', id='VB02', worker='replacement', attempts=2),
            dict(event='finished', id='VB02', state='done'),
        ])
        jobs = status(True)
        self.assertEqual([r['attempts'] for r in jobs], [1, 2, 1])
        self.assertEqual([r['worker'] for r in jobs], ['first', 'replacement', 'first'])
        self.assertFalse(list(queue.glob('.part-*')))
        self.assertEqual(len(list(queue.glob('VB*/*.mp4'))), 3)
        self.assertEqual(run(QUEUE, 'worker', queue, '--once'), '')
        package(True)
        self.assertEqual(status(True), jobs)
        self.assertEqual(snapshot(queue / 'VB01'), low)
        self.assertEqual(snapshot(queue / 'VB03'), high)
        master_lines = (delivery / 'master.m3u8').read_text().splitlines()
        self.assertCountEqual([line for line in master_lines if line and not line.startswith('#')],
                              [slot + '/index.m3u8' for slot in SIZES])
        receipt = json.loads((delivery / 'receipt.json').read_bytes())
        self.assertEqual(receipt['segments'], 3)
        self.assertCountEqual([v['id'] for v in receipt['variants']], SIZES)
        for item in receipt['variants']:
            slot = item['id']
            self.assertEqual((item['width'], item['height']), SIZES[slot])
            self.assertEqual((item['pictures'], item['fps'], item['audio']), (90, '30/1', True))
            self.assertGreater(item['audio_packets'], 0)
            self.assertEqual(len(list((delivery / slot).glob('*.ts'))), 3)


if __name__ == '__main__':
    unittest.main()
