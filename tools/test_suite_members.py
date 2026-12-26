import json
from pathlib import Path
import unittest
from unittest.mock import patch
import subprocess
import sys
from suite_members import release_stage, repositories
from suite import check_tag, promote_latest


class SuiteMembers(unittest.TestCase):
    def test_isolated_entrypoints(self):
        for name in ('suite.py', 'release_sync.py'):
            subprocess.run([sys.executable, '-IB', Path(__file__).with_name(name), '--help'],
                           check=True, stdout=subprocess.PIPE, timeout=10)

    def test_released_manifest(self):
        spec = json.loads((Path(__file__).resolve().parents[1]/'suite.json').read_text())
        self.assertEqual({k: 'groovybits/' + v for k, v in repositories(spec['version']).items()},
                         {k: v['source'] for k, v in spec['components'].items()})

    def test_display(self):
        tool = Path(__file__).with_name('suite.py')
        lines = subprocess.check_output([sys.executable, '-IB', tool, '--list'], text=True).splitlines()
        spec = json.loads((tool.parents[1] / 'suite.json').read_text())
        self.assertEqual(len(lines), 5)
        self.assertIn(spec['version'], lines[0])
        for line, key, name in zip(lines[1:], ('videobench','gallery','core','filter'),
                                   ('VideoBench','TapeDeck','FrameAlign','FFmpeg PHAlign')):
            entry = spec['components'][key]
            self.assertEqual(line.split('  '), [name, entry.get('version',spec['version']),
                                                 entry['source'], entry['revision']])

    def test_boundary(self):
        with self.assertRaisesRegex(ValueError, 'original tag'):
            repositories('0.2.0-beta.7')
        for version in ('0.2.0-beta.8', '0.2.0-beta.8.1', '0.2.0-beta.14', '0.2.0-rc.1', '0.2.0'):
            self.assertEqual(set(repositories(version)), {'core', 'filter', 'gallery', 'videobench'})

    @patch('suite.git')
    def test_release_branches(self, git):
        spec = {'tag': 'suite-v0.7.3', 'version': '0.7.3', 'stage': 'stable'}
        for branch in ('main', 'release/0.7'):
            git.return_value = 'refs/remotes/origin/' + branch
            check_tag(spec, spec['tag'])
            self.assertIn('--contains', git.call_args.args)
            self.assertIn('HEAD', git.call_args.args)
        for branch in ('release/0.70', 'release/0.8', 'topic/example'):
            git.return_value = 'refs/remotes/origin/' + branch
            with self.assertRaises(SystemExit):
                check_tag(spec, spec['tag'])
        git.return_value = 'refs/remotes/origin/main'
        with self.assertRaises(SystemExit):
            check_tag(spec, 'suite-v0.7.4')
        with self.assertRaises(SystemExit):
            check_tag({**spec, 'version': '0.7.4'}, spec['tag'])
        with self.assertRaises(SystemExit):
            check_tag({**spec, 'stage': 'rc'}, spec['tag'])

    def test_latest_stays_on_newest_stable(self):
        self.assertTrue(promote_latest('0.10.0', 'suite-v0.9.9'))
        self.assertTrue(promote_latest('0.7.10', 'suite-v0.7.9'))
        for candidate in ('0.6.20', '0.7.1', '0.7.2', '0.8.0-rc.1'):
            self.assertFalse(promote_latest(candidate, 'suite-v0.7.2'))
        for unknown in ('', 'other', 'suite-v0.7.0-rc.1'):
            with self.assertRaises(SystemExit):
                promote_latest('0.7.2', unknown)

    def test_native_tapedeck(self):
        self.assertEqual(repositories("0.2.0")["gallery"], "hls-video-gallery")
        for version in ("0.2.3", "0.3.0", "0.4.0", "0.5.0", "0.6.0", "0.7.0", "0.8.0", "0.9.0", "1.0.0", "1.1.0"):
            self.assertEqual(repositories(version)["gallery"], "tapedeck")

    def test_numbered_release_only(self):
        for version, stage in [('0.2.0-beta.15','beta'), ('0.2.0-beta.16','beta'),
                               ('0.2.0-alpha.1','alpha'), ('0.2.0-rc.1','rc'), ('0.2.0','stable')]:
            self.assertEqual(release_stage(version),stage)
        for bad in ('0.2.0-beta.15.1', '0.2.0-beta.8.01','0.2.0-beta.8.0','0.2.0-beta.8.1.2',
                    '0.2.0-rc.1.2','0.2.0-beta.8.1/other','0.2.0-beta.8.'):
            self.assertIsNone(release_stage(bad))


if __name__ == '__main__':
    unittest.main()
