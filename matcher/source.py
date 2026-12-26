# SPDX-License-Identifier: LGPL-2.1-or-later
"""Reproduce source.zip from the matcher and the deployed JavaScript adapters."""
import argparse
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import tomllib
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
CRATE = Path('framealign-1.1.0')


def archive(engine):
    crate = tomllib.loads((ROOT / CRATE / 'Cargo.toml').read_text())
    paths = []
    for item in crate['package']['include']:
        entry = CRATE / item.removeprefix('/')
        if item.endswith('/'):
            # Package only the installed C interface and its build/test sources.
            paths.extend(entry / part for part in (
                'Makefile', 'README.md', 'check.sh', 'drop.c', 'drop.rs',
                'include/framealign/framealign.h', 'libframealign.pc.in', 'test.c'))
        else:
            paths.append(entry)
    paths += [Path(name) for name in ('build.sh', 'web.rs', 'verify.sh', 'native.rs',
                                     'test.mjs', 'worker-test.mjs', 'README.md', 'source.py')]
    paths += [Path('rust-notices') / name for name in
              ('COPYRIGHT', 'COPYRIGHT-library.html', 'LICENSE-APACHE', 'LICENSE-MIT')]
    sources = {name: ROOT / name for name in paths}
    for name in ('framealign.js', 'worker.js', 'NOTICE.txt'):
        sources[Path(name)] = engine / name
    if sha256((engine / 'framealign.wasm').read_bytes()).hexdigest() not in (
            engine / 'NOTICE.txt').read_text().splitlines():
        raise ValueError('Rebuild the module and check its digest in NOTICE.txt')
    output = BytesIO()
    with ZipFile(output, 'w') as bundle:
        for name in sorted(sources, key=Path.as_posix):
            if name.is_absolute() or '..' in name.parts or sources[name].is_symlink():
                raise ValueError(f'Unexpected source path {name}')
            entry = ZipInfo('videobench-engine/' + name.as_posix())
            entry.create_system = 3
            entry.external_attr = (0o100755 if name.suffix == '.sh' else 0o100644) << 16
            bundle.writestr(entry, sources[name].read_bytes(), ZIP_DEFLATED, compresslevel=9)
    return output.getvalue()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('engine', type=Path, nargs='?', default=ROOT)
    target = parser.parse_args().engine
    (target / 'source.zip').write_bytes(archive(target))
