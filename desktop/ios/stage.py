# SPDX-License-Identifier: LGPL-2.1-or-later
"""Xcode build phase. Use the Mac allowlist, manifest and byte checks directly."""
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import re
import runpy
import stat
import sys
from zipfile import ZipFile


# Darwin's SF_DATALESS flag marks an offloaded file or directory. Do not
# trigger a download while checking this strictly local build input.
DATALESS = getattr(stat, "SF_DATALESS", 0x40000000)

# The player ZIP contains this script. Pin the kit's checksum document at
# build time to avoid embedding a digest of the source tree inside itself.
IOS = Path(__file__).resolve().parent
ROOT = IOS.parents[1]
ENGINE = "Web/lab/videobench/engine/"
WRITER_SIZE = 759010
WRITER_SHA256 = "e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b"
SUMS = "TRANSPORT-SHA256SUMS.txt"
PACKAGE = {"transport.wasm", "transport-source.zip", "transport-player.zip",
           "TRANSPORT-NOTICE.txt", "TRANSPORT-REBUILD.txt", SUMS}

LINKS = b"""<details id="transport-materials">
    <summary>MPEG-TS source and notices</summary>
    <p>Save these files offline. The player ZIP includes the iPhone, iPad and Mac Catalyst app source.</p>
    <p><a href="./engine/TRANSPORT-NOTICE.txt" download>Notices</a> &middot;
      <a href="./engine/TRANSPORT-REBUILD.txt" download>Rebuild instructions</a> &middot;
      <a href="./engine/TRANSPORT-SHA256SUMS.txt" download>Checksums</a></p>
    <p><a href="./engine/transport-source.zip" download>Writer source (ZIP)</a> &middot;
      <a href="./engine/transport-player.zip" download>Player and Apple app source (ZIP)</a></p>
  </details>"""


def check_transport_build(mac, testflight):
    if testflight:
        required = {"VIDEOBENCH_TRANSPORT_TESTFLIGHT": "YES", "CONFIGURATION": "Release",
                    "ACTION": "install", "CODE_SIGNING_ALLOWED": "YES",
                    "MARKETING_VERSION": "1.8.16", "CURRENT_PROJECT_VERSION": "64",
                    "PRODUCT_BUNDLE_IDENTIFIER": "net.ensomnia.videobench.ios",
                    "PLATFORM_NAME": "macosx" if mac else "iphoneos"}
    else:
        required = {"CONFIGURATION": "Debug", "ACTION": "build", "CODE_SIGNING_ALLOWED": "NO",
                    "PLATFORM_NAME": "macosx" if mac else "iphonesimulator"}
    if mac:
        required["EFFECTIVE_PLATFORM_NAME"] = "-maccatalyst"
    for key, expected in required.items():
        if os.environ.get(key) != expected:
            raise SystemExit("Transport build setting mismatch: " + key + " must be " + expected)


def read_local(path, limit):
    info = path.lstat()
    if (not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit
            or getattr(info, "st_flags", 0) & DATALESS):
        raise SystemExit("Invalid or unavailable local file: " + path.name)
    return path.read_bytes()


def check_hashes(data, parts):
    expected = sorted(f"{sha256(content).hexdigest()}  {name}".encode() for name, content in parts.items())
    if sorted(data.splitlines()) != expected:
        raise SystemExit("Transport checksum list differs from package contents.")


def transport_package(app, mac, check_only=False):
    if os.environ.get("VIDEOBENCH_TRANSPORT_WASM"):
        raise SystemExit("Use the complete VIDEOBENCH_TRANSPORT_PACKAGE instead of a bare module.")
    folder = os.environ.get("VIDEOBENCH_TRANSPORT_PACKAGE")
    testflight = os.environ.get("VIDEOBENCH_TRANSPORT_TESTFLIGHT")
    pin = os.environ.get("VIDEOBENCH_TRANSPORT_SHA256", "")
    if not folder:
        if testflight or pin:
            raise SystemExit("Missing VIDEOBENCH_TRANSPORT_PACKAGE.")
        if any(os.path.lexists(app / ENGINE / name) for name in PACKAGE):
            raise SystemExit("Stale transport assets. Use a clean build directory.")
        return None

    if not check_only:
        check_transport_build(mac, testflight)
    if not re.fullmatch("[0-9a-f]{40}", os.environ.get("VIDEOBENCH_REVISION", "")):
        raise SystemExit("Set VIDEOBENCH_REVISION to the complete archived source revision.")
    root = Path(folder)
    if not root.is_absolute() or root.resolve() != root or not root.is_dir():
        raise SystemExit("Expected a canonical absolute path to a local transport package.")
    if getattr(root.stat(), "st_flags", 0) & DATALESS:
        raise SystemExit("Transport package must be available offline.")
    if {path.name for path in root.iterdir()} != PACKAGE:
        raise SystemExit("Unexpected or missing files in the transport package.")
    document = read_local(root / SUMS, 1024)
    if sha256(document).hexdigest() != pin:
        raise SystemExit("Expected a reviewed VIDEOBENCH_TRANSPORT_SHA256 for " + SUMS)
    parts = {name: read_local(root / name, (128 if name.endswith(".zip") else 2) * 1024 * 1024)
             for name in PACKAGE - {SUMS}}
    check_hashes(document, parts)
    writer = parts["transport.wasm"]
    if len(writer) != WRITER_SIZE or sha256(writer).hexdigest() != WRITER_SHA256:
        raise SystemExit("Unexpected transport writer.")
    for name, terms in (("TRANSPORT-NOTICE.txt", ("FFmpeg", "LGPL")),
                        ("TRANSPORT-REBUILD.txt", ("transport.wasm", "desktop/ios"))):
        if not all(term in parts[name].decode("utf-8") for term in terms):
            raise SystemExit("Incomplete transport material: " + name)
    parts[SUMS] = document
    return parts


def verify_sources(package, files, index):
    # Xcode declares these inputs for both targets. Compare build inputs as
    # well as the archive comment, including when building from extracted ZIPs.
    inputs = IOS / "TransportInputs.xcfilelist"
    paths = ["desktop/ios/stage.py", "desktop/ios/TransportInputs.xcfilelist",
             "desktop/ios/PlayerOutputs.xcfilelist", "desktop/macos/scripts/stage-assets.py",
             "tools/verify.py", "suite.json", "decoder-wasm/build.py", "decoder-wasm/no-host.c"]
    for line in inputs.read_text().splitlines():
        if not line.startswith("$(SRCROOT)/"):
            raise SystemExit("Invalid transport input path.")
        path = Path(os.path.normpath(IOS / line[len("$(SRCROOT)/"):]))
        paths.append(path.relative_to(ROOT).as_posix())
    revision = os.environ["VIDEOBENCH_REVISION"]
    with ZipFile(BytesIO(package["transport-player.zip"])) as source:
        if source.comment != revision.encode() or len(set(source.namelist())) != len(source.infolist()):
            raise SystemExit("Wrong player revision or duplicate source entry.")
        for name in paths:
            if source.read("videobench/" + name) != read_local(ROOT / name, 16 * 1024 * 1024):
                raise SystemExit("Apple build input differs from bundled source: " + name)
        for key, data in files.items():
            if not key.startswith("Web/"):
                continue
            if key == index:
                # Compare the unstamped file. The stamp is applied by player_files().
                data = (ROOT / key[4:]).read_bytes()
            if source.read("videobench/" + key[4:]) != data:
                raise SystemExit("Player differs from bundled source: " + key)
        # Check every writer rebuild input including the FFmpeg tarball
        # already verified by the shared player's decoder checks.
        names = runpy.run_path(str(ROOT / "tools/transport-remux/source_kit.py"))["SOURCES"]
        expected = {name: source.read("videobench/" + name) for name in names}
    with ZipFile(BytesIO(files[ENGINE + "decoder-source.zip"])) as decoder:
        archive = "decoder-wasm/ffmpeg-9.0.1.tar.xz"
        expected[archive] = decoder.read(archive)
    with ZipFile(BytesIO(package["transport-source.zip"])) as writer:
        if sorted(writer.namelist()) != sorted([*expected, "SHA256SUMS"]):
            raise SystemExit("Incomplete or unexpected writer source files.")
        check_hashes(writer.read("SHA256SUMS"), expected)
        for name, data in expected.items():
            if writer.read(name) != data:
                raise SystemExit("Wrong writer source: " + name)


def enable_transport(files, package):
    index = "Web/lab/videobench/index.html"
    marker = b'<meta name="videobench-queue" content="static">'
    editor = b'<div id="encoder-editor"></div>'
    if (files[index].count(marker) != 1 or files[index].count(editor) != 1
            or b'videobench-transport' in files[index] or b'videobench-local-hls' in files[index]
            or any(ENGINE + name in files for name in PACKAGE)):
        raise SystemExit("Unexpected player layout or pre-existing transport flag.")

    verify_sources(package, files, index)
    digest = WRITER_SHA256.encode()
    if (b"const expected='" + digest + b"';" not in files[ENGINE + "transport-output.js"]
            or b"transport.wasm?v=" + digest[:8] not in files[ENGINE + "transport-output.js"]
            or b"transport-output.js?v=" + digest[:8] not in files["Web/lab/videobench/bench.js"]):
        raise SystemExit("Transport worker and module pins disagree.")
    bench = files["Web/lab/videobench/bench.js"]
    if (b"import('./hls-local.js')" not in bench or b"'apple-trial'" not in bench
            or b"from './hls-zip.js'" not in files.get("Web/lab/videobench/hls-local.js", b"")
            or not files.get("Web/lab/videobench/hls-zip.js")):
        raise SystemExit("Missing local HLS packaging support.")
    flag = b'<meta name="videobench-transport" content="' + digest[:8] + b'">'
    flag += b'\n<meta name="videobench-local-hls" content="apple-trial">'
    files[index] = files[index].replace(marker, marker + b'\n' + flag).replace(editor, editor + b'\n  ' + LINKS)
    files.update({ENGINE + name: data for name, data in package.items()})
    records = [{"path": key[4:], "size": len(data), "sha256": sha256(data).hexdigest()}
               for key, data in sorted(files.items()) if key.startswith("Web/")]
    manifest = json.loads(files["release-manifest.json"])
    manifest["files"] = records
    revision = sha256(json.dumps(records, sort_keys=True, separators=(",", ":")).encode())
    manifest["upstreamRevision"] = "sha256:" + revision.hexdigest()
    manifest["provenance"] = "Shared player " + os.environ["VIDEOBENCH_REVISION"] + " with local MPEG-TS writer, HLS ZIP and offline source"
    files["release-manifest.json"] = (json.dumps(manifest, indent=2, sort_keys=True) + "\n").encode()


if __name__ == "__main__":
    check_only = sys.argv[1:2] == ["--check"]
    if len(sys.argv) != (3 if check_only else 2):
        raise SystemExit("Usage: stage.py [--check] APP_RESOURCES | --update-list")
    app = Path(sys.argv[-1])
    # Catalyst uses Contents/Resources inside the Mac app. Validate both
    # bundle layouts before creating any subdirectories or writing assets.
    mac = app.parts[-2:] == ("Contents", "Resources")
    bundle = app.parent.parent if mac else app
    if sys.argv[1:] != ["--update-list"] and (
        bundle.suffix != ".app" or bundle.is_symlink() or
        (mac and (app.is_symlink() or app.parent.is_symlink()))
    ):
        raise SystemExit("Expected the generated application resources")
    shared = runpy.run_path(str(Path(__file__).resolve().parents[1] / "macos/scripts/stage-assets.py"))
    package = None if sys.argv[1:] == ["--update-list"] else transport_package(app, mac, check_only)
    files = shared["player_files"]()
    if package:
        enable_transport(files, package)
    # Xcode permits writes to each declared output. Listing just Web/
    # does not grant the build phase access to nested player files.
    # Declare optional paths to the sandbox without emitting files by default.
    paths = {Path(key) for key in files} | {Path(ENGINE + name) for name in PACKAGE}
    paths.update(d for key in files for d in Path(key).parents if d != Path("."))
    prefix = "$(TARGET_BUILD_DIR)/$(UNLOCALIZED_RESOURCES_FOLDER_PATH)/"
    listing = "".join(prefix + key.as_posix() + "\n" for key in sorted(paths))
    output = Path(__file__).with_name("PlayerOutputs.xcfilelist")
    if sys.argv[1:] == ["--update-list"]:
        output.write_text(listing)
        raise SystemExit(0)
    if listing != output.read_text():
        raise SystemExit("Refresh Xcode outputs with python3 -IB desktop/ios/stage.py --update-list")
    if check_only:
        shared["check"](app, files)
        print("Verified Apple resources against the expected player and release manifest.")
        raise SystemExit(0)
    for name, data in files.items():
        path = app / name
        if path.is_symlink() or any(p.is_symlink() for p in path.parents if app in p.parents):
            raise SystemExit("Unexpected symlink in iOS bundle")
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists() or path.read_bytes() != data:
            path.write_bytes(data)
    # A renamed or retired file left by an incremental build requires a clean build.
    shared["check"](app, files)
    print("Verified iOS player and shared release manifest.")
