# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/variants.py · generated footage and local storage only."""
import json
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import closing
from unittest.mock import patch

TOOL = Path(__file__).resolve().parents[2] / 'tools/variant-queue.py'
CLI = [sys.executable, '-IB', str(TOOL)]
api = runpy.run_path(str(TOOL))


def command(*args, ok=True):
    process = subprocess.run([*CLI, *args], capture_output=True, text=True, timeout=30)
    if (process.returncode == 0) != ok:
        raise AssertionError((process.returncode, process.stdout, process.stderr))
    if process.stdout:
        return json.loads(process.stdout.splitlines()[-1])


class Capabilities(unittest.TestCase):
    def test_no_queue_or_movie_required(self):
        with tempfile.TemporaryDirectory() as directory:
            data = subprocess.run([*CLI, 'capabilities'], cwd=directory,
                                  capture_output=True, check=True, timeout=8)
            report = json.loads(data.stdout)
            self.assertIn('yuv420p', report['video']['libx264'])
            self.assertTrue(report['ffprobe'])
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_missing_installation(self):
        with patch.dict(os.environ, PATH=''):
            self.assertEqual(command('capabilities'), {
                'video': {'libx264':None, 'libx265':None}, 'aac':False, 'ffprobe':False})

    def test_only_supported_formats_and_no_private_details(self):
        avc = api['avc']
        with patch.object(avc, 'formats_for', side_effect=[
                ['yuv420p10le', 'gray', '/private/path'], subprocess.TimeoutExpired('ffmpeg', 1)]), \
             patch.object(avc, 'check_aac', side_effect=OSError('/private/path')), \
             patch.object(avc, 'run', return_value=subprocess.CompletedProcess(
                 [], 0, stdout=b'ffprobe version tool /private/path')):
            self.assertEqual(api['capabilities'](), {
                'video': {'libx264':['yuv420p10le'], 'libx265':None}, 'aac':False, 'ffprobe':True})


class Variants(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src = Path(tmp.name) / 'source.mp4'
        self.root = Path(tmp.name) / 'sweep'
        self.cfg = Path(tmp.name) / 'sweep.json'
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=12:duration=1', '-c:v', 'libx264',
                        '-threads', '1', '-n', str(self.src)], timeout=10, check=True)

    def init(self, n, **kwargs):
        obj = dict(schema='videobench.sweep.v1', seconds='end',
                   variants=[dict(crf=18+i*3, preset='fast') for i in range(n)])
        self.cfg.write_text(json.dumps(obj))
        command('init', self.root, self.src, self.cfg, '--lease-seconds', '2',
                '--attempts', str(kwargs.get('attempts', 2)))
        return obj

    def test_killed_worker_recovers_four_jobs_once(self):
        recipe = self.init(4)
        self.src.unlink()  # The original path need not be mounted on workers.
        with subprocess.Popen([*CLI, 'worker', self.root, '--name', 'lost'], text=True,
                              stdout=subprocess.PIPE, start_new_session=True) as worker:
            try:
                claim = json.loads(worker.stdout.readline())
                self.assertEqual(claim, dict(event='claimed', id='VB01', worker='lost', attempts=1))
            finally:
                os.killpg(worker.pid, signal.SIGKILL)
        self.assertEqual(command('status', self.root)['jobs'][0]['state'], 'running')
        command('worker', self.root, '--name', 'survivor')
        report = command('status', self.root, '--verify')
        self.assertTrue(report['verified'])
        self.assertEqual(report['recipe'], recipe)
        self.assertEqual([j['attempts'] for j in report['jobs']], [2, 1, 1, 1])
        for job in report['jobs']:
            self.assertEqual((job['worker'], job['progress'], job['state']), ('survivor', 100, 'done'))
            manifest = json.loads((self.root / job['id'] / 'manifest.json').read_text())
            variant, = manifest['variants']
            self.assertEqual(variant['id'], job['id'])
            self.assertEqual(variant['sha256'], job['sha256'])
            self.assertEqual(variant['window_pictures'], 12)
            self.assertEqual(job['receipt'], variant['receipt'])
            rate = job['receipt']['rows'][1]
            self.assertEqual(rate['resolved'], '-crf ' + str(variant['crf']))
            self.assertIn('12 frames', job['receipt']['rows'][5]['observed'])
            self.assertNotIn(str(self.root), json.dumps(job['receipt']))
        self.assertTrue(all('receipt' not in job for job in command('status', self.root)['jobs']))
        self.assertEqual(len(list(self.root.glob('VB*/*.mp4'))), 4)
        self.assertIsNone(command('worker', self.root))
        self.assertEqual(command('status', self.root, '--verify'), report)
        (self.root / report['jobs'][-1]['file']).write_bytes(b'corrupt')
        damaged = command('status', self.root, '--verify', ok=False)
        self.assertFalse(damaged['verified'])
        self.assertTrue(all('receipt' not in job for job in damaged['jobs']))

    def test_verify_binds_settings_and_readback_to_one_job(self):
        config = self.init(1)
        command('worker', self.root)
        path = self.root / 'VB01/manifest.json'
        record = json.loads(path.read_bytes())

        def replace_record():
            path.write_text(json.dumps(record))
            with closing(api['connect'](self.root)) as db, api['write'](db):
                db.execute('UPDATE jobs SET manifest_sha256=?', (api['avc'].digest(path),))

        # Even a repinned manifest must agree with the saved arguments and observations.
        record['variants'][0]['receipt']['rows'][1]['resolved'] = '-crf 40'
        replace_record()
        result = command('status', self.root, '--verify', ok=False)
        self.assertFalse(result['verified'])
        self.assertNotIn('receipt', result['jobs'][0])
        # Older workers wrote the same measurements without a display receipt.
        del record['variants'][0]['receipt']
        replace_record()
        result = command('status', self.root, '--verify')
        self.assertTrue(result['verified'])
        self.assertNotIn('receipt', result['jobs'][0])
        config['variants'][0]['crf'] = 40
        with closing(api['connect'](self.root)) as db, api['write'](db):
            db.execute('UPDATE sweep SET recipe=?', (json.dumps(config),))
        self.assertFalse(command('status', self.root, '--verify', ok=False)['verified'])

    def test_cancel_and_bounded_failure(self):
        self.init(3)
        with closing(api['connect'](self.root)) as db:
            sweep = db.execute('SELECT * FROM sweep').fetchone()
            row = api['claim'](self.root, db, sweep, 'paused')
            self.assertEqual(command('cancel', self.root, '--variant', 'VB01')['count'], 1)
            cfg, specs = api['lab']['validate_settings'](json.loads(sweep['recipe']))
            with self.assertRaises(api['LostLease']):
                api['encode'](self.root, db, sweep, row, cfg, specs[0])
        command('cancel', self.root, '--variant', 'VB03')
        (self.root / 'master.mp4').write_bytes(b'invalid')
        command('worker', self.root, ok=False)
        report = command('status', self.root, '--verify', ok=False)
        self.assertEqual([(j['state'], j['attempts']) for j in report['jobs']],
                         [('cancelled', 1), ('failed', 2), ('cancelled', 0)])
        self.assertFalse(list(self.root.glob('VB*')))
        self.assertFalse(list(self.root.glob('.part-*')))

    def test_operator_retry_preserves_attempts_and_worker_ownership(self):
        self.init(1, attempts=1)
        panel = api['panel'](self.root)
        with patch.object(api['avc'], 'run', side_effect=AssertionError('unexpected process')):
            self.assertIn('yuv420p', panel('status', None)[1]['local_capabilities']['video']['libx264'])
        self.assertEqual(panel('cancel/VB01', None)[0], 400)
        self.assertEqual(panel('cancel/VB02', '0')[0], 404)
        self.assertEqual(panel('retry/VB01', '0')[0], 409)
        with closing(api['connect'](self.root)) as db:
            sweep = db.execute('SELECT * FROM sweep').fetchone()
            first = api['claim'](self.root, db, sweep, '/private/path')
            with api['write'](db):
                api['retry'](db, first['token'], 1, '/private/path')
            code, state = panel('status', None)
            self.assertEqual(code, 200)
            self.assertNotIn('/private/path', json.dumps(state))
            self.assertNotIn('sha256', json.dumps(state))
            self.assertEqual(state['jobs'][0]['state'], 'failed')
            self.assertEqual(command('retry', self.root, '--variant', 'VB01')['count'], 1)
            self.assertEqual(command('retry', self.root, '--variant', 'VB01')['count'], 0)
            second = api['claim'](self.root, db, sweep, 'replacement')
            self.assertEqual(second['attempts'], 2)
            self.assertEqual(panel('cancel/VB01', '1')[0], 409)
            self.assertEqual(panel('cancel/VB01', '2')[0], 200)
            self.assertEqual(panel('retry/VB01', '2')[0], 200)
        command('worker', self.root)
        self.assertEqual(command('status', self.root, '--verify')['jobs'][0]['attempts'], 3)
        self.assertEqual(panel('retry/VB01', '3')[0], 409)
        self.assertEqual(panel('cancel/VB01', '3')[0], 409)
        self.root.rename(self.root.with_name('old'))
        self.init(1)
        self.assertEqual(panel('cancel/VB01', '0')[0], 409)
        self.assertEqual(command('status', self.root)['jobs'][0]['state'], 'queued')

    def test_heartbeat_keeps_quiet_worker_and_progress(self):
        self.init(1)
        original = api['avc'].encode
        with closing(api['connect'](self.root)) as db:
            sweep = db.execute('SELECT * FROM sweep').fetchone()
            job = api['claim'](self.root, db, sweep, 'first')
            cfg, specs = api['lab']['validate_settings'](json.loads(sweep['recipe']))

            def slow(*args, **kwargs):
                kwargs['progress'](dict(stage='encoding', elapsedUs=500000, durationUs=1000000, frame=6))
                time.sleep(2.1)  # Longer than a full lease without FFmpeg progress.
                self.assertIsNone(api['claim'](self.root, db, sweep, 'second'))
                row = command('status', self.root)['jobs'][0]
                self.assertEqual((row['worker'], row['progress'], row['frame']), ('first', 50, 6))
                self.assertGreater(row['lease_expires_at'], job['deadline'])
                return original(*args, **kwargs)

            with patch.object(api['avc'], 'encode', slow):
                api['encode'](self.root, db, sweep, job, cfg, specs[0])
        self.assertIsNone(command('worker', self.root))
        self.assertTrue(command('status', self.root, '--verify')['verified'])

    def test_restart_after_prepare_and_rename(self):
        self.init(2)
        with closing(api['connect'](self.root)) as db:
            sweep = db.execute('SELECT * FROM sweep').fetchone()
            cfg, specs = api['lab']['validate_settings'](json.loads(sweep['recipe']))
            jobs = [api['claim'](self.root, db, sweep, 'original') for _ in specs]
            for job, spec in zip(jobs, specs):
                api['encode'](self.root, db, sweep, job, cfg, spec)
            self.assertEqual(api['panel'](self.root)('cancel/VB01', '1')[0], 409)
            # Simulate a crash after one atomic rename, before SQLite committed.
            api['working'](self.root, jobs[0]['token']).rename(self.root / 'VB01')
        self.assertIsNone(command('worker', self.root))
        jobs = command('status', self.root, '--verify')['jobs']
        self.assertEqual([(j['state'], j['attempts']) for j in jobs], [('done', 1)] * 2)
        self.assertEqual(command('cancel', self.root)['count'], 0)
        (self.root / 'VB02/manifest.json').write_text('{}')
        self.assertFalse(command('status', self.root, '--verify', ok=False)['verified'])

    def test_refuse_protocol_recipe_and_reuse(self):
        invalid = dict(schema='videobench.sweep.v1', seconds=1,
                       variants=[dict(crf=20, preset='fast', command='ffmpeg')])
        self.cfg.write_text(json.dumps(invalid))
        command('init', self.root, self.src, self.cfg, ok=False)
        command('init', self.root, 'https://example.invalid/movie.mp4', self.cfg, ok=False)
        self.assertFalse(self.root.exists())
        self.init(1)
        command('init', self.root, self.src, self.cfg, ok=False)
        self.assertEqual(command('status', self.root)['jobs'][0]['attempts'], 0)


if __name__ == '__main__':
    unittest.main()
