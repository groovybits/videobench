"""Check the coordinated release against local checkouts or public GitHub tags."""
from hashlib import sha256
from io import BytesIO
import argparse
import sys
import json
import os
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

# Isolated Python (-I) omits the script directory. Load the trusted sibling
# relative to this file only, then restore the original import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from suite_members import NAMES, component_tags, release_stage, repositories
    from verify import player_version
finally:
    sys.path.pop(0)


ROOT = Path(__file__).resolve().parents[1]


def require(value, message):
    if not value:
        raise SystemExit(message)


def git(path, *args):
    return subprocess.check_output(['git', '-C', str(path), *args], text=True,
                                   timeout=45, env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'}).strip()


def check_browser(spec, player=None, asset=None):
    """Coordinated tags require exact native pins. Only a newer player may opt out."""
    native = {k: spec['components']['core'][k] for k in ('source', 'revision', 'version')}
    browser = spec['browser_matcher']
    if browser == native:
        return
    version = spec['version']
    revision = browser.get('revision')
    if not (player and asset and spec['stage'] == release_stage(version) == 'stable'
            and re.fullmatch(r'[0-9]+\.[0-9]+\.[1-9][0-9]*', player)
            and player.rsplit('.', 1)[0] == version.rsplit('.', 1)[0]
            and int(player.split('.')[-1]) > int(version.split('.')[-1])
            and isinstance(revision, str) and re.fullmatch('[0-9a-f]{40}', revision)
            and revision != native['revision']
            and browser == {**native, 'revision': revision, 'player_maintenance': player}):
        raise ValueError('Browser matcher and native core differ without a valid player maintenance pin')
    notice = asset('NOTICE.txt')
    lines = notice.decode().splitlines()
    expected = f"https://github.com/{native['source']}/tree/{revision}"
    if ([line for line in lines if line.startswith('https://github.com/groovybits/framealign/tree/')] != [expected]
            or f"FrameAlign {native['version']} for WebAssembly" not in lines
            or sha256(asset('framealign.wasm')).hexdigest() not in lines):
        raise ValueError('Browser matcher pin or module digest differs from NOTICE.txt')
    with ZipFile(BytesIO(asset('source.zip'))) as archive:
        path = 'videobench-engine/NOTICE.txt'
        if archive.namelist().count(path) != 1 or archive.read(path) != notice:
            raise ValueError('Browser matcher notice differs from source.zip')


def check_tag(spec, tag):
    """Only a newly tagged, coordinated commit may pass the release gate."""
    version = spec['version']
    require(release_stage(version) and spec['stage'] == release_stage(version), 'Invalid release stage')
    require(tag == spec['tag'] == 'suite-v' + version, 'Pushed tag differs from manifest')
    series = '.'.join(version.split('.')[:2])
    refs = git(ROOT, 'branch', '--remotes', '--contains', 'HEAD', '--format=%(refname)').splitlines()
    require('refs/remotes/origin/main' in refs or f'refs/remotes/origin/release/{series}' in refs,
            f'Tagged commit must be on main or release/{series}')


def promote_latest(version, latest):
    """Do not displace a newer stable release with an older patch or prerelease."""
    require(release_stage(version), 'Invalid suite version')
    current = re.fullmatch(r'suite-v([0-9]+\.[0-9]+\.[0-9]+)', latest)
    require(current, 'Latest is not a stable suite tag')
    return (release_stage(version) == 'stable' and
            tuple(map(int, version.split('.'))) > tuple(map(int, current[1].split('.'))))


def check(remote):
    spec = json.loads((ROOT / 'suite.json').read_text())
    tag = spec['tag']
    version = spec['version']
    stage = release_stage(version)
    require(stage, 'Invalid suite version')
    require(tag == 'suite-v' + version, 'Unexpected tag')
    require(spec['stage'] == stage, 'Stage does not match version')
    require(spec['release'] == 'https://github.com/groovybits/videobench/releases/tag/' + tag,
            'Incorrect release URL')
    require(json.loads((ROOT / 'package.json').read_text())['version'] == version, 'Incorrect package version')
    workflow = (ROOT / '.github/workflows/suite.yml').read_text()
    require("tags: ['suite-v*']" in workflow and '--check-tag "$GITHUB_REF_NAME"' in workflow,
            'Release workflow must verify the pushed suite tag against the manifest')
    html = (ROOT / 'lab/videobench/index.html').read_text()
    player = player_version(html.encode())
    require(spec['release'] in html and '"softwareVersion":"' + player + '"' in html, 'Incorrect web version')
    require(player == version or (player.rsplit('.',1)[0] == version.rsplit('.',1)[0] and
            re.fullmatch(r'\d+\.\d+\.\d+', player) and stage == 'stable' and
            int(player.split('.')[-1]) > int(version.split('.')[-1])), 'Player outside suite series')
    image = 'ghcr.io/groovybits/videobench:' + version
    for name in ['compose.registry.yaml', 'lab/videobench/tools.js', 'HOME.md']:
        require(image in (ROOT / name).read_text(), 'Wrong player image in ' + name)
    tools = (ROOT / 'lab/videobench/tools.html').read_text()
    require('"softwareVersion":"' + player + '"' in tools, 'Incorrect tools version')
    require('/' + tag + '/compose.registry.yaml' in tools, 'Tools must link the matching Compose file')
    card = spec['share_card']
    require(re.fullmatch(r'lab/videobench-preview-v[1-9][0-9]*\.jpg', card['path']), 'Unexpected social preview path')
    require(sha256((ROOT / card['path']).read_bytes()).hexdigest() == card['sha256'], 'Stale social preview')
    for page in (html, tools):
        require('property="og:image" content="https://ensomnia.net/' + card['path'] + '"' in page and
                'name="twitter:image" content="https://ensomnia.net/' + card['path'] + '"' in page,
                'Player metadata and release card differ')
    members = repositories(version)
    require(set(spec['components']) == set(members), 'Incomplete release set')
    try:
        tags = component_tags(spec)
        check_browser(spec, None if remote else player,
                      lambda name: (ROOT / 'lab/videobench/engine' / name).read_bytes())
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc
    require(set(spec['test_support']) == {'ph'}, 'Missing package integration checks')
    require(set(spec['components']['filter']['filters']) == {'framealign','phalign','audioalign','avalign'},
            'Incomplete filter list')
    for name, entry in {**spec['components'], **spec['test_support']}.items():
        repo, rev = entry['source'], entry['revision']
        require(re.fullmatch(r'groovybits/[a-z0-9-]+', repo), 'Unexpected repository')
        if name in members:
            require(repo == 'groovybits/' + members[name], 'Wrong component repository')
        if name == 'videobench':
            require(rev == tag, 'Website must use coordinated release tag')
            rev = git(ROOT, 'rev-parse', 'HEAD')
        require(re.fullmatch('[0-9a-f]{40}', rev), f'Missing commit pin for {name}')
        if remote:
            if name not in spec['components']:
                continue
            ref = 'refs/tags/' + tags[name]
            output = git(ROOT, 'ls-remote', '--tags', 'https://github.com/' + repo + '.git', ref, ref + '^{}')
            refs = {refname: oid for oid,refname in (line.split() for line in output.splitlines())}
            require(refs.get(ref + '^{}', refs.get(ref)) == rev, f'Tag mismatch in {repo} at {ref}')
        else:
            if name == 'videobench':
                continue
            require(os.environ.get(name), f'Set {name} to the path of {repo} at {rev}')
            path = Path(os.environ[name]).resolve()
            require(git(path, 'rev-parse', 'HEAD') == rev, 'Checkout mismatch in ' + repo)
            require(not git(path, 'status', '--porcelain', '--untracked-files=no'), 'Tracked changes in ' + repo)
            if 'crate' in entry:
                manifest = (path / 'Cargo.toml').read_text()
                require(f'version = "{entry["version"]}"' in manifest and
                        f'name = "{entry["crate"]}"' in manifest, 'Wrong crate in ' + repo)
            if name == 'gallery':
                require((path / 'VERSION').read_text().strip() == entry['version'], 'Incorrect TapeDeck version')
        print(repo, rev, 'verified')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--remote', action='store_true', help='Check public tags via GitHub HTTPS')
    mode.add_argument('--list', action='store_true', help='Display the release manifest without checking installations')
    mode.add_argument('--check-tag', metavar='TAG', help='Check the manifest and remote branch ancestry offline')
    mode.add_argument('--latest-tag', metavar='TAG', help='Print whether this release should replace Latest')
    args = parser.parse_args()
    if args.check_tag is not None:
        check_tag(json.loads((ROOT / 'suite.json').read_text()), args.check_tag)
    elif args.latest_tag is not None:
        version = json.loads((ROOT / 'suite.json').read_text())['version']
        print(str(promote_latest(version, args.latest_tag)).lower())
    elif args.list:
        spec = json.loads((ROOT / 'suite.json').read_text())
        members = repositories(spec['version'])
        require(set(spec['components']) == set(members) == set(NAMES), 'Incomplete release set')
        print('Perception Studio', spec['version'], '(release manifest)')
        for key, name in NAMES.items():
            component = spec['components'][key]
            require(component['source'] == 'groovybits/' + members[key], 'Wrong component repository')
            print(name, component.get('version', spec['version']), component['source'], component['revision'], sep='  ')
    else:
        check(args.remote)
