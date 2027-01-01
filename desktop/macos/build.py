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
BUILD = "40.0"
# The standalone Mac app can advance independently of the coordinated suite.
# Explicitly name the player for that native release, independent of web patches.
NATIVE_PLAYER = "2.0.0"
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


VERIFIER = "Frameworks/libvbcheck.dylib"
VERIFIER_ID = IDENTIFIER + ".libvbcheck"
VERIFIER_LINK = "@rpath/libvbcheck.dylib"
VERIFIER_RPATH = "@executable_path/../Frameworks"
UNIVERSAL = ("arm64", "x86_64")


def check_pin(path, pin):
    if (not re.fullmatch("[0-9a-f]{64}", pin or "") or path.is_symlink()
            or not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != pin):
        raise SystemExit("Supply the reviewed libvbcheck.dylib SHA-256 for this stage.")


def system_path(value):
    return (value.startswith(("/usr/lib/", "/System/Library/"))
            and ".." not in Path(value).parts and "homebrew" not in value.lower())


def check_links(path):
    library = path.name == "libvbcheck.dylib"
    main = path.name == "VideoBench"
    expected_ids = [VERIFIER_LINK] if library else []
    if path.name == "libgvbavformat.dylib":
        expected_ids = ["@rpath/" + path.name]

    def output(tool, *args):
        return subprocess.check_output(["/usr/bin/" + tool, *args, path], text=True)

    if sorted(output("lipo", "-archs").split()) != list(UNIVERSAL):
        raise SystemExit(f"Expected exactly arm64 and x86_64 in {path.name}")
    for arch in UNIVERSAL:
        commands = output("otool", "-arch", arch, "-l")
        links, ids, rpaths = [], [], []
        for block in re.split(r"(?m)^Load command \d+\s*$", commands)[1:]:
            cmd = re.search(r"(?m)^\s*cmd (\S+)", block)
            if not cmd:
                raise SystemExit(f"Unreadable load command in {path.name}")
            kind = cmd[1]
            if kind == "LC_RPATH":
                values = rpaths
            elif kind == "LC_ID_DYLIB":
                values = ids
            elif kind.endswith("_DYLIB"):
                values = links
            else:
                continue
            value = re.search(r"(?m)^\s*(?:path|name) (.+) \(offset \d+\)$", block)
            if not value:
                raise SystemExit(f"Unreadable {kind} in {path.name}")
            if values is links and value[1] == VERIFIER_LINK and kind != "LC_LOAD_DYLIB":
                raise SystemExit("Link the verifier directly as a required dependency")
            values.append(value[1])
        if (ids != expected_ids
                or [v for v in links if not system_path(v)] != ([VERIFIER_LINK] if main else [])
                or [v for v in rpaths if not system_path(v)] != ([VERIFIER_RPATH] if main else [])
                or not links or "/opt/homebrew" in commands or "/usr/local/" in commands):
            raise SystemExit(f"Review verifier install name, dependencies and rpaths in {path.name} ({arch})")
        if library:
            symbols = set(output("nm", "-arch", arch, "-gjU").split())
            if not {"_vb_inspect", "_vb_stream", "_vb_audio"} <= symbols:
                raise SystemExit(f"Rebuild verifier with all required exports for {arch}")


def binary_payload(path):
    with path.open("rb") as stream:
        magic = stream.read(4)
    return (path.suffix.lower() in {".dylib", ".so", ".bundle", ".o", ".a"}
            or magic in (b"\x7fELF", b"!<ar")
            or magic.hex() in {"feedface", "cefaedfe", "feedfacf", "cffaedfe",
                               "cafebabe", "bebafeca", "cafebabf", "bfbafeca"})


def rebuild_files(root):
    # Keep the complete rebuild tree as data. Never follow links or copy modes.
    if root.is_symlink() or not root.is_dir():
        raise SystemExit("Supply a real verifier rebuild directory")
    files = []
    for entry in sorted(root.iterdir()):
        if entry.is_symlink() or "\\" in entry.name or entry.name.startswith("."):
            raise SystemExit(f"Remove unsafe verifier rebuild entry {entry.name}")
        if entry.is_dir():
            files.extend(rebuild_files(entry))
        elif (entry.is_file() and not binary_payload(entry)
              and entry.suffix.lower() != ".gguf" and entry.name.lower() != "tokenizer.json"):
            files.append(entry)
        else:
            raise SystemExit(f"Review incompatible verifier rebuild file {entry.name}")

    return files


def verify_verifier(contents, pin, expected, *, distribution=False):
    # Executable bits alone miss a library or object disguised as a resource.
    for path in contents.rglob("*"):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise SystemExit(f"Review unsafe bundle entry {path.name}")
        if path.is_file() and path.relative_to(contents.parent).as_posix() not in expected:
            if path.stat().st_mode & 0o111 or binary_payload(path):
                raise SystemExit(f"Review unexpected binary {path.name} before packaging or signing")
    lib = contents / VERIFIER
    materials = contents / "Resources/Verifier"
    if (materials.is_symlink() or not materials.is_dir()
            or set(materials.iterdir()) != {materials / "rebuild"}):
        raise SystemExit("Expected Verifier/rebuild materials only")
    files = rebuild_files(materials / "rebuild")
    if not files or not any(p.stat().st_size for p in files):
        raise SystemExit("Supply nonempty verifier rebuild materials")
    if any(p.stat().st_mode & 0o111 for p in files):
        raise SystemExit("Verifier rebuild files must be non-executable data")
    if not distribution:
        check_pin(lib, pin)
    if not lib.stat().st_mode & 0o100:
        raise SystemExit("Missing verifier executable permission")
    for item in sorted(expected):
        check_links(contents.parent / item)
    run("/usr/bin/codesign", "--verify", "--strict", "--all-architectures", lib)
    if not distribution:
        for arch in UNIVERSAL:
            lines = subprocess.check_output(["/usr/bin/codesign", "-d", "--arch", arch,
                                             "-vvv", lib], stderr=subprocess.STDOUT, text=True).splitlines()
            if "Signature=adhoc" not in lines or "Identifier=" + VERIFIER_ID not in lines:
                raise SystemExit("Unexpected local verifier signature")


def stage_verifier(contents, kit, pin):
    if not kit.is_absolute() or any(p.is_symlink() for p in (kit, *kit.parents)):
        raise SystemExit("Supply an absolute verifier kit path without symlinks")
    source = kit / "libvbcheck.dylib"
    check_pin(source, pin)
    check_links(source)
    tree = kit / "rebuild"
    files = rebuild_files(tree)
    if not any(p.stat().st_size for p in files):
        raise SystemExit("Supply nonempty verifier rebuild materials")
    lib = contents / VERIFIER
    materials = contents / "Resources/Verifier"
    if lib.parent.is_symlink() or materials.parent.is_symlink():
        raise SystemExit("Unsafe verifier destination")
    materials.mkdir()
    for entry in files:
        target = materials / entry.relative_to(kit)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("xb") as out:
            out.write(entry.read_bytes())
        target.chmod(0o644)
    with lib.open("xb") as out:
        out.write(source.read_bytes())
    check_pin(lib, pin)
    lib.chmod(0o755)
    run("/usr/bin/codesign", "--force", "--sign", "-", "--timestamp=none",
        "--identifier", VERIFIER_ID, lib)
    return hashlib.sha256(lib.read_bytes()).hexdigest()


def libav_delivery_flags(staging, arch, prefix):
    """Link the local delivery verifier into the standalone app executable."""
    source = ROOT.parents[1] / "tools/libav-b"
    include = prefix / "include"
    libraries = prefix / "lib"
    for name in ("avformat", "avcodec", "avutil"):
        run("lipo", libraries / f"lib{name}.dylib", "-verify_arch", arch)
    obj = staging / f"libav-delivery-{arch}.o"
    run("xcrun", "clang", "-target", arch + "-apple-macos" + MINIMUM,
        "-std=c11", "-O2", "-I", include, "-c", source / "inspect.c", "-o", obj)
    return ["-D", "VB_LIBAV_CHECK", "-I", source, obj, "-L", libraries,
            "-Xlinker", "-rpath", "-Xlinker", libraries, "-lavformat", "-lavcodec", "-lavutil"]


def make_app(staging, architectures, preview, *, development_helper=None, with_candle=False,
             libav_prefix=None):
    # The normal build and --preview CLI never take a helper path. Separate
    # local development tooling can opt in while testing an unreleased CLI.
    if with_candle and (development_helper is not None or architectures != ["arm64", "x86_64"]):
        raise ValueError("Build Candle separately from development and single-architecture apps")
    if development_helper is not None and (not preview or architectures != ["arm64"]):
        raise ValueError("The VMAF development bundle is a separate arm64 preview")
    if libav_prefix is not None and (not preview or len(architectures) != 1):
        raise ValueError("Local libav delivery requires a single-architecture preview")
    kit = os.environ.get("VIDEOBENCH_VERIFIER_KIT")
    pin = os.environ.get("VIDEOBENCH_VERIFIER_SHA256")
    if kit is not None or pin is not None:
        if not kit or not Path(kit).is_absolute() or not re.fullmatch("[0-9a-f]{64}", pin or ""):
            raise ValueError("Set absolute VIDEOBENCH_VERIFIER_KIT and VIDEOBENCH_VERIFIER_SHA256 together")
        if preview or tuple(architectures) != UNIVERSAL:
            raise ValueError("Unset verifier kit and SHA for previews or single-architecture builds")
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
    if kit is not None:
        local_pin = stage_verifier(contents, Path(kit), pin)
        flags = ["-D", "VB_LIBAV_CHECK", "-I", ROOT.parents[1] / "tools/libav-b",
                 "-L", contents / "Frameworks", "-lvbcheck",
                 "-Xlinker", "-rpath", "-Xlinker", VERIFIER_RPATH]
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
        delivery = libav_delivery_flags(staging, arch, libav_prefix) if libav_prefix is not None else []
        run("xcrun", "swiftc", "-j", "2", "-O", *flags, *delivery, "-target", arch + "-apple-macos" + MINIMUM,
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
    if kit is not None:
        expected = {"Contents/MacOS/VideoBench", "Contents/Helpers/transport-iat",
                    "Contents/Frameworks/libgvbavformat.dylib", "Contents/" + VERIFIER}
        if with_candle:
            expected.add("Contents/Helpers/videobench-candle")
        verify_verifier(contents, local_pin, expected)
        print("Verifier ad hoc library SHA256", local_pin)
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
    parser.add_argument("--libav-prefix", type=Path, help="Link a local FFmpeg installation into a standalone preview")
    args = parser.parse_args()
    arches = ["arm64", "x86_64"] if args.arch == "universal" else [args.arch]
    if args.libav_prefix is not None and (not args.preview or len(arches) != 1):
        parser.error("--libav-prefix requires --preview and an explicit architecture")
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
        staged = make_app(Path(tmp), arches, args.preview, with_candle=args.with_candle,
                          libav_prefix=args.libav_prefix.resolve(strict=True) if args.libav_prefix else None)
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
