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


def native(root, export, pair):
    code = root/'main.swift'
    code.write_text(r'''import Foundation
func read(_ path: String, cancelled: Bool = false) throws -> Tape.Opened {
    let progress = Progress(totalUnitCount:0)
    if cancelled { progress.cancel() }
    return try Tape.reopen(URL(fileURLWithPath:path), progress:progress)
}
let args = CommandLine.arguments
let previous = try read(args[1])
precondition(previous.grants?.pending.count == 2 && previous.grants?.variants.isEmpty == true)
precondition(previous.manifest.decks.last?.label == "VB03.mp4")
let before = previous.picks.map(\.identity)
precondition((try? read(args[2],cancelled:true)) == nil)
for invalid in args.dropFirst(3) {
    precondition((try? read(invalid)) == nil, "accepted broken worker export")
}
precondition(previous.grants?.pending.map(\.identity) == before)
let batch = try read(args[2])
for opened in [previous,batch] {
    precondition(opened.manifest.settings.startMs == [1000,0])
    precondition(opened.manifest.settings.lengthMs == 1000 && opened.manifest.settings.preview == nil)
}
let grants = batch.grants!
precondition(grants.pending.map(\.label) == ["master.mp4"])
precondition(grants.variants.map(\.label) == ["VB01.mp4","VB02.mp4","VB03.mp4","VB04.mp4"])
for i in [0,1,3,2,0] {
    let chosen = grants.variants[i]
    let row: [String:Any] = ["name":chosen.url.lastPathComponent,"size":chosen.size,
                             "modified":floor(chosen.modified.timeIntervalSince1970)*1000]
    precondition(grants.variants.filter { $0.matches(row) }.map(\.identity) == [chosen.identity])
}
print(String(decoding:try JSONEncoder().encode(batch.transfer),as:UTF8.self))
// Only change this disposable test copy, after staging and before granting.
try Data([1]).write(to:grants.variants.last!.url, options:.atomic)
precondition(batch.grants == nil && previous.grants?.pending.map(\.identity) == before)
''')
    mac = ROOT/'desktop/macos/Sources'
    run('xcrun', 'swiftc', '-target', os.uname().machine+'-apple-macos14.0',
        '-module-cache-path', root/'cache',
        mac/'SelectedFile.swift', mac/'Tape.swift', mac/'TapePair.swift', code, '-o', root/'read-tape')
    def copy(name):
        return shutil.copytree(export, root/name)
    bad = copy('altered')
    data = bytearray((bad/'VB04.mp4').read_bytes())
    data[10] ^= 1
    (bad/'VB04.mp4').write_bytes(data)
    linked = copy('link')
    (linked/'VB03.mp4').unlink()
    (linked/'VB03.mp4').symlink_to(export/'VB03.mp4')
    cue = copy('cue')
    meta = json.loads((cue/'Tape.json').read_bytes())
    meta['settings']['startMs'][0] = 0
    (cue/'Tape.json').write_text(json.dumps(meta))
    recipe = copy('recipe')
    (recipe/'sweep.json').write_bytes((recipe/'sweep.json').read_bytes()+b' ')
    handoff = run(root/'read-tape', pair, copy('staged'), bad, linked, cue, recipe)
    assert str(root) not in handoff
    payload = json.loads(handoff)
    assert payload['queue']['queue_sha256'] == hashlib.sha256((export/'Queue.json').read_bytes()).hexdigest()
    assert payload['queue']['tracks'] == json.loads((export/'Queue.json').read_bytes())['variants']
    (root/'transfer.json').write_text(handoff)
    run('node','--input-type=module','-e',r'''
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {nativeQueueFiles}=await import(process.argv[1]);
const tape=JSON.parse(fs.readFileSync(process.argv[2]));
const names=['A.mp4','B.mp4','VB02.mp4','VB03.mp4','VB04.mp4'];
const files=names.map(name=>({name,size:fs.statSync(process.argv[3]+'/'+name).size})).reverse();
assert.deepEqual(nativeQueueFiles(tape,files).map(f=>f.name),names);
assert.equal(nativeQueueFiles(tape,files.slice(1)),null);
files[0].size++;
assert.equal(nativeQueueFiles(tape,files),null);
''', (ROOT/'lab/videobench/result-store.js').as_uri(), root/'transfer.json', export)
    print('PASS native queue to shared player, ordered slot grants, cues, cancel, tamper and stale handoff refusal')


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
