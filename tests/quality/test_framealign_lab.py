#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Set FRAMEALIGN_BIN to the trusted standalone executable under test."""
import argparse
import csv
import json
import os
from pathlib import Path
import runpy
import subprocess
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
        self.cli('--dry-run', self.movie, self.hold)
        self.assertFalse(self.out.exists())
        p = self.cli(self.movie, self.hold)
        self.assertIn('ZERO_MATCHES', p.stdout)
        results = json.loads((self.out/'results.json').read_text())
        self.assertEqual(results['settings'], CONFIG)
        self.assertEqual(results['schema'], 'videobench.results.v1')
        self.assertTrue(results['sadd'])
        page = (self.out/'results.html').read_text()
        self.assertNotIn('<script', page)
        self.assertIn('zero matches',page)
        self.assertNotIn('local source',page)
        self.assertIn('settings.json',page)
        with (self.out/'results.csv').open() as handle:
            table = list(csv.DictReader(handle))
        self.assertEqual(len(table), 4)
        self.assertEqual(len(results['results']), 4)
        for row, csv_row in zip(results['results'], table):
            self.assertEqual(csv_row['matched_count'], str(row['matched_count']))
            report = json.loads((self.out/row['report']).read_text())
            manifest = json.loads((self.out/row['manifest']).read_text())
            variant = next(v for v in manifest['variants'] if v['id'] == row['variant_id'])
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

    def test_config_and_limits(self):
        for bad in [dict(CONFIG, source='x.mp4'), dict(CONFIG, command='ignore'),
                    dict(CONFIG, seconds=True), dict(CONFIG, seconds=31), dict(CONFIG, variants=[]),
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
