#!/usr/bin/env python3
"""Build the 8-bit HEVC reactor in a fresh working directory. See README.md."""
import concurrent.futures
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
ORIGINAL = '29907ff9a0c5105203adff99f011cd70539f308190d74ba2694958c1193d4b7d'
PINS = {
    'upstream/kv.tar.gz': 'ddd0038696631ca5368d8e40efee36d2bbb805854b9b1dda8b12ea9b397ea951',
    'obj-kv/version.h': '436438fec1fd493166b84d62012b20228cc793fc76c356aaa36a3d8962d5cbc2',
}
SDK_PIN = '8571998f8f98e272dd9695269972a964f7c71b113ab6484ea5c7932ac9cc6b51'

def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.digest()

def sdk_digest():
    h = hashlib.sha256()
    for p in sorted((ROOT / 'sdk').rglob('*')):
        if p.is_symlink():
            item = b'L' + os.readlink(p).encode()
        elif p.is_file():
            item = b'F' + digest(p)
        else:
            continue
        h.update(p.relative_to(ROOT / 'sdk').as_posix().encode() + b'\0' + item + b'\0')
    return h.hexdigest()

def main():
    for name, expected in PINS.items():
        if digest(ROOT / name).hex() != expected:
            raise RuntimeError('input hash mismatch: ' + name)
    if sdk_digest() != SDK_PIN:
        raise RuntimeError('SDK tree hash mismatch')
    output = ROOT / 'rebuild-soft-hevc.wasm'
    if output.exists() or output.is_symlink():
        raise RuntimeError('output already exists: ' + str(output))
    clang = str(ROOT / 'sdk/bin/clang')
    with tempfile.TemporaryDirectory(prefix='rebuild-hevc-', dir=ROOT) as work:
        work = Path(work)
        # Archive is verified byte-for-byte above before extraction.
        subprocess.run(['tar', 'xzf', str(ROOT / 'upstream/kv.tar.gz'), '-C', str(work)], check=True)
        src = work / 'kvazaar-2.3.2/src'
        sources = sorted(p for pattern in ('*.c', 'strategies/*.c', 'strategies/*/*.c', 'extras/*md5*.c')
                         for p in src.glob(pattern) if p.name not in ('cli.c', 'encmain.c', 'yuv_io.c'))
        sources.append(ROOT / 'src/soft-hevc.c')
        objects = [work / (p.stem + '.o') for p in sources]
        if len(objects) != 64 or len(set(objects)) != len(objects):
            raise RuntimeError('unexpected source set or duplicate object names')
        flags = ['-O2', '-DNDEBUG', '-DKVZ_BIT_DEPTH=8', '-DKVZ_STATIC_LIB',
                 '-DHAVE_STRUCT_TIMESPEC', '-msimd128', '-I' + str(ROOT / 'obj-kv'),
                 '-I' + str(src), '-Wno-error=implicit-function-declaration']
        def compile_one(pair):
            source, obj = pair
            result = subprocess.run([clang, *flags, '-c', str(source), '-o', str(obj)],
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            if result.returncode:
                raise RuntimeError('compile failed: ' + str(source) + '\n' + result.stderr)
        with concurrent.futures.ThreadPoolExecutor(max_workers=int(os.environ.get('BUILD_JOBS', '4'))) as pool:
            list(pool.map(compile_one, zip(sources, objects)))
        print('Compiled 64 sources', flush=True)
        link = ['-O2', '-msimd128', '-mexec-model=reactor',
                '-Wl,--strip-all,--export=begin,--export=planes,--export=push,--export=result,--export=finish,'
                '--initial-memory=4456448,--max-memory=536870912,-z,stack-size=4194304']
        candidate = work / 'soft-hevc.wasm'
        subprocess.run([clang, *link, *map(str, sorted(objects)), '-o', str(candidate)], check=True)
        actual = digest(candidate).hex()
        print('Original SHA256:', ORIGINAL)
        print('Rebuild  SHA256:', actual)
        if actual != ORIGINAL:
            print('The rebuilt module differs from the published version.')
        # Exclusive creation avoids overwriting any existing output.
        with output.open('xb') as f:
            f.write(candidate.read_bytes())
        print('PASS:', output.name)

if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, subprocess.CalledProcessError, tarfile.TarError) as exc:
        print('FAIL:', exc, file=sys.stderr)
        sys.exit(1)
