"""Check the four source release files against a reviewed Git commit, without extracting the ZIP."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import sys
from zipfile import BadZipFile, ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from suite import check_browser
    from suite_members import component_tags, release_stage, repositories
finally:
    sys.path.pop(0)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def check_pins(spec):
    version = spec["version"]
    stage = release_stage(version)
    require(stage and spec["tag"] == "suite-v" + version, "invalid suite version or tag")
    require(stage == spec["stage"], "invalid suite stage")
    require(spec["release"] == "https://github.com/groovybits/videobench/releases/tag/" + spec["tag"],
            "wrong release URL")
    components = spec["components"]
    require(set(components) == set(repositories(version)), "release components differ from the coordinated set")
    component_tags(spec)
    for key, repo in repositories(spec["version"]).items():
        c = components[key]
        require(c["source"] == "groovybits/" + repo, "unexpected source for " + key)
        require(c["revision"] == spec["tag"] if key == "videobench" else re.fullmatch('[0-9a-f]{40}', c["revision"]),
                "invalid revision for " + key)
        if key in ("core", "filter"):
            require(c["crate"] == repo and re.fullmatch(r"\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?", c["version"]),
                    "invalid crate for " + key)
    check_browser(spec)


def check_archive(path, revision, tree):
    # Compare Git blob IDs, not ZIP compression, timestamps or a second local checkout.
    expected = {'videobench/': ('040000', None, 0)}
    for row in tree.split(b'\0')[:-1]:
        meta, name = row.decode().split('\t', 1)
        mode, kind, oid, length = meta.split()
        require(mode in ('040000', '100644', '100755'), 'Unsupported Git mode for ' + name)
        directory = kind == 'tree'
        expected['videobench/' + name + ('/' if directory else '')] = (mode, oid, 0 if directory else int(length))

    with ZipFile(path) as archive:
        require(archive.comment == revision.encode(), 'Wrong source ZIP revision')
        names = archive.namelist()
        require(len(names) == len(expected) and set(names) == expected.keys(),
                'Missing, duplicate or unexpected source ZIP entry')
        for entry in archive.infolist():
            name = entry.filename
            mode, oid, length = expected[name]
            require(entry.orig_filename == name and entry.file_size == length, 'Wrong ZIP name or size for ' + name)
            permissions = entry.external_attr >> 16
            if entry.is_dir():
                require(not permissions or stat.S_ISDIR(permissions), 'Wrong ZIP directory mode for ' + name)
                continue
            # Git stores regular non-executable files with no Unix mode on some versions.
            require((not permissions or stat.S_ISREG(permissions)) and
                    bool(permissions & 0o111) == (mode == '100755'), 'Wrong ZIP mode for ' + name)
            blob = hashlib.sha1(f'blob {length}\0'.encode(), usedforsecurity=False)
            with archive.open(entry) as member:
                while chunk := member.read(1024 * 1024):
                    blob.update(chunk)
            require(blob.hexdigest() == oid, 'Wrong source ZIP contents for ' + name)


def check_assets(source, revision, directory):
    require(re.fullmatch('[0-9a-f]{40}', revision), 'Supply a full Git commit ID')

    def git(*args):
        return subprocess.check_output(['git', '-C', source, '--no-replace-objects', *args],
                                       stdin=subprocess.DEVNULL, timeout=45)

    require(git('cat-file', '-t', revision) == b'commit\n', 'Expected a Git commit')
    for name in ('suite.json', 'compose.registry.yaml'):
        require((directory / name).read_bytes() == git('show', revision + ':' + name),
                name + ' differs from reviewed commit')
    spec = json.loads((directory / 'suite.json').read_bytes())
    check_pins(spec)
    filters = spec['components']['filter']
    require(spec['test_support'] == {'ph': {'source': filters['source'], 'revision': filters['revision'],
                                           'path': 'crate-test'}}, 'Filter test support differs from the release pin')
    version = spec['version']
    compose = (directory / 'compose.registry.yaml').read_text()
    images = re.findall(r'^[ \t]*image:[ \t]*(.*)$', compose, re.MULTILINE)
    require(images == ['ghcr.io/groovybits/videobench:' + version], 'Wrong Compose image pin')

    package = 'VideoBench-' + version + '.zip'
    sums = {}
    for line in (directory / 'SHA256SUMS').read_text(encoding='ascii').splitlines():
        match = re.fullmatch(r'([a-f0-9]{64}) [ *]([A-Za-z0-9._-]+)', line)
        require(match and match[2] not in sums, 'Malformed or duplicate checksum')
        sums[match[2]] = match[1]
    require(sums.keys() == {package, 'suite.json', 'compose.registry.yaml'}, 'Wrong SHA256SUMS file list')
    for name, expected in sums.items():
        with (directory / name).open('rb') as stream:
            require(hashlib.file_digest(stream, 'sha256').hexdigest() == expected, 'Checksum mismatch for ' + name)
    check_archive(directory / package, revision, git('ls-tree', '-zrlt', '--full-tree', revision))
    return {**sums, 'SHA256SUMS': hashlib.sha256((directory / 'SHA256SUMS').read_bytes()).hexdigest()}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=Path(__file__).resolve().parents[1],
                        help='Git repository containing the reviewed commit')
    parser.add_argument('--revision', required=True, help='full reviewed commit ID')
    parser.add_argument('directory', type=Path, help='directory with source ZIP, suite.json, Compose and SHA256SUMS')
    args = parser.parse_args()
    try:
        result = check_assets(args.source, args.revision, args.directory)
    except (OSError, ValueError, KeyError, TypeError, BadZipFile, subprocess.SubprocessError) as exc:
        sys.exit('Source release check failed: ' + str(exc))
    print('Verified source files against', args.revision)
    for name, value in result.items():
        print(value, name)
