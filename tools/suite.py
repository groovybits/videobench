"""Check the coordinated release against local checkouts or public GitHub tags."""
from hashlib import sha256
import argparse
import sys
import json
import os
import re
import subprocess
from pathlib import Path

# Isolated Python (-I) omits the script directory. Load the trusted sibling
# relative to this file only, then restore the original import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from suite_members import NAMES, release_stage, repositories
    from verify import player_version
finally:
    sys.path.pop(0)


ROOT = Path(__file__).resolve().parents[1]
spec = json.loads((ROOT / 'suite.json').read_text())
tag = spec['tag']


def require(value, message):
    if not value:
        raise SystemExit(message)


def git(path, *args):
    return subprocess.check_output(['git', '-C', str(path), *args], text=True,
                                   timeout=45, env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'}).strip()


def check(remote):
    version = spec['version']
    stage = release_stage(version)
    require(stage, 'Invalid suite version')
    require(tag == 'suite-v' + version, 'Unexpected tag')
    require(spec['stage'] == stage, 'Stage does not match version')
    require(spec['release'] == 'https://github.com/groovybits/videobench/releases/tag/' + tag,
            'Incorrect release URL')
    require(json.loads((ROOT / 'package.json').read_text())['version'] == version, 'Incorrect package version')
    workflow = (ROOT / '.github/workflows/suite.yml').read_text()
    require(f"tags: ['{tag}']" in workflow, 'Release workflow must trigger on the exact suite tag')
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
    require(spec['browser_matcher'] == {k: spec['components']['core'][k]
                                        for k in ('source','revision','version')},
            'Browser matcher and native core differ')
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
            ref = 'refs/tags/' + tag
            output = git(ROOT, 'ls-remote', '--tags', 'https://github.com/' + repo + '.git', ref, ref + '^{}')
            refs = {refname: oid for oid,refname in (line.split() for line in output.splitlines())}
            require(refs.get(ref + '^{}', refs.get(ref)) == rev, 'Tag mismatch in ' + repo)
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
    args = parser.parse_args()
    if args.list:
        members = repositories(spec['version'])
        require(set(spec['components']) == set(members) == set(NAMES), 'Incomplete release set')
        print('Perception Studio', spec['version'], '(release manifest)')
        for key, name in NAMES.items():
            component = spec['components'][key]
            require(component['source'] == 'groovybits/' + members[key], 'Wrong component repository')
            print(name, component.get('version', spec['version']), component['source'], component['revision'], sep='  ')
    else:
        check(args.remote)
