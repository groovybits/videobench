import json
from pathlib import Path
import unittest
import subprocess
import sys
from suite_members import release_stage, repositories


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

    def test_native_tapedeck(self):
        self.assertEqual(repositories("0.2.0")["gallery"], "hls-video-gallery")
        for version in ("0.2.3", "0.3.0", "0.4.0", "0.5.0", "0.6.0", "0.7.0"):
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
