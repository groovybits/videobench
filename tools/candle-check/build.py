#!/usr/bin/env python3
"""Rebuild the verification worker offline with Rust and wasm32-unknown-unknown."""
from pathlib import Path
import base64
import json
import os
import subprocess
import tomllib

source = Path(__file__).resolve().parent
os.chdir(source)
target = 'wasm32-unknown-unknown'
flags = 'CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS'
os.environ[flags] = (os.environ.get(flags, '') + ' -Clink-arg=--max-memory=1572864').strip()


def crates(file):
    return {(p['name'], p['version']): p['checksum']
            for p in tomllib.loads(file.read_text())['package'] if p.get('source')}


reviewed = crates(source.parent / 'transport-ai/Cargo.lock')
for key, digest in crates(source / 'Cargo.lock').items():
    if digest != reviewed.get(key):
        raise ValueError('Not in the reviewed lock: ' + str(key))
metadata = json.loads(subprocess.check_output([
    'cargo', 'metadata', '--format-version=1', '--locked', '--offline']))
subprocess.run(['cargo', 'build', '--release', '--locked', '--offline',
                '--target', target], check=True)
wasm = (Path(metadata['target_directory']) / target / 'release/candle_check.wasm').read_bytes()
if b'/Users/' in wasm or b'/private/' in wasm or b'/.cargo/' in wasm:
    raise ValueError('Unmapped local path in Wasm')
js = (source / 'worker.js.in').read_text().replace('@WASM@', base64.b64encode(wasm).decode())
for crate in sorted(metadata['packages'], key=lambda c: c['name']):
    if not crate['source']:
        continue
    path = Path(crate['manifest_path']).parent
    text = path / ('LICENSE' if crate['name'] == 'generic-array' else 'LICENSE-MIT')
    if 'MIT' not in crate['license'] or '*/' in text.read_text():
        raise ValueError(crate['name'])
    js += '\n/* ' + crate['name'] + ' ' + crate['version'] + '\n'
    js += '\n'.join(line.rstrip() for line in text.read_text().splitlines()).strip() + '\n*/\n'
(source.parents[1] / 'lab/videobench/candle-check.js').write_text(js)
