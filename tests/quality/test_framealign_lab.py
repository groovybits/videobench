#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Set FRAMEALIGN_BIN to the trusted standalone executable under test."""
import argparse
from contextlib import redirect_stderr, redirect_stdout
import csv
import hashlib
from io import StringIO
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

TOOL = Path(__file__).resolve().parents[2] / 'tools' / 'framealign-lab'
BINARY = os.environ.get('FRAMEALIGN_BIN', 'framealign')
LAB = runpy.run_path(str(TOOL))
CONFIG = dict(schema='videobench.sweep.v1', seconds=1, variants=[
    dict(crf=18, preset='medium', max_gop=6), dict(crf=40, preset='ultrafast')])


class Batch(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.root = Path(tmp.name)
        cls.movie = cls.root / 'local source.mp4'
        cls.hold = cls.root / 'local hold.mov'
        for generator, target in [('testsrc2', cls.movie), ('color=black', cls.hold)]:
            scene = generator + ('=' if generator == 'testsrc2' else ':') + 'size=96x64:rate=12:duration=2'
            subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', scene,
                            '-vf', "select='not(eq(n,3))'", '-fps_mode', 'passthrough',
                            '-c:v', 'libx264', '-threads', '1', str(target)], check=True, timeout=15)

    def setUp(self):
        self.config = self.root / 'batch.json'
        self.config.write_text(json.dumps(CONFIG))
        self.out = self.root / self.id().split('.')[-1]

    def cli(self, *args, fail=False):
        p = subprocess.run([str(TOOL), '--config', str(self.config), '--out', str(self.out),
                            '--framealign', BINARY, *map(str, args)], capture_output=True, text=True, timeout=40)
        self.assertEqual(p.returncode, 2 if fail else 0, p.stdout + p.stderr)
        self.assertNotIn(str(self.root), p.stdout + p.stderr)
        return p

    def test_real_batch(self):
        settings = dict(CONFIG, variants=[dict(CONFIG['variants'][0], max_b_frames=0),
                                          dict(bitrate_kbps=800, preset='ultrafast', max_b_frames=16)])
        self.config.write_text(json.dumps(settings))
        self.cli('--dry-run', self.movie, self.hold)
        self.assertFalse(self.out.exists())
        p = self.cli(self.movie, self.hold)
        self.assertIn('ZERO_MATCHES', p.stdout)
        results = json.loads((self.out/'results.json').read_text())
        self.assertEqual(results['settings'], settings)
        self.assertEqual(json.loads((self.out/'settings.json').read_text()), settings)
        self.assertEqual(results['schema'], 'videobench.results.v1')
        self.assertTrue(results['sadd'])
        page = (self.out/'results.html').read_text()
        self.assertNotIn('<script', page)
        self.assertIn('zero matches',page)
        self.assertNotIn('local source',page)
        self.assertIn('settings.json',page)
        self.assertEqual(page.count('Resolved FFmpeg options'), 4)
        self.assertIn('Observed in file', page)
        self.assertIn('-crf 18', page)
        self.assertIn('-b:v 800k', page)
        self.assertIn('source timestamps match', page)
        with (self.out/'results.csv').open() as handle:
            table = list(csv.DictReader(handle))
        self.assertEqual(len(table), 4)
        self.assertEqual(len(results['results']), 4)
        for row, csv_row in zip(results['results'], table):
            self.assertEqual(csv_row['matched_count'], str(row['matched_count']))
            for entry in (row, csv_row):
                self.assertEqual((entry['codec'], entry['pixel_format']), ('libx264', 'yuv420p'))
            report = json.loads((self.out/row['report']).read_text())
            manifest = json.loads((self.out/row['manifest']).read_text())
            variant = next(v for v in manifest['variants'] if v['id'] == row['variant_id'])
            self.assertNotIn('receipt', csv_row)
            self.assertEqual(row['receipt'], variant['receipt'])
            for item in row['receipt']['rows']:
                self.assertIn(item['observed'], page)
            target = (18, None) if row['variant_id'] == 'VB01' else (None, 800)
            for entry in (row, variant):
                self.assertEqual((entry['crf'], entry['bitrate_kbps']), target)
            self.assertEqual([csv_row['crf'], csv_row['bitrate_kbps']],
                             ['' if value is None else str(value) for value in target])
            self.assertEqual(float(csv_row['measured_file_kbps']), row['measured_file_kbps'])
            self.assertEqual(row['variant_duration_us'], 1000000)
            self.check_file_rate(row)
            limit = {'VB01': 0, 'VB02': 16}[row['variant_id']]
            self.assertEqual(row['max_b_frames'], limit)
            self.assertEqual(csv_row['max_b_frames'], str(limit))
            argv = variant['encode_argv']
            self.assertEqual(argv[argv.index('-bf')+1], str(limit))
            self.assertEqual(row['source_sha256'], manifest['source']['sha256'])
            self.assertEqual(row['variant_sha256'], variant['sha256'])
            self.assertEqual(row['variant_bytes'], variant['bytes'])
            self.assertIn('sadd', report)
            self.assertEqual(report['settings']['duration_limit'], 1)
            n = len(report['pairs'])
            self.assertEqual(row['matched_count'], n)
            self.assertTrue((self.out/row['movie']).is_file())
            self.assertIn(row['movie'],page)
            for i,k in enumerate(('y','cb','cr')):
                expected = round(sum(a[i] for a in report['sadd']['pairs'])/(64*n),5) if n else None
                self.assertEqual(row['mean_abs_'+k],expected)
            self.assertEqual(row['left_coverage'], n / 11)
            self.assertEqual(row['right_coverage'], n / 11)
            self.assertEqual('PARTIAL_COVERAGE' in row['warnings'], n < 11)
            if row['source_id'] == 'S02':
                self.assertEqual(n, 0)
                self.assertIn('ZERO_MATCHES', row['warnings'])
        self.assertEqual(results['results'][0]['matched_count'], 11)
        for ext in ('*.csv', '*.json'):
            for path in self.out.rglob(ext):
                self.assertNotIn('local source', path.read_text())
                self.assertNotIn(str(self.root), path.read_text())
        self.cli(self.movie, fail=True)
        self.assertEqual(results, json.loads((self.out/'results.json').read_text()))
        prior = self.out
        self.out = self.root/'check-replay'
        self.repeat(prior, '--dry-run', self.movie, self.hold)
        results['results'][1]['bitrate_kbps'] = 799
        (prior/'results.json').write_text(json.dumps(results))
        self.repeat(prior, '--dry-run', self.movie, self.hold, fail=True)
        results['results'][1]['bitrate_kbps'] = 800
        for bad in (False, 1):
            with self.subTest(saved_limit=bad):
                results['results'][0]['max_b_frames'] = bad
                (prior/'results.json').write_text(json.dumps(results))
                self.repeat(prior, '--dry-run', self.movie, self.hold, fail=True)
        self.assertFalse(self.out.exists())

    def check_file_rate(self, row):
        size = (self.out/row['movie']).stat().st_size
        self.assertAlmostEqual(row['measured_file_kbps'], size * 8000 / row['variant_duration_us'], delta=0.001)

    def test_hevc_ten_bit_recipe(self):
        help_text = subprocess.run(['ffmpeg', '-hide_banner', '-h', 'encoder=libx265'],
                                   capture_output=True, text=True, timeout=5)
        formats = (help_text.stdout + help_text.stderr).split()
        fmt = next((f for f in ('yuv422p10le', 'yuv420p10le', 'yuv444p10le') if f in formats), None)
        if not fmt:
            self.skipTest('FFmpeg does not advertise a 10-bit libx265 format')
        recipe = dict(crf=22, preset='fast', max_gop=48, max_b_frames=0, codec='libx265', pixel_format=fmt)
        settings = dict(CONFIG, variants=[recipe])
        self.config.write_text(json.dumps(settings))
        self.cli(self.movie)
        self.assertEqual(json.loads((self.out/'settings.json').read_text()), settings)
        data = json.loads((self.out/'results.json').read_text())
        row = data['results'][0]
        with (self.out/'results.csv').open() as handle:
            for entry in (row, next(csv.DictReader(handle))):
                self.assertEqual((entry['codec'], entry['pixel_format']), ('libx265', fmt))
        variant = json.loads((self.out/row['manifest']).read_text())['variants'][0]
        self.assertEqual((variant['encoder'], variant['codec'], variant['pixel_format']), ('libx265', 'hevc', fmt))
        probe = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                         'stream=codec_name,pix_fmt', '-of', 'json', str(self.out/row['movie'])], timeout=5)
        stream = json.loads(probe)['streams'][0]
        self.assertEqual((stream['codec_name'], stream['pix_fmt']), ('hevc', fmt))
        prior = self.out
        self.out = self.root/'hevc-replay'
        self.repeat(prior, '--dry-run', self.movie)

    def repeat(self, prior, *args, fail=False):
        p = subprocess.run([str(TOOL), '--from-run', str(prior), '--out', str(self.out),
                            '--framealign', BINARY, *map(str, args)], capture_output=True, text=True, timeout=40)
        self.assertEqual(p.returncode, 2 if fail else 0, p.stdout + p.stderr)
        self.assertNotIn(str(self.root), p.stdout + p.stderr)
        return p

    def test_scaled_rate_audio_and_repeat(self):
        movie = self.root/'sound.mp4'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=192x128:rate=24:duration=2', '-f', 'lavfi', '-i',
                        'sine=sample_rate=48000:duration=2', '-threads', '1', '-c:v', 'libx264',
                        '-c:a', 'aac', str(movie)], check=True, timeout=20)
        base = dict(preset='fast', crf=22)
        changed = dict(base, width=96, height=64, fps='30', audio_kbps=128)
        config = dict(CONFIG, start_seconds=1, variants=[base, changed])
        self.config.write_text(json.dumps(config))
        self.cli('--dry-run', movie)
        self.assertFalse(self.out.exists())
        self.cli(movie)
        results = json.loads((self.out/'results.json').read_text())
        original, row = results['results']
        self.assertTrue(original['same_window_pts'])
        self.assertIsNone(original['audio_codec'])
        self.assertIsNone(original['width'])
        self.assertEqual((row['source_width'], row['source_height']), (192,128))
        self.assertEqual((row['output_width'], row['output_height']), (96,64))
        self.assertEqual((row['width'], row['height'], row['fps']), (96,64,'30'))
        self.assertEqual((row['left_count'], row['right_count'], row['frame_count_delta']), (24,30,6))
        self.assertEqual(row['output_avg_frame_rate'], '30/1')
        self.assertIn('ENCODE_TIMING_CHANGED', row['warnings'])
        self.assertIn('PARTIAL_COVERAGE', row['warnings'])
        self.assertEqual((row['audio_codec'], row['audio_kbps'], row['audio_sample_rate']), ('aac',128,48000))
        self.assertLess(abs(row['audio_duration_us'] - 1_000_000), 50_000)
        self.assertGreater(row['measured_audio_kbps'], 0)
        with (self.out/'results.csv').open() as f:
            _, item = csv.DictReader(f)
            self.assertEqual((item['audio_codec'], item['output_height'], item['fps']), ('aac','64','30'))
        page = (self.out/'results.html').read_text()
        self.assertIn('96 × 64', page)
        self.assertIn('AAC 128 kb/s', page)
        prior = self.out
        self.out = self.root/'scaled-replay'
        self.repeat(prior, movie)
        new = json.loads((self.out/'results.json').read_text())
        self.assertEqual(new['settings'], config)
        self.assertEqual(new['results'][1]['population_sha256'], row['population_sha256'])
        for field in ['width', 'height', 'fps', 'audio_kbps']:
            bad = json.loads((prior/'results.json').read_text())
            bad['results'][1][field] = dict(width=64, height=48, fps='24', audio_kbps=192)[field]
            self.out = self.root/'changed-settings'
            with self.subTest(field=field), self.assertRaises(LAB['Problem']):
                scratch = self.root/('invalid-'+field)
                scratch.mkdir()
                (scratch/'results.json').write_text(json.dumps(bad))
                LAB['previous_run'](scratch, [movie])

    def test_interval_to_end_and_replay(self):
        settings = dict(CONFIG, start_seconds=1, seconds='end', variants=[dict(bitrate_kbps=800, preset='fast')])
        self.config.write_text(json.dumps(settings))
        self.cli(self.movie)
        prior = self.out
        self.out = self.root/'interval-repeat'
        self.repeat(prior, self.movie)
        expected = [round(n * 1000000 / 12) for n in range(12)]
        for root in (prior, self.out):
            results = json.loads((root/'results.json').read_text())
            self.assertEqual(results['settings'], settings)
            row = results['results'][0]
            self.assertEqual((row['crf'], row['bitrate_kbps']), (None, 800))
            self.assertEqual((row['start_seconds'], row['seconds']), (1, 'end'))
            report = json.loads((root/row['report']).read_text())
            manifest = json.loads((root/row['manifest']).read_text())
            for side, stream in [('left', manifest['source']), ('right', manifest['variants'][0])]:
                self.assertEqual(row[side+'_count'], 12)
                self.assertEqual(stream['window_pictures'], 12)
                self.assertEqual(stream['window_pts_us'], expected)
                self.assertEqual(report[side+'_timing']['pts_us'], expected)
            self.assertTrue(row['same_window_pts'])
        self.assertEqual(results['comparison']['changes'][0]['status'], 'SAME_POPULATION')
        self.out = self.root/'new-bitrate'
        revised = dict(settings, variants=[dict(settings['variants'][0], bitrate_kbps=400)])
        self.config.write_text(json.dumps(revised))
        self.repeat(prior, '--config', self.config, self.movie)
        changed = json.loads((self.out/'results.json').read_text())
        self.assertEqual(changed['comparison']['settings'], settings)
        self.assertEqual(changed['results'][0]['bitrate_kbps'], 400)
        argv = json.loads((self.out/'S01/manifest.json').read_text())['variants'][0]['encode_argv']
        self.assertEqual(argv[argv.index('-b:v')+1], '400k')

    def test_full_master_and_late_window_keep_fractional_clocks(self):
        # Go past both the old 30-second ceiling and the 10-second stdin default.
        # Start between pictures after an edit and retain the missing timestamp.
        master = self.root / 'fractional.mp4'
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=24000/1001:duration=34',
                        '-vf', "select='not(eq(n,31))',setpts=PTS+2/TB", '-fps_mode', 'passthrough',
                        '-c:v', 'libx264', '-threads', '1', str(master)], check=True, timeout=15)
        prior = None
        for start, seconds, end in [(0, 'end', 34), (1, 12, 13)]:
            settings = dict(CONFIG, start_seconds=start, seconds=seconds, variants=CONFIG['variants'][:1])
            self.config.write_text(json.dumps(settings))
            self.cli(master, *(['--from-run', prior] if prior else []))
            data = json.loads((self.out/'results.json').read_text())
            self.check_file_rate(data['results'][0])
            report = json.loads((self.out/data['results'][0]['report']).read_text())
            ticks = [n*1001 for n in range(816) if start*24000 <= n*1001 < end*24000 and n != 31]
            expected = [((t-ticks[0])*1000000+12000)//24000 for t in ticks]
            for side in ('left', 'right'):
                pts = report[side+'_timing']['pts_us']
                self.assertEqual([p-pts[0] for p in pts], expected)
            if prior:
                self.assertEqual(data['comparison']['changes'][0]['status'], 'DIFFERENT_WINDOW')
            prior = self.out
            self.out = self.root/'late-window'

    def test_clock_cache_and_frame_ceiling(self):
        avc = LAB['avc']
        cache = {}
        first = avc.measure(self.movie, 1, cache=cache)
        self.assertIs(first, avc.measure(self.movie, 1, cache=cache))
        self.assertEqual(avc.measure(self.movie, 1, 1, cache=cache)['window_pictures'], 12)
        self.assertNotEqual(first['sha256'], avc.measure(self.hold, 1, cache=cache)['sha256'])
        with mock.patch.object(avc, 'MAX_PICTURES', 12):
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'shorter interval'):
                avc.measure(self.movie, 'end')

    def test_reuse_then_change_one_setting(self):
        self.cli(self.movie, self.hold)
        prior = self.out
        # Simulate a saved run from before the optional variant and window controls.
        before = json.loads((prior/'results.json').read_text())
        for row in before['results']:
            row.pop('receipt')
            row.pop('codec', None)
            row.pop('pixel_format', None)
            self.assertIsNone(row.pop('bitrate_kbps', None))
            row.pop('measured_file_kbps', None)
            self.assertIsNone(row.pop('max_b_frames', None))
            self.assertEqual(row.pop('start_seconds', 0), 0)
        original = json.dumps(before).encode()
        (prior/'results.json').write_bytes(original)
        self.assertEqual(before['align_argv'], ['framealign', '--sadd', '--duration', '1', '--',
                                                '{master}', '{variant}'])
        command = json.loads((prior/'S01/manifest.json').read_text())['variants'][0]['encode_argv']
        self.assertEqual(command[command.index('-i')+1], '{master}')
        self.assertEqual(command[-1], '{variant}')
        self.assertEqual(command[command.index('-g')+1], '6')
        self.assertNotIn('-bf', command)
        self.out = self.root/'repeat'
        moved = self.root/'renamed.mp4'
        moved.write_bytes(self.movie.read_bytes())
        self.repeat(prior, '--dry-run', moved, self.hold)
        self.assertFalse(self.out.exists())
        self.repeat(prior, moved, self.hold)
        replay = json.loads((self.out/'results.json').read_text())
        self.assertEqual(replay['settings'], CONFIG)
        self.assertTrue(all(row['receipt']['schema'] == 'videobench.encode-check.v1'
                            for row in replay['results']))
        for v in json.loads((self.out/'S01/manifest.json').read_text())['variants']:
            self.assertNotIn('-bf', v['encode_argv'])
        self.assertEqual(replay['comparison']['results_sha256'], hashlib.sha256(original).hexdigest())
        changes = replay['comparison']['changes']
        self.assertEqual(changes[0]['status'], 'SAME_POPULATION')
        self.assertEqual(changes[0]['delta_mean_abs_y'], 0)
        self.assertEqual(changes[0]['delta_bytes'], 0)
        self.assertEqual(changes[0]['delta_matches'], 0)
        self.assertEqual(changes[2]['status'], 'ZERO_MATCHES')
        self.assertIsNone(changes[2]['delta_mean_abs_y'])
        self.assertIn('comparison.csv', (self.out/'results.html').read_text())
        with (self.out/'comparison.csv').open() as handle:
            rows = list(csv.DictReader(handle))
            self.assertEqual(rows[2]['delta_mean_abs_y'], '')
        self.out = self.root/'change'
        revised = json.loads(json.dumps(CONFIG))
        revised['variants'][0]['crf'] = 24
        self.config.write_text(json.dumps(revised))
        self.repeat(prior, '--config', self.config, moved, self.hold)
        changed = json.loads((self.out/'results.json').read_text())
        self.assertEqual(changed['settings'], revised)
        self.assertEqual(changed['comparison']['settings'], CONFIG)
        self.assertEqual(changed['comparison']['changes'][0]['delta_bytes'],
                         changed['results'][0]['variant_bytes'] - before['results'][0]['variant_bytes'])
        self.assertEqual((prior/'results.json').read_bytes(), original)
        for path in self.out.rglob('*.json'):
            self.assertNotIn(str(self.root), path.read_text())
            self.assertNotIn('renamed.mp4', path.read_text())

    def test_reject_wrong_masters_and_incomplete_runs(self):
        self.cli(self.movie, self.hold)
        prior = self.out
        self.out = self.root/'refused'
        self.repeat(prior, self.movie, fail=True)
        self.repeat(prior, self.hold, self.movie, fail=True)
        damaged = self.root/'modified.mp4'
        damaged.write_bytes(self.movie.read_bytes() + b'change')
        self.repeat(prior, damaged, self.hold, fail=True)
        path = prior/'results.json'
        original = path.read_text()
        unsafe = json.loads(original)
        unsafe['settings']['variants'][0]['args'] = ['-i', 'https://example.invalid']
        path.write_text(json.dumps(unsafe))
        self.repeat(prior, self.movie, self.hold, fail=True)
        path.write_text(original)
        path.rename(prior/'results.json.partial')
        self.repeat(prior, self.movie, self.hold, fail=True)
        path.symlink_to(prior/'results.json.partial')
        self.repeat(prior, self.movie, self.hold, fail=True)
        self.assertFalse(self.out.exists())

    def test_same_count_different_pairs_or_clocks(self):
        report = dict(left_timing={'pts_us':[0,100,200]}, right_timing={'pts_us':[0,100,200]},
                      pairs=[[0,0,1],[2,2,7]])
        row = dict(source_id='S01', variant_id='VB01', seconds=1, source_sha256='abc',
                   variant_bytes=32, matched_count=2, mean_abs_y=1, mean_abs_cb=2, mean_abs_cr=3,
                   population_sha256=LAB['population'](report))
        old = {'rows':{('S01','VB01'):row}}
        for change in [dict(pairs=[[0,0,1],[1,1,7]]), dict(right_timing={'pts_us':[0,100,201]})]:
            different = dict(row, population_sha256=LAB['population'](dict(report, **change)))
            comparison = LAB['compare_rows'](old, different)
            self.assertEqual(comparison['status'], 'DIFFERENT_POPULATION')
            self.assertIsNone(comparison['delta_mean_abs_y'])
        self.assertEqual(LAB['compare_rows'](old, dict(row, seconds=2))['status'], 'DIFFERENT_WINDOW')
        shifted = LAB['compare_rows'](old, dict(row, start_seconds=1))
        self.assertEqual(shifted['status'], 'DIFFERENT_WINDOW')
        for key in ('delta_bytes', 'delta_matches', 'delta_mean_abs_y', 'delta_mean_abs_cb', 'delta_mean_abs_cr'):
            self.assertIsNone(shifted[key])
        self.assertEqual(LAB['compare_rows'](old, dict(row, variant_id='VB02'))['status'], 'NEW_SLOT')
        del row['population_sha256']
        self.assertEqual(LAB['compare_rows'](old, row)['status'], 'UNKNOWN_POPULATION')

    def test_invalid_variant_rejected_before_first_encode(self):
        args = argparse.Namespace(sources=[self.movie], out=self.out, config=self.config,
                                  dry_run=False, framealign=BINARY)
        for valid in (dict(crf=0), dict(crf=51), dict(bitrate_kbps=1), dict(bitrate_kbps=1000000)):
            LAB['validate_settings'](dict(CONFIG, variants=[dict(valid, preset='fast')]))
        for fmt in ('yuv420p', 'yuv420p10le', 'yuv422p', 'yuv422p10le', 'yuv444p', 'yuv444p10le'):
            recipe = dict(crf=22, preset='fast', max_gop=48, max_b_frames=0, codec='libx265', pixel_format=fmt)
            self.assertEqual(LAB['avc'].variant(f'22:fast:48:0:libx265:{fmt}'), LAB['avc'].recipe(**recipe))
        invalid = [{}, dict(crf=18, bitrate_kbps=800), dict(crf=None, bitrate_kbps=800)]
        invalid += [dict(crf=22, codec=v) for v in ('copy', 'libx264 -i file', True, None)]
        invalid += [dict(crf=22, pixel_format=v) for v in ('rgb24', 'yuv420p,scale=2:2', False, None)]
        invalid += [dict(bitrate_kbps=v) for v in (False, True, 0, -1, 1000001, 800.0, '800', None)]
        invalid += [dict(crf=40, max_b_frames=v) for v in (False, True, -1, 17, 0.0, '3', None)]
        for bad in invalid:
            with self.subTest(variant=bad), mock.patch.object(LAB['avc'], 'encode') as encode:
                variants = [CONFIG['variants'][0], dict(bad, preset='ultrafast')]
                self.config.write_text(json.dumps(dict(CONFIG, variants=variants)))
                with self.assertRaises((LAB['Problem'], argparse.ArgumentTypeError)):
                    LAB['sweep'](args)
                encode.assert_not_called()
                self.assertFalse(self.out.exists())

    def test_unavailable_format_and_odd_dimensions(self):
        avc = LAB['avc']
        specs = [avc.recipe(crf=20, preset='fast', codec='libx265', pixel_format='yuv422p10le')]
        with mock.patch.object(avc, 'formats_for', return_value=['yuv420p']):
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'does not support yuv422p10le'):
                avc.check_formats(specs)
        with mock.patch.object(avc, 'formats_for', return_value=avc.FORMATS):
            avc.check_formats(specs, dict(width=96, height=65))
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'incompatible'):
                avc.check_formats(specs, dict(width=95, height=64))
            with self.assertRaisesRegex(argparse.ArgumentTypeError, 'incompatible'):
                avc.check_formats([avc.variant('22:fast')], dict(width=96, height=65))
            avc.check_formats([avc.variant('22:fast:::libx264:yuv444p')], dict(width=95, height=65))

    def test_config_and_limits(self):
        for field, values in [('start_seconds', (True, -1, 0.5, '1', None, 2147483648)),
                              ('seconds', (1.0, '1', 'END', None, 2147483648))]:
            for value in values:
                with self.subTest(field=field, value=value), self.assertRaises((LAB['Problem'], argparse.ArgumentTypeError)):
                    LAB['validate_settings'](dict(CONFIG, **{field: value}))
            LAB['validate_settings'](dict(CONFIG, **{field: 2147483647}))
        for bad in [dict(CONFIG, source='x.mp4'), dict(CONFIG, command='ignore'),
                    dict(CONFIG, seconds=True), dict(CONFIG, seconds=0), dict(CONFIG, variants=[]),
                    dict(CONFIG, variants=CONFIG['variants'] * 4),
                    dict(CONFIG, variants=[dict(crf=True, preset='medium')]),
                    dict(CONFIG, variants=[dict(crf=20, preset='fast:60')]),
                    dict(CONFIG, variants=[dict(crf=20, preset='fast', args=[])])]:
            self.config.write_text(json.dumps(bad))
            self.cli('--dry-run', self.movie, fail=True)
        self.config.write_text('{"seconds":1,' + json.dumps(CONFIG)[1:])
        self.cli('--dry-run', self.movie, fail=True)
        self.config.write_text(json.dumps(CONFIG))
        self.cli(*([self.movie]*13), fail=True)
        self.cli('https://example.invalid/input.mp4', fail=True)
        self.assertFalse(self.out.exists())

    def test_source_change_diagnostic(self):
        original_run, original_stat = subprocess.run, Path.stat
        for lab in (False, True):
            for metadata_only in (True, False):
                with self.subTest(lab=lab, metadata_only=metadata_only):
                    out = self.root / f'guard-{lab}-{metadata_only}'
                    source = (self.root / 'private master.mp4').resolve()
                    source.write_bytes(self.movie.read_bytes())
                    encoded = False

                    def after_encode(argv, **kwargs):
                        nonlocal encoded
                        result = original_run(argv, **kwargs)
                        if '-movflags' in argv:
                            encoded = True
                            if not metadata_only:
                                with source.open('ab') as handle:
                                    handle.write(b'changed')
                        return result

                    def stat(path, *args, **kwargs):
                        info = original_stat(path, *args, **kwargs)
                        if metadata_only and encoded and path == source:
                            # Simulate just ctime changing, independent of filesystem precision.
                            return mock.Mock(st_dev=info.st_dev, st_ino=info.st_ino, st_size=info.st_size,
                                             st_mtime_ns=info.st_mtime_ns, st_ctime_ns=info.st_ctime_ns+1)
                        return info

                    args = ([TOOL, '--config', self.config, '--out', out, '--framealign', BINARY, source] if lab
                            else [TOOL.with_name('encode-variants.py'), source, out, '--variant', '22:fast'])
                    output = StringIO()
                    with (mock.patch.object(sys, 'argv', list(map(str, args))),
                          mock.patch('subprocess.run', side_effect=after_encode), mock.patch.object(Path, 'stat', stat),
                          redirect_stderr(output), redirect_stdout(output), self.assertRaises(SystemExit) as exc):
                        runpy.run_path(str(args[0]), run_name='__main__')
                    self.assertTrue(encoded)
                    self.assertEqual(exc.exception.code, 2)
                    self.assertIn('Master file or its metadata changed during encoding', output.getvalue())
                    self.assertIn('retry in a new folder', output.getvalue())
                    self.assertNotIn(source.name, output.getvalue())
                    self.assertNotIn(str(self.root), output.getvalue())
                    self.assertEqual(source.read_bytes() == self.movie.read_bytes(), metadata_only)
                    self.assertFalse(list(out.rglob('manifest.json')))
                    self.assertFalse((out/'results.json').exists())

    def test_low_disk_and_failed_matcher(self):
        args = argparse.Namespace(sources=[self.movie], out=self.out, config=self.config,
                                  dry_run=False, framealign=BINARY)
        with mock.patch('shutil.disk_usage', return_value=argparse.Namespace(free=LAB['FLOOR'])):
            with self.assertRaisesRegex(LAB['Problem'], 'Insufficient'):
                LAB['sweep'](args)
        self.assertFalse(self.out.exists())
        original = subprocess.run

        def fail_alignment(argv, **kwargs):
            if '--sadd' in argv:
                return subprocess.CompletedProcess(argv, 1, stdout=b'{}')
            return original(argv, **kwargs)

        with mock.patch('subprocess.run', side_effect=fail_alignment):
            with self.assertRaisesRegex(LAB['Problem'], 'FrameAlign failed'):
                LAB['sweep'](args)
        self.assertTrue((self.out/'S01/manifest.json').is_file())
        self.assertFalse((self.out/'results.json').exists())
        self.assertFalse((self.out/'results.csv').exists())


if __name__ == '__main__':
    unittest.main()
