#!/usr/bin/env python3
"""Build a local VideoBench app from this checkout using Apple's command-line tools."""
import argparse
import hashlib
import json
from pathlib import Path
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "scripts/stage-assets.py"
IDENTIFIER = "net.ensomnia.videobench.desktop"
BUILD = "38.0"
# The standalone Mac app can advance independently of the coordinated suite.
# Explicitly name the player for that native release, independent of web patches.
NATIVE_PLAYER = "1.8.0"
PREVIEW_ID = IDENTIFIER + ".preview.b" + BUILD.replace(".", "-")
MINIMUM = "14.0"


def native_version_allowed(suite, player, declared=NATIVE_PLAYER):
    """Allow a distinct native minor only with an explicit source release target."""
    version = suite["version"]
    maintenance = suite["browser_matcher"].get("player_maintenance")
    if maintenance is not None and player != maintenance:
        return False
    if player == version:
        return True
    if suite["stage"] != "stable" or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", player):
        return False
    major, minor, patch = map(int, version.split("."))
    p_major, p_minor, p_patch = map(int, player.split("."))
    if (p_major, p_minor) == (major, minor):
        return p_patch > patch
    return (player == declared and p_major == major and p_minor > minor
            and "player_maintenance" not in suite["browser_matcher"])


def run(*args):
    subprocess.run(args, check=True)


def strip_metadata(app):
    # Finder may tag the root again on a rename in an iCloud directory.
    for attr in ("com.apple.FinderInfo", "com.apple.ResourceFork"):
        subprocess.run(["/usr/bin/xattr", "-r", "-d", attr, app],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def verify_slices(binary, architectures):
    # Xcode 27 lipo treats a second architecture as an extra input file.
    for arch in architectures:
        run("lipo", binary, "-verify_arch", arch)


def build_receiver(staging, contents, architectures):
    """Compile from the same tree, outside the WebKit asset directory."""
    source = ROOT.parents[1] / "tools/transport-iat/main.rs"
    helper = contents / "Helpers/transport-iat"
    helper.parent.mkdir(exist_ok=True)
    slices = []
    for arch in architectures:
        target = {"arm64": "aarch64", "x86_64": "x86_64"}[arch] + "-apple-darwin"
        # A standalone rustc installation may keep the cross target separate.
        sysroot = os.environ.get("RUST_SYSROOT_" + arch.upper())
        flags = ["--sysroot", sysroot] if sysroot else []
        part = staging / ("transport-iat-" + arch)
        run("rustc", "--target", target, *flags, "--edition=2021", "-O",
            "--remap-path-prefix=" + str(ROOT.parents[1]) + "=.",
            "-C", "strip=symbols", "-D", "warnings", source, "-o", part)
        slices.append(part)
    run("lipo", "-create", *slices, "-output", helper)
    helper.chmod(0o755)
    verify_slices(helper, architectures)
    run("codesign", "--force", "--sign", "-", "--timestamp=none", helper)
    run("codesign", "--verify", "--strict", helper)


def build_candle(staging, contents, architectures):
    """Compile only the checked-in helper. No external binaries or model files."""
    if architectures != ["arm64", "x86_64"]:
        raise SystemExit("Candle requires a universal standalone Mac build.")
    source = ROOT.parents[1] / "tools/candle-native"
    if not (ROOT / "Sources/CandleBridge.swift").is_file() or not (source / "Cargo.lock").is_file():
        raise SystemExit("The reviewed native Candle adapter and locked runner are required.")
    import runpy
    runpy.run_path(str(ROOT.parents[1] / "tools/candle_materials.py"))["materials"](contents, stage=True)
    target_dir = staging / "candle-target"
    cargo_home = Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo")).resolve()
    slices = []
    for arch, target in (("arm64", "aarch64-apple-darwin"), ("x86_64", "x86_64-apple-darwin")):
        flags = ["--remap-path-prefix=" + str(ROOT.parents[1]) + "=.",
                 "--remap-path-prefix=" + str(cargo_home) + "=/cargo"]
        sysroot = os.environ.get("RUST_SYSROOT_" + arch.upper())
        if sysroot:
            flags += ["--sysroot=" + sysroot, "--remap-path-prefix=" + sysroot + "=/rust"]
        env = dict(os.environ, CARGO_ENCODED_RUSTFLAGS="\x1f".join(flags))
        subprocess.run(["cargo", "build", "--locked", "--offline", "--release", "-j", "2",
                        "--target", target, "--target-dir", target_dir],
                       cwd=source, check=True, env=env)
        slices.append(target_dir / target / "release/videobench-candle")
    return stage_candle(contents, slices)


def stage_candle(contents, slices):
    helper = contents / "Helpers/videobench-candle"
    helper.parent.mkdir(exist_ok=True)
    if helper.exists() or helper.is_symlink() or helper.parent.is_symlink():
        raise SystemExit("Expected a fresh Candle helper destination.")
    if len(slices) != 2 or any(p.is_symlink() or not p.is_file() for p in slices):
        raise SystemExit("Both Candle helper builds are required.")
    run("/usr/bin/lipo", "-create", *slices, "-output", helper)
    helper.chmod(0o755)
    verify_slices(helper, ["arm64", "x86_64"])
    run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none",
        "--identifier", IDENTIFIER + ".videobench-candle", helper)
    run("/usr/bin/codesign", "--verify", "--strict", "--all-architectures", helper)
    digest = hashlib.sha256(helper.read_bytes()).hexdigest()
    print("Candle ad hoc helper SHA256", digest)
    return digest


def bundle_srt(staging, contents, architectures):
    sources = Path(os.environ.get("GVB_SRT_SOURCES", ROOT / "build/sources"))
    output = staging / "srt"
    run(sys.executable, ROOT / "scripts/build-srt.py", "--sources", sources,
        "--arch", "universal" if len(architectures) > 1 else architectures[0],
        "--output", output)
    library = contents / "Frameworks/libgvbavformat.dylib"
    library.parent.mkdir(exist_ok=True)
    shutil.copyfile(output / library.name, library)
    library.chmod(0o755)
    verify_slices(library, architectures)
    run("codesign", "--force", "--sign", "-", "--timestamp=none", library)
    shutil.copytree(output / "Notices", contents / "Resources/Receivers/Notices")


def make_app(staging, architectures, preview, *, development_helper=None, with_candle=False):
    # The normal build and --preview CLI never take a helper path. Separate
    # local development tooling can opt in while testing an unreleased CLI.
    if with_candle and (development_helper is not None or architectures != ["arm64", "x86_64"]):
        raise ValueError("Build Candle separately from development and single-architecture apps")
    if development_helper is not None and (not preview or architectures != ["arm64"]):
        raise ValueError("The VMAF development bundle is a separate arm64 preview")
    app = staging / "VideoBench.app"
    contents = app / "Contents"
    resources = contents / "Resources"
    binary = contents / "MacOS/VideoBench"
    binary.parent.mkdir(parents=True)
    run(sys.executable, ASSETS, resources)
    manifest = json.loads((resources / "release-manifest.json").read_bytes())
    player = manifest["upstreamUIVersion"]
    suite = json.loads((ROOT.parents[1] / "suite.json").read_bytes())
    if not preview and not native_version_allowed(suite, player):
        raise SystemExit(f"Check the Mac player version {player} against suite {suite['version']} before packaging.")
    # The shared packet reader includes contributions listed in this notice,
    # even when the optional full-file writer is absent. Keep these outside Web.
    notices = resources / "Notices" / "file-ts"
    notices.mkdir(parents=True)
    for name in ("FILE-TS-CONTRIBUTIONS.txt", "COPYING.LESSER-2.1"):
        source = ROOT.parents[1] / "docs/file-ts" / name
        if source.is_symlink() or not source.is_file() or not source.stat().st_size:
            raise SystemExit(f"Missing file writer notice {name}")
        shutil.copyfile(source, notices / name)
    build_receiver(staging, contents, architectures)
    if with_candle:
        build_candle(staging, contents, architectures)
    streams = resources / "Receivers"
    streams.mkdir()
    sampler = ROOT.parents[1] / "tools/live-sample/sample.py"
    if sampler.is_symlink() or not sampler.is_file():
        raise SystemExit("Missing stream sampler")
    shutil.copyfile(sampler, streams / "sample.py")
    bundle_srt(staging, contents, architectures)
    # Local experiment tools stay outside the assets served through WebKit.
    experiment = resources / "Experiment"
    experiment.mkdir()
    for filename in ("framealign-lab", "framealign-lab.example.json", "encode-variants.py", "scan_prepare.py", "luma_evidence.py", "picture_plan.py", "precision_evidence.py", "scaled_vmaf.py", "timeline_review.py", "motion_evidence.py"):
        source = ROOT.parents[1] / "tools" / filename
        if source.is_symlink() or not source.is_file():
            raise SystemExit(f"Missing experiment tool {filename}")
        shutil.copyfile(source, experiment / filename)
    shutil.copyfile(ROOT / "scripts/quick-encode.py", experiment / "quick-encode.py")
    version = player.split("-")[0]
    run("iconutil", "-c", "icns", ROOT / "Artwork/VideoBench.iconset",
        "-o", resources / "VideoBench.icns")
    name = "Perception Studio Preview " + BUILD if preview else "Perception Studio"
    info = {
        "CFBundleIdentifier": PREVIEW_ID if preview else IDENTIFIER,
        "CFBundleName": name,
        "CFBundleDisplayName": name,
        "CFBundleExecutable": "VideoBench",
        "CFBundlePackageType": "APPL",
        "CFBundleIconFile": "VideoBench.icns",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": BUILD,
        "LSMinimumSystemVersion": MINIMUM,
        "LSApplicationCategoryType": "public.app-category.video",
        "NSHighResolutionCapable": True,
        "NSPrincipalClass": "NSApplication",
        "NSSupportsAutomaticGraphicsSwitching": True,
        "NSCameraUsageDescription": "Preview your camera and record a clip for the selected VideoBench deck.",
        "NSMicrophoneUsageDescription": "Include microphone audio when you enable sound for a VideoBench camera preview or recording.",
        "NSLocalNetworkUsageDescription": "Receive your selected stream, measure arrival timing and send a test signal on a network you choose.",
        "NSAppTransportSecurity": {"NSAllowsLocalNetworking": True},
        "NSHumanReadableCopyright": "Perception Studio by Christi Kennedy / Ensomnia Labs. "
                                    "FrameAlign LGPL-2.1-or-later. See bundled notices and source.",
    }
    flags = []
    if development_helper is not None:
        if (development_helper.is_symlink() or not development_helper.is_file()
                or not 0 < development_helper.stat().st_size <= 32 * 1024 * 1024):
            raise ValueError("Expected the trusted development FrameAlign executable")
        helper = contents / "Helpers/framealign"
        helper.parent.mkdir(exist_ok=True)
        shutil.copyfile(development_helper, helper)
        helper.chmod(0o755)
        run("lipo", helper, "-verify_arch", "arm64")
        run("codesign", "--verify", "--strict", helper)
        name = "Perception Studio VMAF Development"
        info.update(CFBundleName=name, CFBundleDisplayName=name,
                    CFBundleIdentifier=IDENTIFIER + ".preview.vmaf",
                    CFBundleVersion="1", CFBundleShortVersionString="0.0.1",
                    VideoBenchDevelopmentHelperSHA256=hashlib.sha256(helper.read_bytes()).hexdigest())
        flags = ["-D", "VMAF_DEVELOPMENT"]
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    slices = []
    for arch in architectures:
        target = staging / ("VideoBench-" + arch)
        run("xcrun", "swiftc", "-j", "2", "-O", *flags, "-target", arch + "-apple-macos" + MINIMUM,
            "-module-cache-path", os.environ.get("SWIFT_MODULE_CACHE_PATH", staging / "ModuleCache"), *sorted((ROOT / "Sources").glob("*.swift")),
            "-framework", "AppKit", "-framework", "WebKit",
            "-o", target)
        slices.append(target)
    if len(slices) == 1:
        shutil.copy(slices[0], binary)
    else:
        run("lipo", "-create", *slices, "-output", binary)
    binary.chmod(0o755)
    verify_slices(binary, architectures)
    strip_metadata(app)
    run("codesign", "--force", "--sign", "-", "--timestamp=none", app)
    run("codesign", "--verify", "--deep", "--strict", app)
    run(sys.executable, ASSETS, "--check", resources)
    print("Mac build", BUILD if development_helper is None else "VMAF development", *architectures, manifest["upstreamRevision"])
    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=["arm64", "x86_64", "universal"], default="universal")
    parser.add_argument("--output-dir", choices=["build", "dist"], default="build")
    parser.add_argument("--with-candle", action="store_true",
                        help="Build the native local answer helper offline, without model files")
    parser.add_argument("--preview", action="store_true", help="Use a separate app identity for side-by-side testing")
    args = parser.parse_args()
    arches = ["arm64", "x86_64"] if args.arch == "universal" else [args.arch]
    dest = ROOT / args.output_dir
    app = dest / "VideoBench.app"
    if dest.is_symlink() or app.is_symlink():
        raise SystemExit("Refusing to build through a symlink")
    dest.mkdir(exist_ok=True)
    if app.exists():
        previous = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        if previous.get("CFBundleIdentifier") != (PREVIEW_ID if args.preview else IDENTIFIER):
            raise SystemExit("Another application occupies the output directory")
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        staged = make_app(Path(tmp), arches, args.preview, with_candle=args.with_candle)
        previous = dest / "VideoBench.previous.app"
        if previous.exists() or previous.is_symlink():
            raise SystemExit("Review the previous backup in " + str(previous))
        if app.exists():
            app.rename(previous)
        try:
            staged.rename(app)
            strip_metadata(app)
            run("codesign", "--verify", "--deep", "--strict", app)
        except (OSError, subprocess.CalledProcessError):
            if not staged.exists():
                app.rename(staged)
            if previous.exists():
                previous.rename(app)
            raise
        if previous.exists():
            shutil.rmtree(previous)
    print(app)


if __name__ == "__main__":
    main()
