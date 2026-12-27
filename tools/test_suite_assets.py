"""Build a miniature release with real Git archives. No remote repositories or credentials."""
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from suite_assets import check_assets


class SourceRelease(unittest.TestCase):
    def git(self, *args):
        return subprocess.check_output(['git', '-C', self.repo, *args], text=True).strip()

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.downloads = Path(folder.name)
        self.repo = self.downloads / 'repo'
        self.repo.mkdir()
        self.git('init', '--quiet', '--object-format=sha1')
        self.git('config', 'user.name', 'Release test')
        self.git('config', 'user.email', 'release@example.invalid')
        self.git('config', 'commit.gpgsign', 'false')
        self.git('config', 'core.hooksPath', '/dev/null')
        self.git('config', 'core.autocrlf', 'false')
        self.spec = json.loads((Path(__file__).resolve().parents[1] / 'suite.json').read_bytes())
        core = self.spec['components']['core']
        self.spec['browser_matcher'] = {key: core[key] for key in ('source', 'revision', 'version')}
        self.zip = self.downloads / ('VideoBench-' + self.spec['version'] + '.zip')
        self.sums = self.downloads / 'SHA256SUMS'
        self.files = [self.zip, self.downloads / 'suite.json', self.downloads / 'compose.registry.yaml']
        self.compose = 'services:\n  videobench:\n    image: ghcr.io/groovybits/videobench:' + self.spec['version'] + '\n'
        (self.repo / 'tools').mkdir()
        (self.repo / 'tools/start').write_bytes(b'first')
        self.prepare()

    def prepare(self):
        self.files[1].write_text(json.dumps(self.spec))
        self.files[2].write_text(self.compose)
        for path in self.files[1:]:
            (self.repo / path.name).write_bytes(path.read_bytes())
        self.git('add', '.')
        self.git('update-index', '--chmod=+x', 'tools/start')
        self.git('commit', '-qm', 'Fixture')
        self.revision = self.git('rev-parse', 'HEAD')
        self.git('archive', '--format=zip', '--prefix=videobench/', '-o', self.zip, self.revision)
        self.checksums()

    def checksums(self):
        self.sums.write_text(''.join(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n'
                                     for path in self.files))

    def verify(self):
        return check_assets(self.repo, self.revision, self.downloads)

    def test_reviewed_revision_only(self):
        (self.repo / 'tools/start').write_bytes(b'other')
        self.git('commit', '-qam', 'Later revision')
        self.assertEqual(self.verify(), {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                                         for p in [*self.files, self.sums]})
        self.revision = self.git('rev-parse', 'HEAD')
        with self.assertRaisesRegex(ValueError, 'Wrong source ZIP revision'):
            self.verify()

    def test_replaced_files_with_recomputed_checksums(self):
        for path in self.files[1:]:
            original = path.read_bytes()
            path.write_bytes(original + b'\n')
            self.checksums()
            with self.subTest(file=path.name), self.assertRaisesRegex(ValueError, 'differs from reviewed commit'):
                self.verify()
            path.write_bytes(original)

    def test_source_contents(self):
        with ZipFile(self.zip) as src:
            files = [(info, src.read(info)) for info in src.infolist()]
        for info, _ in files:
            if not info.external_attr:
                info.external_attr = 0o100644 << 16
        for change, error in [('contents', 'ZIP contents for videobench/tools/start'),
                              ('mode', 'ZIP mode for videobench/tools/start'),
                              ('missing', 'unexpected source ZIP entry'), ('extra', 'unexpected source ZIP entry')]:
            with ZipFile(self.zip, 'w') as dst:
                dst.comment = self.revision.encode()
                for info, data in files:
                    if info.filename == 'videobench/tools/start':
                        if change == 'contents':
                            data = b'other'
                        elif change == 'mode':
                            dst.writestr(info.filename, data)
                            continue
                        elif change == 'missing':
                            continue
                    dst.writestr(info, data)
                if change == 'extra':
                    dst.writestr('videobench/extra', b'new')
            self.checksums()
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, error):
                self.verify()

    def test_checksums(self):
        original = self.sums.read_text()
        for changed in (original + original, 'invalid', original.splitlines()[0], '0' * 64 + original[64:]):
            self.sums.write_text(changed)
            with self.subTest(sums=changed), self.assertRaisesRegex(ValueError, 'checksum|Checksum|SHA256SUMS'):
                self.verify()

    def test_stale_image(self):
        self.compose = self.compose.rstrip() + '1\n'
        self.prepare()
        with self.assertRaisesRegex(ValueError, 'Compose image'):
            self.verify()

    def test_unreleased_component_version(self):
        self.spec['components']['gallery']['version'] = '999.0.0'
        self.prepare()
        with self.assertRaisesRegex(ValueError, 'newer than suite.*gallery'):
            self.verify()

    def test_stale_filter_test_pin(self):
        self.spec['test_support']['ph']['revision'] = '0' * 40
        self.prepare()
        with self.assertRaisesRegex(ValueError, 'Filter test support'):
            self.verify()


if __name__ == '__main__':
    unittest.main()
