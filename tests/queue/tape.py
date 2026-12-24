#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generate four real encodes, archive the tape, then reopen without the live queue."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
QUEUE = ROOT/'tools/variant-queue.py'
TAPE = ROOT/'tools/queue-tape.py'


def run(*args, reject=False):
    result = subprocess.run(args, capture_output=True, text=True, timeout=100, check=False)
    if reject:
        assert result.returncode == 1 and 'Traceback' not in result.stderr, result
    else:
        if result.returncode:
            sys.stderr.write(result.stderr)
            result.check_returncode()
        return result.stdout


def cli(script, *args, reject=False):
    output = run(sys.executable, '-IB', script, *args, reject=reject)
    return json.loads(output.splitlines()[-1]) if output else None


def native(root, *folders):
    code = root/'main.swift'
    code.write_text('''import Foundation
for path in CommandLine.arguments.dropFirst() {
    let opened = try Tape.reopen(URL(fileURLWithPath: path), progress: Progress(totalUnitCount: 0))
    precondition(opened.picks.count == 2 && opened.manifest.settings.startMs == [1000, 0])
    precondition(opened.manifest.settings.lengthMs == 1000 && opened.manifest.settings.preview == nil)
}
''')
    mac = ROOT/'desktop/macos/Sources'
    run('xcrun', 'swiftc', '-target', os.uname().machine+'-apple-macos14.0',
        '-module-cache-path', root/'cache',
        mac/'SelectedFile.swift', mac/'Tape.swift', mac/'TapePair.swift', code, '-o', root/'read-tape')
    run(root/'read-tape', *folders)
    print('PASS Mac Tape.reopen read both pairs and cues')


def test(root, args):
    source, config, q = root/'master.mp4', root/'recipe.json', root/'queue'
    library, restored, pair = root/'bundle', root/'restored', root/'chosen'
    run('ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=2',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', '-n', source)
    recipe = dict(schema='videobench.sweep.v1', start_seconds=1, seconds=1,
                  variants=[dict(preset='ultrafast', crf=rate) for rate in (18, 24, 28, 35)])
    config.write_text(json.dumps(recipe))
    cli(QUEUE, 'init', q, source, config)
    cli(TAPE, 'export', q, library, reject=True)
    assert not library.exists()
    cli(QUEUE, 'worker', q, '--name', 'private-worker-name')
    expected = (q/'VB03/VB03.mp4').read_bytes()
    original = source.read_bytes()
    receipt = cli(TAPE, 'export', q, library)
    pin = receipt['sha256']
    assert pin == hashlib.sha256((library/'Queue.json').read_bytes()).hexdigest()
    assert {f.name for f in library.iterdir()} == {
        'A.mp4', 'B.mp4', 'VB02.mp4', 'VB03.mp4', 'VB04.mp4', 'Tape.json', 'sweep.json', 'Queue.json'}
    for doc in library.glob('*.json'):
        assert 'private-worker-name' not in doc.read_text() and str(root) not in doc.read_text()
    cli(TAPE, 'export', q, library, reject=True)
    # A queue may still have its original media hashes after someone edits its settings.
    db = sqlite3.connect(q/'queue.sqlite3')
    try:
        changed = dict(recipe, variants=list(reversed(recipe['variants'])))
        db.execute('UPDATE sweep SET recipe = ?', (json.dumps(changed),))
        db.commit()
    finally:
        db.close()
    cli(TAPE, 'export', q, root/'mismatched', reject=True)
    assert not (root/'mismatched').exists()
    # Remove the synthetic queue and use only the copy returned by the storage layer.
    shutil.rmtree(q)
    source.unlink()
    config.unlink()
    if args.storage:
        saved = cli(args.storage, 'save', library, root/'archive')
        cli(args.storage, 'restore', root/'archive', restored, '--inventory-sha256', saved['inventory_sha256'])
        print('PASS TapeDeck private archive and verified restore')
    else:
        shutil.copytree(library, restored)
    shutil.rmtree(library)
    result = cli(TAPE, 'verify', restored, '--sha256', pin)
    assert result['verified'] and result['variants'] == ['VB01', 'VB02', 'VB03', 'VB04']
    assert json.loads((restored/'sweep.json').read_bytes()) == recipe
    cli(TAPE, 'verify', restored, '--sha256', '0'*64, reject=True)
    cli(TAPE, 'open', restored, '../VB03', pair, reject=True)
    assert not pair.exists()
    cli(TAPE, 'open', restored, 'VB03', pair, '--sha256', pin)
    assert (pair/'A.mp4').read_bytes() == original and (pair/'B.mp4').read_bytes() == expected
    assert json.loads((pair/'sweep.json').read_bytes()) == dict(recipe, variants=[recipe['variants'][2]])
    selected = json.loads((pair/'Tape.json').read_bytes())
    assert selected['settings'] == dict(sides=['a','b'], startMs=[1000, 0], lengthMs=1000)
    assert selected['decks'][1]['label'] == 'VB03.mp4'
    cli(TAPE, 'open', restored, 'VB01', pair, reject=True)
    if args.native:
        native(root, restored, pair)
    # Even an unselected corrupted member must prevent a partial result.
    missing = root/'blocked'
    (restored/'VB04.mp4').write_bytes(b'damaged')
    cli(TAPE, 'open', restored, 'VB03', missing, '--sha256', pin, reject=True)
    assert not missing.exists()
    print('PASS four variants, detached reopen, selected bytes, settings, cues, bad pin and corruption refusal')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--storage', type=Path, help='Local TapeDeck tools/tape-archive/storage.py')
    parser.add_argument('--native', action='store_true', help='Also use the Mac app’s Swift tape reader')
    with tempfile.TemporaryDirectory() as directory:
        test(Path(directory).resolve(), parser.parse_args())
