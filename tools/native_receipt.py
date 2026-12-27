"""Check the native package inputs against the verified release, without opening media."""
import json
from pathlib import Path
import subprocess
import sys

# Immutable release and successful GitHub Actions run, reviewed together.
# https://github.com/groovybits/videobench/actions/runs/52152894623
BASE = '0efbd4c48715a538e3df3c8feaab5c613d33009a'
TAG = 'suite-v1.8.10'
RUN = 52152894623
WORKFLOW = '.github/workflows/native-quality.yml'
INPUTS = ('matcher', 'tools/native', 'tools/inspect_video.py', 'tests/quality/native.sh', '.dockerignore')


def git(*args):
    return subprocess.check_output(['git', *args])


def package_inputs(data):
    """Only suite identifiers may differ, never the components or their build inputs."""
    manifest = json.loads(data)
    for key in ('tag', 'version', 'release'):
        del manifest[key]
    del manifest['components']['videobench']['revision']
    return manifest


def unchanged():
    if git('rev-parse', 'refs/tags/' + TAG + '^{commit}').decode().strip() != BASE:
        raise SystemExit('Unexpected native baseline tag')
    if git('ls-tree', '-r', BASE, '--', *INPUTS) != git('ls-tree', '-r', 'HEAD', '--', *INPUTS):
        return False
    # Both revisions have the same conditional checks. Require the entire
    # workflow to match apart from the one updated receipt reference.
    old = git('show', BASE + ':' + WORKFLOW)
    marker = b'gh api repos/groovybits/videobench/actions/runs/51897358531 >'
    expected = marker.replace(b'51897358531', str(RUN).encode())
    if old.count(marker) != 1 or old.replace(marker, expected) != Path(WORKFLOW).read_bytes():
        return False
    return package_inputs(git('show', BASE + ':suite.json')) == package_inputs(Path('suite.json').read_bytes())


def check_receipt(run):
    expected = {'id': RUN, 'head_sha': BASE, 'head_branch': TAG, 'event': 'push',
                'path': WORKFLOW, 'conclusion': 'success', 'status': 'completed'}
    if run['repository']['full_name'] != 'groovybits/videobench' or any(
            run.get(key) != value for key, value in expected.items()):
        raise SystemExit('Missing or mismatched native verification receipt')


if __name__ == '__main__':
    if not unchanged():
        print('Native inputs changed. Run the complete native checks.', file=sys.stderr)
        print('verified=false')
    else:
        check_receipt(json.load(sys.stdin))
        print(f'Identical native inputs verified against {TAG} at {BASE}, run {RUN}.', file=sys.stderr)
        print('verified=true')
