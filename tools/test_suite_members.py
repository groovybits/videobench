import json
from pathlib import Path
import unittest
from suite_members import repositories


class SuiteMembers(unittest.TestCase):
    def test_released_manifest(self):
        spec = json.loads((Path(__file__).resolve().parents[1]/'suite.json').read_text())
        self.assertEqual({k: 'groovybits/' + v for k, v in repositories(spec['version']).items()},
                         {k: v['source'] for k, v in spec['components'].items()})

    def test_boundary(self):
        self.assertIn('rog', repositories('0.2.0-beta.7'))
        for version in ('0.2.0-beta.8', '0.2.0-beta.14', '0.2.0-rc.1', '0.2.0'):
            self.assertEqual(set(repositories(version)), {'core', 'filter', 'gallery', 'videobench'})
