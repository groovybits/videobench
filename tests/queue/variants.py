# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/variants.py · generated footage and local storage only."""
import argparse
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
            self.assertEqual(report['schema'], 'videobench.encoders.v1')
            self.assertTrue(report['muxers']['mp4'])
            self.assertEqual(report['encoders']['libx264']['test'], 'passed')
            self.assertIn('yuv420p', report['video']['libx264'])
            self.assertTrue(report['ffprobe'])
            self.assertEqual(list(Path(directory).iterdir()), [])

    def test_missing_installation(self):
        with patch.dict(os.environ, PATH=''):
            report = command('capabilities')
            self.assertFalse(any(report['video'].values()) or report['aac'] or report['ffprobe'])
            self.assertFalse(any(report['muxers'].values()))
            self.assertTrue(all(e['test']=='unavailable' for e in report['encoders'].values()))

    def test_only_supported_formats_and_no_private_details(self):
        avc = api['avc']
        with patch.object(avc, 'formats_for', side_effect=[
                ['yuv420p10le', 'gray', '/private/path']] + [subprocess.TimeoutExpired('ffmpeg', 1)]*(len(avc.CODECS)-1)), \
             patch.object(avc, 'check_aac', side_effect=OSError('/private/path')), \
             patch.object(avc, 'run', return_value=subprocess.CompletedProcess(
                 [], 0, stdout=b'ffprobe version tool /private/path')):
            result = api['capabilities']()
            self.assertEqual(result['video']['libx264'], ['yuv420p10le'])
            self.assertIsNone(result['video']['libx265'])
            self.assertFalse(result['aac'])
            self.assertTrue(result['ffprobe'])
            self.assertNotIn('/private', json.dumps(result))

    def test_listed_hardware_must_pass_readback(self):
        avc = api['avc']
        with patch.object(avc, 'formats_for', return_value=['yuv420p', 'qsv']), \
             patch.object(avc, 'test_encoder', side_effect=ValueError('/private/path')):
            report = api['capabilities']()
            for codec in avc.HARDWARE:
                entry = report['encoders'][codec]
                self.assertEqual(entry['test'], 'failed')
                self.assertEqual(entry['fallback'], 'libx264' if codec.startswith('h264_') else 'libx265')
                spec = avc.recipe(codec=codec, preset='default', bitrate_kbps=1200)
                with self.assertRaisesRegex(argparse.ArgumentTypeError, 'explicitly choose'):
                    avc.check_formats([spec])
            self.assertNotIn('/private', json.dumps(report))

    def test_main10_requires_its_own_readback(self):
        avc = api['avc']
        def probe(codec, pixel):
            if pixel == 'yuv420p10le':
                raise ValueError('/private/path')
        with patch.object(avc, 'formats_for', return_value=['yuv420p', 'p010le', 'qsv']), \
             patch.object(avc, 'test_encoder', side_effect=probe) as check:
            report = api['capabilities']()
            for backend in ('videotoolbox', 'nvenc', 'qsv'):
                codec = 'hevc_' + backend
                data = report['encoders'][codec]
                self.assertEqual(data['test'], 'passed')
                self.assertEqual(data['format_tests'], {'yuv420p': 'passed', 'yuv420p10le': 'failed'})
                spec = avc.recipe(codec=codec, preset='default', bitrate_kbps=1200)
                ten = spec._replace(pixel_format='yuv420p10le')
                check.reset_mock()
                with self.assertRaisesRegex(argparse.ArgumentTypeError, 'yuv420p10le'):
                    avc.check_formats([spec, spec, ten])
                self.assertEqual([c.args for c in check.call_args_list], [(codec,'yuv420p'),(codec,'yuv420p10le')])
                with self.assertRaises(argparse.ArgumentTypeError):
                    avc.recipe(codec='h264_' + backend, preset='default', bitrate_kbps=1200, pixel_format='yuv420p10le')
            self.assertNotIn('/private', json.dumps(report))

    def test_main10_device_input_and_wrong_profile(self):
        avc = api['avc']
        for backend in ('videotoolbox', 'nvenc', 'qsv'):
            codec = 'hevc_' + backend
            stream = dict(codec_name='hevc', pix_fmt='yuv420p10le', profile='Main',
                          width=640, height=360, nb_read_frames='8')
            readback = subprocess.CompletedProcess([], 0, stdout=json.dumps({'streams':[stream]}), stderr=b'')
            with patch.object(avc, 'run', return_value=readback) as run:
                with self.assertRaisesRegex(ValueError, 'readback'):
                    avc.test_encoder(codec, 'yuv420p10le')
                command = run.call_args_list[0].args
                self.assertEqual(command[command.index('-profile:v')+1], 'main10')
                self.assertEqual(command[command.index('-pix_fmt')+1], 'qsv' if backend=='qsv' else 'p010le')
                if backend == 'qsv':
                    self.assertIn('qsv=vb:hw', command)
                    self.assertIn('format=p010le,hwupload', command[command.index('-vf')+1])
                if backend == 'videotoolbox':
                    self.assertEqual(command[command.index('-allow_sw')+1], '0')

    def test_invalid_recipe_cannot_supply_arguments(self):
        avc, lab = api['avc'], api['lab']
        for change in (dict(command='invalid'), dict(encode_argv=['-y']), dict(output='test.mp4'),
                       dict(codec='libsvtav1 -h'), dict(codec='h264_qsv'), dict(max_b_frames=0),
                       dict(pixel_format='yuv422p'), dict(width=32, height=32), dict(preset='12'),
                       dict(crf=False), dict(codec='h264_nvenc', preset='default')):
            variant = dict(dict(crf=22, preset='fast', codec='libsvtav1'), **change)
            with self.subTest(change=change), self.assertRaises((lab['Problem'], argparse.ArgumentTypeError)):
                lab['validate_settings'](dict(schema='videobench.sweep.v1', seconds=1, variants=[variant]))

    def test_detected_encoders_round_trip(self):
        report = command('capabilities')
        for codec, entry in report['encoders'].items():
            if codec in ('libx264','libx265') or entry['test'] != 'passed':
                continue
            with self.subTest(codec=codec), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                movie, queue, cfg = root/'a.mp4', root/'queue', root/'settings.json'
                subprocess.run(['ffmpeg','-nostdin','-v','error','-f','lavfi','-i',
                                'testsrc2=size=640x360:rate=24:duration=1', '-f','lavfi','-i',
                                'sine=sample_rate=48000:duration=1', '-c:v','libx264','-threads','1',
                                '-c:a','aac','-n',movie], check=True, timeout=10)
                svt = codec == 'libsvtav1'
                variants = [dict(codec=codec, preset='fast' if svt else 'default',
                                 bitrate_kbps=1000, audio_kbps=128, max_gop=48)]
                if svt and entry['format_tests']['yuv420p10le'] == 'passed':
                    variants.append(dict(codec=codec, preset='medium', crf=26, pixel_format='yuv420p10le',
                                         width=320, height=180, fps='30'))
                elif not svt and entry['format_tests'].get('yuv420p10le') == 'passed':
                    variants.append(dict(codec=codec, preset='default', bitrate_kbps=1200,
                                         pixel_format='yuv420p10le', max_gop=24))
                cfg.write_text(json.dumps(dict(schema='videobench.sweep.v1', seconds='end', variants=variants)))
                command('init', queue, movie, cfg)
                command('worker', queue, '--name', 'local', '--idle-seconds', '0')
                self.assertTrue(command('status', queue, '--verify')['verified'])
                for i, spec in enumerate(variants,1):
                    target = queue / f'VB{i:02d}'
                    row, = json.loads((target/'manifest.json').read_bytes())['variants']
                    self.assertEqual(row['encoder'], codec)
                    self.assertEqual(row['codec'], entry['codec'])
                    self.assertEqual(row['window_pictures'], int(spec.get('fps', 24)))
                    self.assertEqual(row['pixel_format'], spec.get('pixel_format', 'yuv420p'))
                    self.assertEqual(row['audio_codec'], 'aac' if i==1 else None)
                    if not spec.get('fps'):
                        self.assertTrue(row['same_window_pts'])
                    if not svt and i==2:
                        self.assertEqual(row['profile'], 'Main 10')
                        self.assertIn('-profile:v main10', row['receipt']['rows'][2]['resolved'])
                    if svt:
                        self.assertEqual(row['receipt']['rows'][2]['resolved'], '-preset 10' if i==1 else '-preset 8')
                    elif entry['backend'] == 'videotoolbox':
                        self.assertIn('-allow_sw 0', row['receipt']['rows'][2]['resolved'])
                    subprocess.run(['ffmpeg','-nostdin','-v','error','-xerror','-i',target/row['file'],
                                    '-f','null','-'], check=True, timeout=10)
                print(codec, len(variants), 'verified MP4 variants')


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

    def test_audio_window_keeps_first_track_or_refuses(self):
        movie = self.src.with_name('two-tracks.mp4')
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=12:duration=4', '-itsoffset', '1.5', '-f', 'lavfi', '-i',
                        'sine=frequency=440:sample_rate=48000:duration=1', '-f', 'lavfi', '-i',
                        'sine=frequency=880:sample_rate=48000:duration=4', '-map', '0:v', '-map', '1:a',
                        '-map', '2:a', '-c:v', 'libx264', '-threads:v', '1', '-c:a', 'aac', '-threads:a', '1',
                        '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=spa',
                        '-disposition:a:0', '0', '-disposition:a:1', 'default', '-n', movie], check=True, timeout=10)
        # Only the default Spanish track spans all three windows.
        streams = json.loads(subprocess.check_output([
            'ffprobe', '-v', 'error', '-select_streams', 'a', '-show_entries',
            'stream=start_time,duration:stream_disposition=default:stream_tags=language',
            '-of', 'json', movie], timeout=10))['streams']
        self.assertEqual([(s['tags']['language'], s['disposition']['default']) for s in streams],
                         [('eng', 0), ('spa', 1)])
        for stream, start, duration in zip(streams, (1.5, 0), (1, 4)):
            self.assertAlmostEqual(float(stream['start_time']), start, delta=0.05)
            self.assertAlmostEqual(float(stream['duration']), duration, delta=0.05)

        variant = dict(crf=22, preset='fast', audio_kbps=128)
        for start, length, overlap in [(0, 1, False), (1, 2, True), (3, 1, False)]:
            with self.subTest(start=start):
                queue = self.root.with_name(f'window-{start}')
                recipe = dict(schema='videobench.sweep.v1', start_seconds=start, seconds=length, variants=[variant])
                self.cfg.write_text(json.dumps(recipe))
                command('init', queue, movie, self.cfg, '--attempts', '1')
                command('worker', queue, '--name', 'audio', ok=overlap)
                report = command('status', queue, '--verify', ok=overlap)
                self.assertEqual(report['verified'], overlap)
                job, = report['jobs']
                self.assertFalse(list(queue.glob('.part-*')))
                if overlap:
                    self.assertEqual(job['state'], 'done')
                    row, = json.loads((queue/'VB01/manifest.json').read_bytes())['variants']
                    self.assertEqual(row['audio_language'], 'eng')
                    # Allow for AAC priming on both input and output.
                    self.assertAlmostEqual(row['audio_start_us'], 500_000, delta=50_000)
                    self.assertEqual(row['window_pictures'], 24)
                    # Half a second of the English tone has 220 rising crossings. Spanish has 440.
                    pcm = subprocess.check_output([
                        'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-i', queue/job['file'],
                        '-map', '0:a:0', '-ar', '48000', '-ac', '1', '-f', 'u8', '-'],
                        timeout=10)[12000:36000]
                    self.assertEqual(len(pcm), 24000)
                    cycles = sum(a < 128 <= b for a, b in zip(pcm, pcm[1:]))
                    self.assertAlmostEqual(cycles, 220, delta=2)
                else:
                    self.assertEqual((job['state'], job['frame']), ('failed', 0))
                    self.assertIn('No overlapping audio', job['error'])
                    self.assertFalse((queue/'VB01').exists())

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
