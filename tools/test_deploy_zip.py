"""Offline regression tests. Never extract a file or contact a server."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile
from deploy_zip import INDEX, build, check
from verify import FILES, FILE_WRITER, NATIVE_WRITER, NATIVE_MODULES, SITE, stamp_player, verify_inventory


class PublicFiles(unittest.TestCase):
    def test_file_writer_stays_separate(self):
        inventory = set(FILES) | FILE_WRITER.keys() | NATIVE_WRITER.keys()
        verify_inventory(inventory)
        self.assertEqual(len(FILE_WRITER), 16)
        self.assertEqual(len(NATIVE_WRITER), 42)
        self.assertEqual(len(NATIVE_MODULES), 3)
        for name in NATIVE_MODULES:
            with self.subTest(name=name), self.assertRaisesRegex(SystemExit, 'Unexpected or missing'):
                verify_inventory(inventory | {name})
        with patch.dict(NATIVE_WRITER, {'videobench/native-ts/panel.mjs': '0' * 64}):
            with self.assertRaisesRegex(SystemExit, 'Unexpected file writer script'):
                verify_inventory(inventory)
        for name in FILE_WRITER.keys() | NATIVE_WRITER.keys():
            with self.subTest(name=name), self.assertRaisesRegex(SystemExit, 'missing paths'):
                verify_inventory(inventory - {name})
        with self.assertRaisesRegex(SystemExit, 'Unexpected or missing'):
            verify_inventory(inventory | {'videobench/file-ts/pump.wasm'})
        with patch.dict(FILE_WRITER, {'videobench/file-ts/panel.mjs': '0' * 64}):
            with self.assertRaisesRegex(SystemExit, 'Unexpected file writer script'):
                verify_inventory(inventory)
        with patch('verify.FILES', [*FILES, 'videobench/file-ts/panel.mjs']):
            with self.assertRaisesRegex(SystemExit, 'in default player'):
                verify_inventory(inventory)

    def test_revision(self):
        source = (SITE.parent / INDEX).read_bytes()
        revision = '0123abcd' + 'f' * 32
        with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ):
            path = Path(temp) / 'player.zip'
            os.environ['VIDEOBENCH_REVISION'] = 'short'
            with self.assertRaisesRegex(SystemExit, 'full player Git revision'):
                build(path)
            self.assertFalse(path.exists())

            os.environ['VIDEOBENCH_REVISION'] = revision
            build(path)
            with ZipFile(path) as archive:
                self.assertEqual(archive.read(INDEX), stamp_player(source, revision))
                self.assertIn(b'+0123abcd', archive.read(INDEX))
                for name in archive.namelist():
                    if name != INDEX:
                        self.assertEqual(archive.read(name), (SITE.parent / name).read_bytes())
            self.assertEqual((SITE.parent / INDEX).read_bytes(), source)
            os.environ['VIDEOBENCH_REVISION'] = 'f' * 40
            with self.assertRaisesRegex(SystemExit, 'Not the tested build'):
                check(path)
            del os.environ['VIDEOBENCH_REVISION']
            with self.assertRaisesRegex(SystemExit, 'Not the tested build'):
                check(path)

            plain = Path(temp) / 'unstamped.zip'
            build(plain)
            with ZipFile(plain) as archive:
                self.assertEqual(archive.read(INDEX), source)
            os.environ['VIDEOBENCH_REVISION'] = revision
            with self.assertRaisesRegex(SystemExit, 'Not the tested build'):
                check(plain)

    def test_packaging(self):
        with tempfile.TemporaryDirectory() as temp:
            good = Path(temp) / 'player.zip'
            bad = Path(temp) / 'unsafe.zip'
            build(good)
            with ZipFile(good) as z:
                self.assertEqual(z.namelist()[-2:], ['lab/videobench/tools.html', 'lab/videobench/index.html'])
                self.assertIn('lab/videobench/result-store.js', z.namelist())
                self.assertFalse(any('/file-ts/' in name for name in z.namelist()))
                self.assertNotIn(b'videobench-file-ts', z.read(INDEX))
                self.assertFalse(any('/native-ts/' in name for name in z.namelist()))
                self.assertNotIn(b'videobench-native-ts', z.read(INDEX))
                self.assertIn('lab/videobench/experiment.js', z.namelist())
                for suffix in ('js', 'css'):
                    self.assertIn('lab/videobench/tools.' + suffix, z.namelist())
                for mutation in ('private', 'link', 'content', 'path', 'missing', 'missing-tools', 'missing-store'):
                    with self.subTest(mutation=mutation):
                        with ZipFile(bad, 'w') as out:
                            for original in z.infolist():
                                from copy import copy
                                item = copy(original)
                                data = z.read(original)
                                if mutation == 'missing-tools' and item.filename.endswith('/tools.html'):
                                    continue
                                if mutation == 'missing-store' and item.filename.endswith('/result-store.js'):
                                    continue
                                if item.filename.endswith('/index.html'):
                                    if mutation == 'private':
                                        item.external_attr = 0o100600 << 16
                                    if mutation == 'link':
                                        item.external_attr = 0o120644 << 16
                                    if mutation == 'content':
                                        data = b'x' + data[1:]
                                    if mutation == 'path':
                                        item.filename = 'lab/../index.html'
                                    if mutation == 'missing':
                                        continue
                                out.writestr(item, data)
                        with self.assertRaises(SystemExit):
                            check(bad)


if __name__ == '__main__':
    unittest.main()
