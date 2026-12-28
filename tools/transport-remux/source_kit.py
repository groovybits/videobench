# SPDX-License-Identifier: LGPL-2.1-or-later
# Modified 2026-12-28 for larger local transport exports.
"""Stage a deterministic local rebuild kit for the pinned transport preview."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import runpy
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[2]
PIN = 'e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b'
SOURCES = ('tools/transport-remux/REBUILD.md', 'tools/transport-remux/build_wasm.py',
           'tools/transport-remux/reactor.c', 'tools/transport-remux/remux.c',
           'tools/transport-remux/remux.h', 'decoder-wasm/build.py', 'decoder-wasm/no-host.c',
           'tests/ui/transport-reactor.cjs')


def package(module, output):
    if module.stat().st_size != 759010 or sha256(module.read_bytes()).hexdigest() != PIN:
        raise ValueError('Expected the checked transport preview module')
    base = runpy.run_path(str(ROOT / 'decoder-wasm/build.py'))
    archive = 'decoder-wasm/' + base['ARCHIVE']
    files = {name: (ROOT / name).read_bytes() for name in SOURCES}
    with ZipFile(ROOT / 'lab/videobench/engine/decoder-source.zip') as source:
        files[archive] = source.read(archive)
    if sha256(files[archive]).hexdigest() != base['SHA256']:
        raise ValueError('Wrong FFmpeg source archive')
    files['SHA256SUMS'] = ''.join(
        f'{sha256(data).hexdigest()}  {name}\n' for name, data in sorted(files.items())
    ).encode()
    # Fixed member order, timestamps and permissions. No host paths or build products.
    data = BytesIO()
    with ZipFile(data, 'w') as bundle:
        for name, content in sorted(files.items()):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            bundle.writestr(entry, content)
    with output.open('xb') as dst:
        dst.write(data.getvalue())
    print(sha256(data.getvalue()).hexdigest(), output.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('module', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    package(args.module, args.output)
