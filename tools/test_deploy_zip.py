"""Offline regression tests. Never extract a file or contact a server."""
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile
from deploy_zip import build, check


class PublicFiles(unittest.TestCase):
    def test_packaging(self):
        with tempfile.TemporaryDirectory() as temp:
            good = Path(temp) / 'player.zip'
            bad = Path(temp) / 'unsafe.zip'
            build(good)
            with ZipFile(good) as z:
                self.assertEqual(z.namelist()[-2:], ['lab/videobench/tools.html', 'lab/videobench/index.html'])
                self.assertIn('lab/videobench/result-store.js', z.namelist())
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
