# SPDX-License-Identifier: LGPL-2.1-or-later
"""python3 -IB tests/queue/delivery_sources.py · temporary generated video only."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch

TOOLS = Path(__file__).resolve().parents[2] / 'tools'
collect = runpy.run_path(str(TOOLS / 'delivery_sources.py'))['collect']


def cli(script, *args):
    subprocess.run([sys.executable, '-IB', TOOLS / script, *args], check=True,
                   stdout=subprocess.DEVNULL, timeout=60)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Sources(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.base = Path(tmp.name)
        cls.master = cls.base / 'master.mp4'
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                        'testsrc2=size=96x64:rate=12:duration=2.5', '-c:v', 'libx264',
                        '-threads', '1', '-n', cls.master], timeout=15, check=True)
        args = ['--variant', '120k:veryfast:12:0']
        for i in range(5):
            args.extend(['--variant', f'{18 + 2*i}:fast'])
        cli('encode-variants.py', cls.master, cls.base / 'sweep', '--start-seconds', '1',
            '--seconds', 'end', *args)
        recipe = cls.base / 'recipe.json'
        recipe.write_text(json.dumps(dict(schema='videobench.sweep.v1', start_seconds=1, seconds=1,
                                          variants=[dict(crf=crf, preset='fast') for crf in (18, 24)])))
        queue = cls.base / 'queue'
        cli('variant-queue.py', 'init', queue, cls.master, recipe)
        cli('variant-queue.py', 'worker', queue, '--once')
        shutil.copytree(queue, cls.base / 'partial')
        cli('variant-queue.py', 'worker', queue)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def copy(self, kind):
        return shutil.copytree(self.base / kind, self.root / kind)

    def test_read_only_inputs_and_requested_interval(self):
        for kind, count, duration in [('sweep', 6, 1_500_000), ('queue', 2, 1_000_000)]:
            folder = self.copy(kind)
            files = [p for p in folder.rglob('*') if p.is_file()]
            for path in [*folder.rglob('*'), folder]:
                self.addCleanup(path.chmod, path.stat().st_mode)
                path.chmod(0o500 if path.is_dir() else 0o400)
            before = {p: p.stat().st_ctime_ns for p in files}
            rows = collect(kind, folder)
            self.assertEqual(len(rows), count)
            for i, row in enumerate(rows, 1):
                path = row['path']
                self.assertTrue(path.is_absolute() and path.is_relative_to(folder.resolve()))
                self.assertEqual(row, dict(id=f'VB{i:02d}', path=path, sha256=sha(path),
                                           bytes=path.stat().st_size, source_sha256=sha(self.master),
                                           start_us=1_000_000, duration_us=duration))
            self.assertEqual(before, {p: p.stat().st_ctime_ns for p in folder.rglob('*') if p.is_file()})

    def test_unfinished_queue(self):
        with self.assertRaises(ValueError):
            collect('queue', self.base / 'partial')

    def test_invalid_sweep_metadata(self):
        folder = self.copy('sweep')
        path = folder / 'manifest.json'
        original = path.read_bytes()
        for change in [
            lambda r: r.update(schema='other'), lambda r: r.update(seconds=1),
            lambda r: r['source'].update(sha256='invalid'), lambda r: r.update(variants=[]),
            lambda r: r['variants'].append(r['variants'][0]), lambda r: r['variants'].reverse(),
            lambda r: r['variants'].pop(), lambda r: r['source'].update(window_pictures=0),
            lambda r: r['variants'][0].update(file='../master.mp4'),
            lambda r: r['variants'][0].update(file=r['variants'][1]['file']),
            lambda r: r['variants'][0].update(bytes=True),
            lambda r: r['variants'][0].update(receipt={}),
            lambda r: r['variants'][0].update(preset='medium'),
        ]:
            record = json.loads(original)
            change(record)
            path.write_text(json.dumps(record))
            with self.assertRaises(ValueError):
                collect('sweep', folder)
        path.write_bytes(b'{"start_seconds":1,' + original[1:])
        with self.assertRaises(ValueError):
            collect('sweep', folder)
        path.unlink()
        with self.assertRaises(ValueError):
            collect('sweep', folder)

    def test_changed_mp4_bytes(self):
        for kind in ('sweep', 'queue'):
            folder = self.copy(kind)
            movie = next(folder.rglob('VB01*.mp4'))
            original = movie.read_bytes()
            movie.write_bytes(original[:-1] + bytes([original[-1] ^ 1]))
            with self.assertRaises(ValueError):
                collect(kind, folder)

    def test_changed_queue_master(self):
        folder = self.copy('queue')
        (folder / 'master.mp4').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            collect('queue', folder)

    def test_inconsistent_job(self):
        folder = self.copy('queue')
        with closing(sqlite3.connect(folder / 'queue.sqlite3')) as db, db:
            db.execute("UPDATE jobs SET stage='publishing' WHERE id='VB02'")
        with self.assertRaises(ValueError):
            collect('queue', folder)

    def test_reject_links_and_nonfiles_before_queue_verification(self):
        folder = self.copy('queue')
        alias = self.root / 'alias'
        alias.symlink_to(folder)
        with patch.object(subprocess, 'run', side_effect=AssertionError('unexpected queue read')):
            with self.assertRaises(ValueError):
                collect('queue', alias)
            for name in ['queue.sqlite3', 'master.mp4', 'VB01', 'VB02/manifest.json', 'VB02/VB02.mp4']:
                original = folder / name
                moved = original.rename(self.root / 'moved')
                original.symlink_to(moved)
                with self.assertRaises(ValueError):
                    collect('queue', folder)
                original.unlink()
                moved.rename(original)
            os.mkfifo(folder / 'queue.sqlite3-journal')
            with self.assertRaises(ValueError):
                collect('queue', folder)

    def test_reject_sweep_aliases_and_parent_directory(self):
        folder = self.copy('sweep')
        with self.assertRaises(ValueError):
            collect('sweep', self.root)
        movie = next(folder.glob('VB01*.mp4'))
        os.link(movie, self.root / 'hardlink')
        with self.assertRaises(ValueError):
            collect('sweep', folder)
        movie.unlink()
        os.mkfifo(movie)
        with self.assertRaises(ValueError):
            collect('sweep', folder)


if __name__ == '__main__':
    unittest.main()
