# SPDX-License-Identifier: LGPL-2.1-or-later
"""Read-only eight-export asset receipt for private Debug resources.

VIDEOBENCH_REVISION=<expected full revision> python3 -IB codec_preflight.py APP_RESOURCES CODEC_FOLDER
Use the simulator .app or Catalyst .app/Contents/Resources. This does not
authenticate the transport kit or replace the build's source archive checks.
"""
import argparse
import json
import os
from pathlib import Path
import re
import runpy
import sys

IOS = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(IOS))
import codec_assets as assets
import stage

player = runpy.run_path(str(stage.ROOT / "tools/verify.py"))
shared = runpy.run_path(str(IOS.parent / "macos/scripts/stage-assets.py"))
P = assets.PLAYER
MANIFEST = shared["MANIFEST"]


def expected_files(folder, package):
    revision = os.environ.get("VIDEOBENCH_REVISION", "")
    if not re.fullmatch("[a-f0-9]{40}", revision):
        raise SystemExit("Set VIDEOBENCH_REVISION to the expected full player revision.")
    # Use only the offline inventory, without running the integration verifier.
    files = {"Web/lab/" + name: assets.read_local(player["SITE"] / name)
             for name in player["FILES"]}
    index = P + "index.html"
    version = player["player_version"](files[index])
    files[index] = player["stamp_player"](files[index], revision)
    files[index] = stage.transport_index(files, index, assets.meta("queue", "static"),
                                         b'<div id="encoder-editor"></div>')
    files.update({stage.ENGINE + name: data for name, data in package.items()})
    assets.add_codecs(files, folder, folder / "mpeg2.wasm")
    files[MANIFEST] = json.dumps({
        "product": "VideoBench Desktop",
        "upstreamUIVersion": version,
        "browserMatcher": json.loads(assets.read_local(stage.ROOT / "suite.json"))["browser_matcher"],
    }).encode()
    stage.update_manifest(files, True)
    return files


def check(app, folder):
    bundle = app.parent.parent if app.parts[-2:] == ("Contents", "Resources") else app
    if bundle.suffix != ".app":
        raise SystemExit("Expected .app or .app/Contents/Resources")
    manifest = assets.read_local(app / MANIFEST, 4 << 20)
    package = {name: assets.read_local(app / stage.ENGINE / name,
                                      (128 if name.endswith(".zip") else 2) << 20)
               for name in stage.PACKAGE}
    stage.check_hashes(package[stage.SUMS], {k: v for k, v in package.items() if k != stage.SUMS})
    files = expected_files(folder, package)
    assets.check_loaders(files)
    # Never open paths supplied by the receipt. Reject offloaded files and
    # special files before calling the shared inventory and byte checker.
    for name, data in files.items():
        if name != MANIFEST and assets.read_local(app / name, len(data)) != data:
            raise SystemExit("Changed staged asset: " + name)
    if manifest != files[MANIFEST]:
        raise SystemExit("Stale or inconsistent release-manifest.json")
    shared["check"](app, files)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("resources", type=Path)
    parser.add_argument("codec_folder", type=Path)
    args = parser.parse_args()
    check(args.resources, args.codec_folder)
    print("PASS: eight-route static asset receipt only. No codec support or device evidence.")
