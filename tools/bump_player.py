"""Check a stable source release or increment its patch version before committing."""
import argparse
import json
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from suite_members import component_tags, release_stage
    from verify import ROOT, player_version, require, stamp_player
finally:
    sys.path.pop(0)


INDEX = 'lab/videobench/index.html'
TOOLS = 'lab/videobench/tools.html'
JS = 'lab/videobench/tools.js'
HOME = 'HOME.md'
NOTES = 'RELEASE-NOTES.md'
COMPOSE = 'compose.registry.yaml'
FILES = ('suite.json', 'package.json', INDEX, TOOLS, JS, COMPOSE, HOME, NOTES)
REPO = 'https://github.com/groovybits/videobench'
RAW = 'https://raw.githubusercontent.com/groovybits/videobench'
IMAGE = 'ghcr.io/groovybits/videobench:'


def unique_keys(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), 'Duplicate JSON keys in version metadata')
    return result


def prepare(files):
    """Validate all current pins before returning edits. Keep unrelated versions intact."""
    suite, package = (json.loads(files[name], object_pairs_hook=unique_keys)
                      for name in ('suite.json', 'package.json'))
    old = suite['version']
    require(release_stage(old) == suite['stage'] == 'stable', 'Expected a stable suite version')
    component_tags(suite)
    tag = 'suite-v' + old
    release = REPO + '/releases/tag/' + tag
    player = suite['components']['videobench']
    require(suite['release'] == release and player['source'] == 'groovybits/videobench'
            and player['revision'] == tag, 'Check suite.json release URL and VideoBench revision')
    require(package['version'] == old, 'Check package.json version')
    require(player_version(files[INDEX].encode()) == old, 'Player build differs from suite.json')

    prefix, patch = old.rsplit('.', 1)
    new = prefix + '.' + str(int(patch) + 1)
    suite.update(version=new, tag='suite-v' + new, release=REPO + '/releases/tag/suite-v' + new)
    player['revision'] = suite['tag']
    package['version'] = new
    result = files.copy()
    for name, data in (('suite.json', suite), ('package.json', package)):
        result[name] = json.dumps(data, ensure_ascii=False, indent=2) + '\n'

    def pin(name, pattern, expected):
        """Only rewrite the captured pin, never the surrounding text."""
        matches = list(re.finditer(pattern, result[name], re.MULTILINE))
        require(len(matches) == 1 and matches[0][1] == expected,
                f'{name}: expected one {expected} in {pattern}')
        start, end = matches[0].span(1)
        result[name] = result[name][:start] + expected.replace(old, new) + result[name][end:]

    for name in (INDEX, TOOLS):
        pin(name, r'"softwareVersion":"([^"]*)"', old)
    pin(INDEX, r'data-player-build="([^"]*)"', old)
    pin(INDEX, r'(<a id="player-version" [^>]*>[^<]*</a>)',
        f'<a id="player-version" href="{release}" title="View the {old} suite download">{old}</a>')
    stamp_player(result[INDEX].encode(), '0' * 40)

    compose = f'{RAW}/{tag}/compose.registry.yaml'
    blob = f'{REPO}/blob/{tag}/'
    for link in (compose, blob + 'HOME.md', blob + 'EXPERIMENTS.md#render-an-approved-list-locally'):
        pin(TOOLS, r'href="(' + re.escape(link).replace(re.escape(tag), r'suite-v[^/"]+') + r')"', link)
    image = IMAGE + old
    pin(COMPOSE, r'^\s*image:\s*(\S+)\s*$', image)
    pin(JS, r"' (ghcr\.io/[^']+)'", image)
    for command in ('docker', 'podman'):
        pin(HOME, '^' + command + r' run .* (ghcr\.io/\S+)$', image)
    pin(HOME, r'\[([^\]]+) image\]\(' + re.escape(REPO) + r'/pkgs/container/videobench\)', old)
    pin(HOME, r'`edge` for `([^`]+)`', old)
    pin(HOME, r'\[compose\.registry\.yaml\]\(([^)]+)\)', compose)
    archive = f'{REPO}/releases/download/{tag}/VideoBench-{old}.zip'
    pin(HOME, r'\[source ZIP\]\(([^)]+)\)', archive)
    if '**Suite ' in files[HOME]:
        pin(HOME, r'\*\*Suite (\S+)\.\*\*', old)
    if '[coordinated release]' in files[HOME]:
        pin(HOME, r'\[coordinated release\]\(([^)]+)\)', release)

    pin(NOTES, r'\A# ([^\n]+)', suite['suite'] + ' ' + old)
    if re.search(r'^VideoBench [0-9]', files[NOTES], re.MULTILINE):
        pin(NOTES, r'^VideoBench (\S+)', old)
    pin(NOTES, r'\[(VideoBench-[^\]]+\.zip)\]', f'VideoBench-{old}.zip')
    pin(NOTES, r'\((' + re.escape(REPO) + r'/releases/download/[^)]+)\)', archive)
    pin(NOTES, r'`(ghcr\.io/[^`]+)`', image)
    for page in ('INSTALL.md', 'HOME.md', 'PLAYER.md', 'desktop/macos/README.md', 'suite.json'):
        pin(NOTES, r'\((' + re.escape(REPO) + r'/blob/[^/)]+/' + re.escape(page) + r')(?=[#)])', blob + page)
    return old, new, result


def bump(root=ROOT, *, check=False):
    root = root.resolve()
    for name in FILES:
        require((root / name).resolve() == root / name, 'Unexpected symlink: ' + name)
    originals = {name: (root / name).read_bytes().decode() for name in FILES}
    old, new, changes = prepare(originals)
    if check:
        print(f'Verified VideoBench {old} source release pins')
        return
    prepare(changes)
    # Stage on the same filesystem, then replace each file atomically.
    with TemporaryDirectory(dir=root) as folder:
        staged = {}
        for number, name in enumerate(FILES):
            path = root / name
            replacement = Path(folder) / str(number)
            backup = Path(folder) / f'backup-{number}'
            replacement.write_bytes(changes[name].encode())
            shutil.copymode(path, replacement)
            shutil.copy2(path, backup)
            staged[name] = replacement, backup
        written = []
        try:
            for name, (replacement, backup) in staged.items():
                path = root / name
                require(path.resolve() == path and path.read_bytes() == originals[name].encode(),
                        'Changed during version bump: ' + name)
                replacement.replace(path)
                written.append((path, backup))
        except (OSError, SystemExit, KeyboardInterrupt):
            for path, backup in reversed(written):
                backup.replace(path)
            raise
    print(f'VideoBench {old} → {new}. Review release notes and installation instructions before tagging.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Verify current pins without writing any files')
    try:
        bump(check=parser.parse_args().check)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise SystemExit(f'Invalid release inputs: {exc}') from exc
