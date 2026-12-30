"""Exercise version checks and patch increments in disposable copies of the release files."""
import json
import re
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import bump_player as tool


class VersionChecks(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        for name in (*tool.FILES, 'tools/bump_player.py', 'tools/verify.py', 'tools/suite_members.py'):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(tool.ROOT / name, path)
        self.files = self.snapshot()
        self.suite = json.loads(self.files['suite.json'])
        self.version = self.suite['version']

    def snapshot(self):
        return {name: (self.root / name).read_text() for name in tool.FILES}

    def cli(self, *args):
        return subprocess.run([sys.executable, '-IB', 'tools/bump_player.py', *args], cwd=self.root,
                              text=True, capture_output=True, timeout=15)

    def test_check_is_read_only(self):
        times = [(self.root / name).stat().st_mtime_ns for name in tool.FILES]
        result = self.cli('--check')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(self.version, result.stdout)
        self.assertEqual(self.snapshot(), self.files)
        self.assertEqual(times, [(self.root / name).stat().st_mtime_ns for name in tool.FILES])
        (self.root / tool.NOTES).write_text('# Wrong release\n')
        wrong = self.snapshot()
        result = self.cli('--check')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(tool.NOTES, result.stderr)
        self.assertEqual(self.snapshot(), wrong)

    def test_patch_keeps_companions_and_rollback(self):
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        current = self.snapshot()
        prefix, patch = self.version.rsplit('.', 1)
        new = prefix + '.' + str(int(patch) + 1)
        self.suite.update(version=new, tag='suite-v' + new, release=tool.REPO + '/releases/tag/suite-v' + new)
        self.suite['components']['videobench']['revision'] = self.suite['tag']
        self.assertEqual(json.loads(current['suite.json']), self.suite)
        self.assertEqual(json.loads(current['package.json']), dict(json.loads(self.files['package.json']), version=new))
        for name in (tool.HOME, tool.NOTES, tool.COMPOSE, tool.JS):
            self.assertEqual(current[name].count(tool.IMAGE + new), 2 if name == tool.HOME else 1)
        for name in (tool.INDEX, tool.TOOLS, tool.NOTES, tool.HOME):
            self.assertIn('suite-v' + new, current[name])
            # An SVG path can contain a release number as coordinates (e.g. 1.8.8).
            # Compare all bytes, substituting only outside SVG artwork.
            parts = re.split(r'(<svg\b.*?</svg>)', self.files[name], flags=re.DOTALL)
            expected = ''.join(part if i % 2 else part.replace(self.version, new)
                               for i, part in enumerate(parts))
            self.assertEqual(current[name], expected)
        self.assertIn('data-player-build="' + new + '"', current[tool.INDEX])
        self.assertIn('VideoBench-' + new + '.zip', current[tool.NOTES])
        self.assertIn('VideoBench-' + new + '.zip', current[tool.HOME])
        result = self.cli('--check')
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_inconsistent_version_never_writes(self):
        v, tag = self.version, self.suite['tag']
        cases = [
            (tool.NOTES, '/blob/' + tag + '/PLAYER.md#full-file'),
            ('suite.json', '"tag": "' + tag), ('suite.json', '"revision": "' + tag),
            ('suite.json', self.suite['release']), ('suite.json', '"stage": "stable"'),
            ('package.json', '"version": "' + v), (tool.INDEX, 'data-player-build="' + v),
            (tool.INDEX, '>' + v + '</a>'), (tool.INDEX, self.suite['release']),
            (tool.INDEX, '"softwareVersion":"' + v), (tool.TOOLS, '"softwareVersion":"' + v),
            (tool.TOOLS, tag + '/compose.registry.yaml'), (tool.TOOLS, tag + '/HOME.md'),
            (tool.TOOLS, tag + '/EXPERIMENTS.md'), (tool.COMPOSE, tool.IMAGE + v), (tool.JS, tool.IMAGE + v),
            (tool.HOME, tag + '/compose.registry.yaml'), (tool.HOME, 'VideoBench-' + v + '.zip'),
            (tool.HOME, tool.IMAGE + v), (tool.HOME, '[' + v + ' image]'),
            (tool.NOTES, '# ' + self.suite['suite'] + ' ' + v), (tool.NOTES, tag + '/suite.json'),
            (tool.NOTES, tool.IMAGE + v), (tool.NOTES, tag + '/VideoBench-' + v + '.zip')]
        for name, pin in cases:
            with self.subTest(file=name, pin=pin):
                self.assertIn(pin, self.files[name])
                path = self.root / name
                changed = pin.replace(v, v + '0') if v in pin else pin.replace('stable', 'beta')
                path.write_text(self.files[name].replace(pin, changed, 1))
                wrong = self.snapshot()
                for check in (True, False):
                    with self.assertRaises((SystemExit, ValueError)):
                        tool.bump(self.root, check=check)
                    self.assertEqual(self.snapshot(), wrong)
                path.write_text(self.files[name])

    def test_failed_write_restores_originals(self):
        replace = Path.replace

        def fail_once(path, dest):
            if dest.name == 'tools.js' and 'backup' not in path.name:
                raise OSError('blocked write')
            return replace(path, dest)

        with patch.object(Path, 'replace', fail_once), self.assertRaisesRegex(OSError, 'blocked write'):
            tool.bump(self.root)
        self.assertEqual(self.snapshot(), self.files)

    def test_duplicate_or_stamped_inputs(self):
        for name, extra in (('package.json', '"version":"0.0.0",'),
                            (tool.COMPOSE, '    image: ' + tool.IMAGE + '0.0.0'),
                            (tool.INDEX, 'data-player-build="' + self.version + '+abcd1234"')):
            with self.subTest(file=name):
                data = self.files[name]
                if name == 'package.json':
                    data = data.replace('{', '{' + extra, 1)
                elif name == tool.INDEX:
                    data = data.replace('data-player-build="' + self.version + '"', extra)
                else:
                    data += '\n' + extra + '\n'
                (self.root / name).write_text(data)
                with self.assertRaises(SystemExit):
                    tool.bump(self.root)
                (self.root / name).write_text(self.files[name])


if __name__ == '__main__':
    unittest.main()
