# SPDX-License-Identifier: LGPL-2.1-or-later
"""Stage interactive resources after codec-assets.py.

Usage: python3 -IB desktop/ios/tests/codec-interactive-assets.py VBTrial.app APPLE_ENGINE_KIT
Use a normal simulator build and set the apple-trial HLS marker before running.
"""
import argparse
from base64 import b64encode
from pathlib import Path
import plistlib
import runpy
import stat
from tempfile import NamedTemporaryFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PLAYER = "Web/lab/videobench"
READ_SHA256 = "f138bb76fc69c9ed0709aa58d58b58249948789beb054b85c8ea041999e6230c"
FETCH = b"""    const response=await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error'});
    if(!response.ok) throw Error('Local codec unavailable');
    const bytes=await response.arrayBuffer();
"""
READ_IMPORT = b"""    let bytes;
    if(kind==='read' && typeof document!=='undefined'){
        const data=(await import('./soft-read-local.js')).default;
        bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer;
    } else {
""" + b"".join(b"    " + line for line in FETCH.splitlines(keepends=True)) + b"    }\n"


def guarded_replace(data, old, new):
    if data.count(old) != 1:
        raise SystemExit("Unexpected interactive player source layout")
    return data.replace(old, new, 1)


def canonical(path):
    if path.resolve(strict=True) != path or any(
        getattr(part.lstat(), "st_flags", 0) & getattr(stat, "SF_DATALESS", 0x40000000)
        for part in (*path.parents, path)
    ):
        raise SystemExit(f"Expected a canonical, offline path: {path.name}")
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("kit", type=Path)
    args = parser.parse_args()
    app = canonical(args.app.absolute())
    if (app.name != "VBTrial.app" or not app.is_relative_to(ROOT)
            or "scratch" not in app.relative_to(ROOT).parts[:-1]):
        raise SystemExit("Expected a disposable scratch/VBTrial.app inside this checkout")

    stage = runpy.run_path(str(HERE.parent / "stage.py"))
    read = stage["read_local"]
    digest = stage["sha256"]
    info = plistlib.loads(read(app / "Info.plist", 1024 * 1024))
    if info.get("CFBundleSupportedPlatforms") != ["iPhoneSimulator"]:
        raise SystemExit("Expected an iOS simulator app")
    player = canonical(app / PLAYER)
    engine = canonical(player / "engine")
    source = ROOT / "lab/videobench"
    page = read(player / "index.html", 1024 * 1024)
    baseline = read(source / "index.html", 1024 * 1024)
    csp, = (line for line in baseline.splitlines() if b"Content-Security-Policy" in line)
    proof = player / "trial-mobile.js"
    if (page.count(csp) != 1 or page.count(b"Content-Security-Policy") != 1
            or b"trial-mobile.js" in page or proof.exists() or proof.is_symlink()):
        raise SystemExit("Expected the original CSP and a clean interactive player")
    for name, value in (("queue", "static"), ("local-hls", "apple-trial"),
                        ("transport", stage["WRITER_SHA256"][:8]), ("software", "trial"),
                        ("private-mpeg2", "trial"), ("private-hevc", "trial")):
        if (page.count(f'name="videobench-{name}"'.encode()) != 1
                or f'<meta name="videobench-{name}" content="{value}">'.encode() not in page):
            raise SystemExit(f"Missing or conflicting player marker: {name}")

    kit = canonical(args.kit.absolute())
    sums = stage["SUMS"]
    names = {path.name for path in kit.iterdir()}
    package = stage["PACKAGE"]
    file_writer = {"FILE-WRITER-NOTICE.txt", "file-writer-source.zip"}
    if names not in (package, package | file_writer):
        raise SystemExit("Unexpected or missing files in the Apple engine kit")
    document = read(kit / sums, 1024)
    parts = {name: read(kit / name, (128 if name.endswith(".zip") else 2) * 1024 * 1024)
             for name in sorted(names - {sums})}
    stage["check_hashes"](document, parts)
    writer = parts["transport.wasm"]
    if (len(writer) != stage["WRITER_SIZE"] or digest(writer).hexdigest() != stage["WRITER_SHA256"]
            or writer != read(engine / "transport.wasm", 2 * 1024 * 1024)):
        raise SystemExit("Kit transport WASM differs from the pinned staged writer")

    wasm = read(player / "soft-read.wasm", 2 * 1024 * 1024)
    runtime = read(source / "software-runtime.js", 64 * 1024)
    if digest(wasm).hexdigest() != READ_SHA256 or f"read:'{READ_SHA256}'".encode() not in runtime:
        raise SystemExit("Software read WASM pin mismatch")
    bench = read(source / "bench.js", 2 * 1024 * 1024)
    # The real recording bridge gates private controls inside this scratch app.
    patched_bench = guarded_replace(bench, b"window.webkit?.messageHandlers?.vbMobileProof",
                                  b"window.webkit?.messageHandlers?.videoBenchRecord")
    updates = {engine / name: data for name, data in {**parts, sums: document}.items()
               if name != "transport.wasm"}
    updates[engine / "private-apple-ts-b.mjs"] = read(source / "engine/private-apple-ts-b.mjs", 64 * 1024)
    updates[player / "soft-read-local.js"] = b"export default '" + b64encode(wasm) + b"';\n"
    updates[player / "software-runtime.js"] = guarded_replace(runtime, FETCH, READ_IMPORT)
    updates[player / "bench.js"] = patched_bench
    originals = {player / "software-runtime.js": runtime, player / "bench.js": bench}

    pending = {}
    for path, data in updates.items():
        if path.exists() or path.is_symlink():
            current = read(path, 128 * 1024 * 1024)
            if current == data:
                continue
            if current != originals.get(path):
                raise SystemExit(f"Conflicting staged asset: {path.name}")
        elif path in originals:
            raise SystemExit(f"Missing codec-assets.py output: {path.name}")
        pending[path] = data

    for path, data in pending.items():
        with NamedTemporaryFile(dir=path.parent, delete=False) as output:
            temp = Path(output.name)
            try:
                output.write(data)
                output.close()
                temp.replace(path)
            finally:
                temp.unlink(missing_ok=True)
    print("Verified and staged interactive simulator resources.")


if __name__ == "__main__":
    main()
