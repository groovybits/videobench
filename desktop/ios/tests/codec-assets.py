# SPDX-License-Identifier: LGPL-2.1-or-later
"""Add private codec trial assets to a disposable, staged iOS simulator app.

Usage: python3 -IB desktop/ios/tests/codec-assets.py VBTrial.app MODULE_DIR TRANSPORT_WASM MPEG2_WASM
Run desktop/ios/stage.py on the app first. Keep the app in a scratch directory
inside this checkout; this helper does not build or launch it.
"""
import argparse
from hashlib import sha256
from pathlib import Path
import plistlib
import runpy
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[3]
PLAYER = Path("Web/lab/videobench")
MARKER = b'<meta name="videobench-queue" content="static">'
FLAGS = {
    "videobench-transport": "e178b0de",
    "videobench-local-hls": "trial",
    "videobench-software": "trial",
    "videobench-private-mpeg2": "trial",
    "videobench-private-hevc": "trial",
}


def regular(path):
    if path.is_symlink() or not path.is_file():
        raise SystemExit(f"Expected a regular file: {path}")
    return path.read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("app", "module_dir", "transport_wasm", "mpeg2_wasm"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    app = args.app.absolute()
    if (app.name != "VBTrial.app" or not app.is_dir() or app.is_symlink()
            or not app.resolve().is_relative_to(ROOT)
            or "scratch" not in app.relative_to(ROOT).parts[:-1]
            or any(p.is_symlink() for p in (app, *app.parents) if p != ROOT.parent)):
        raise SystemExit("Expected a disposable scratch/VBTrial.app inside this checkout")
    info = plistlib.loads(regular(app / "Info.plist"))
    if info.get("CFBundleSupportedPlatforms") != ["iPhoneSimulator"]:
        raise SystemExit("Expected an iOS simulator app")

    shared = runpy.run_path(str(ROOT / "desktop/macos/scripts/stage-assets.py"))
    # Developer target only. Require exactly the baseline assets plus the
    # allowlisted private trial modules. Never edit release verification.
    sys.path.insert(0, str(ROOT / "tools"))
    import verify
    files={}
    extra={"videobench/"+name for name in ("software-read.js","software-runtime.js","software-worker.js",
             "software-encoder.js","software-hevc.js","mpeg2-worker.js",
             "engine/private-hevc-hls.mjs","engine/private-hevc-b.mjs","engine/private-apple-ts-b.mjs")}
    actual={str(p.relative_to(ROOT/'lab')) for p in (ROOT/'lab').rglob('*') if p.is_file() and not p.name.startswith('.')}
    verify.verify_inventory(actual-extra)
    for name in sorted(verify.FILES):
        rel='Web/lab/'+name
        data=regular(ROOT/'lab'/name)
        if name=='videobench/index.html': data=verify.stamp_player(data,None)
        files[rel]=data
        (app/rel).parent.mkdir(exist_ok=True,parents=True)
        (app/rel).write_bytes(data)
    shared["check"](app,files)
    index = PLAYER / "index.html"
    page = files[index.as_posix()]
    if page.count(MARKER) != 1 or any(name.encode() in page for name in FLAGS):
        raise SystemExit("Unexpected player metadata or existing trial flags")

    additions = {}
    source = ROOT / "lab/videobench"
    for name in ("software-read.js", "software-runtime.js", "software-worker.js",
                 "software-encoder.js", "software-hevc.js", "mpeg2-worker.js",
                 "engine/private-hevc-hls.mjs", "engine/private-hevc-b.mjs"):
        additions[PLAYER / name] = regular(source / name)
    for name in ("soft-av1.wasm", "soft-hevc.wasm", "soft-read.wasm"):
        additions[PLAYER / name] = regular(args.module_dir / name)
    for path, destination, digest in (
        (args.transport_wasm, PLAYER / "engine/transport.wasm",
         "e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b"),
        (args.mpeg2_wasm, PLAYER / "mpeg2.wasm",
         "07b8b1417c9abf51d191fbc17c7d7adba70b6c4fbd62409c0400bf6dd2952ed4"),
    ):
        data = regular(path)
        if sha256(data).hexdigest() != digest:
            raise SystemExit(f"Module hash mismatch: {path}")
        additions[destination] = data

    for rel, data in additions.items():
        dest = app / rel
        if any(p.is_symlink() for p in (dest, *dest.parents) if p != ROOT.parent):
            raise SystemExit(f"Unexpected destination symlink: {dest}")
        if dest.exists() and (not dest.is_file() or dest.read_bytes() != data):
            raise SystemExit(f"Conflicting staged asset: {dest}")
    flags = b"".join(f'\n<meta name="{key}" content="{value}">'.encode()
                     for key, value in FLAGS.items())
    for rel, data in additions.items():
        dest = app / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    (app / index).write_bytes(page.replace(MARKER, MARKER + flags, 1))
    print("Staged private codec trial assets in simulator app.")


if __name__ == "__main__":
    main()
