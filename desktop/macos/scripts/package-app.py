#!/usr/bin/env python3
"""Package a local VideoBench build and verify the extracted app before replacing the ZIP."""
import argparse
from hashlib import sha256
from pathlib import Path
import shutil
import stat
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]


def copy_bundle(app, clean):
    # iCloud may add FinderInfo after signing. Copy only data and permissions
    # outside the synced folder without changing or re-signing the original.
    if app.name != "VideoBench.app" or app.is_symlink() or not app.is_dir():
        raise SystemExit(f"Expected a local VideoBench.app directory: {app}")
    clean.mkdir()
    for path in sorted(app.rglob("*")):
        target = clean / path.relative_to(app)
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise SystemExit(f"Unexpected item in application bundle: {path}")
        if path.is_dir():
            target.mkdir()
        else:
            shutil.copy(path, target)


CANDLE = "Contents/Helpers/videobench-candle"


VERIFIER = "Contents/Frameworks/libvbcheck.dylib"


def verify_code_inventory(app, candle_sha256, verifier_sha256=None):
    expected = {"Contents/MacOS/VideoBench", "Contents/Helpers/transport-iat",
                "Contents/Frameworks/libgvbavformat.dylib"}
    if candle_sha256 is not None:
        expected.add(CANDLE)
    if verifier_sha256 is not None:
        expected.add(VERIFIER)
    elif (app / VERIFIER).exists() or (app / "Contents/Resources/Verifier").exists():
        raise SystemExit("Supply --verifier-sha256 for the reviewed local verifier")
    files = list(app.rglob("*"))
    if app.is_symlink() or any(p.is_symlink() or not (p.is_dir() or p.is_file()) for p in files):
        raise SystemExit("Unexpected application bundle object")
    if any(p.suffix.lower() == ".gguf" or p.name.lower() == "tokenizer.json" for p in files):
        raise SystemExit("Do not include Candle model files in the app")
    actual = {p.relative_to(app).as_posix() for p in files if p.is_file() and p.stat().st_mode & 0o111}
    if actual != expected or (app / CANDLE).exists() != (candle_sha256 is not None):
        raise SystemExit("Unexpected or missing application executable")
    if verifier_sha256 is not None:
        import runpy
        runpy.run_path(str(ROOT / "build.py"))["verify_verifier"](
            app / "Contents", verifier_sha256, expected)
    if candle_sha256 is None:
        return
    helper = app / CANDLE
    if not helper.stat().st_mode & stat.S_IXUSR or sha256(helper.read_bytes()).hexdigest() != candle_sha256:
        raise SystemExit("Reviewed ad hoc Candle helper SHA-256 mismatch")
    architectures = ["arm64", "x86_64"]
    for target in (helper, app / "Contents/MacOS/VideoBench"):
        if sorted(subprocess.check_output(["/usr/bin/lipo", "-archs", target], text=True).split()) != architectures:
            raise SystemExit("Expected universal Candle helper and app")
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", "--all-architectures", helper], check=True)
    for arch in architectures:
        signature = subprocess.check_output(["/usr/bin/codesign", "-d", "--arch", arch, "-vvv", helper],
                                            stderr=subprocess.STDOUT, text=True).splitlines()
        if ("Identifier=net.ensomnia.videobench.desktop.videobench-candle" not in signature
                or "Signature=adhoc" not in signature):
            raise SystemExit("Unexpected local Candle helper signature")
        listing = subprocess.check_output(["/usr/bin/otool", "-arch", arch, "-L", helper], text=True)
        links = [line.strip().split(" (compatibility version")[0] for line in listing.splitlines()
                 if line.startswith("\t")]
        if not links or not all(lib.startswith(("/usr/lib/", "/System/Library/")) for lib in links):
            raise SystemExit("Unexpected Candle library dependency")


def verify_file_ts_notices(app):
    notices = app / "Contents/Resources/Notices/file-ts"
    if notices.is_symlink() or notices.parent.is_symlink():
        raise SystemExit("Unexpected file writer notice directory")
    for name in ("FILE-TS-CONTRIBUTIONS.txt", "COPYING.LESSER-2.1"):
        path = notices / name
        source = ROOT.parents[1] / "docs/file-ts" / name
        if (source.is_symlink() or not source.is_file() or not source.stat().st_size
                or path.is_symlink() or not path.is_file() or path.read_bytes() != source.read_bytes()):
            raise SystemExit(f"Missing or stale file writer notice {name}")


def verify(app, candle_sha256=None, verifier_sha256=None):
    verify_code_inventory(app, candle_sha256, verifier_sha256)
    verify_file_ts_notices(app)
    if candle_sha256 is not None:
        import runpy
        runpy.run_path(str(ROOT.parents[1] / "tools/candle_materials.py"))["materials"](app / "Contents")
    directory = app / "Contents/Resources/Experiment"
    expected = {"framealign-lab","framealign-lab.example.json","encode-variants.py","quick-encode.py","scan_prepare.py", "luma_evidence.py", "picture_plan.py", "precision_evidence.py", "scaled_vmaf.py", "timeline_review.py", "motion_evidence.py"}
    if directory.is_symlink() or {p.name for p in directory.iterdir()} != expected:
        raise SystemExit("Check native experiment resources")
    for name in expected:
        source = ROOT / "scripts" if name == "quick-encode.py" else ROOT.parents[1] / "tools"
        if (directory / name).read_bytes() != (source / name).read_bytes():
            raise SystemExit(f"Stale experiment tool {name}")
    if not (app / "Contents/MacOS/VideoBench").stat().st_mode & stat.S_IXUSR:
        raise SystemExit("Missing executable permission on VideoBench")
    stream = app / "Contents/Resources/Receivers/sample.py"
    if stream.is_symlink() or stream.read_bytes() != (ROOT.parents[1] / "tools/live-sample/sample.py").read_bytes():
        raise SystemExit("Missing or stale protocol receiver")
    helper = app / "Contents/Helpers/transport-iat"
    if helper.is_symlink() or not helper.is_file() or not helper.stat().st_mode & stat.S_IXUSR:
        raise SystemExit("Missing live receiver")
    architectures = subprocess.check_output(["lipo", "-archs", app / "Contents/MacOS/VideoBench"], text=True).split()
    library = app / "Contents/Frameworks/libgvbavformat.dylib"
    if not library.is_file() or library.is_symlink():
        raise SystemExit("Missing bundled SRT library")
    notices = stream.parent / "Notices"
    for name in ("build-srt.py", "SRT-BUILD.txt", "FFmpeg-LGPL-2.1.txt", "SRT-MPL-2.0.txt"):
        if (notices / name).is_symlink() or not (notices / name).read_bytes():
            raise SystemExit("Missing SRT notice or rebuild script")
    if (notices / "build-srt.py").read_bytes() != (ROOT / "scripts/build-srt.py").read_bytes():
        raise SystemExit("Stale SRT rebuild instructions")
    if not architectures:
        raise SystemExit("Missing application architectures")
    for binary in (library, helper):
        for arch in architectures:
            subprocess.run(["lipo", binary, "-verify_arch", arch], check=True)
        subprocess.run(["codesign", "--verify", "--strict", binary], check=True)
    subprocess.run([sys.executable, ROOT / "scripts/stage-assets.py", "--check",
                    app / "Contents/Resources"], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=ROOT / "build/VideoBench.app")
    parser.add_argument("--candle-sha256", help="Require the reviewed ad hoc universal Candle helper digest")
    parser.add_argument("--verifier-sha256", help="Reviewed ad hoc libvbcheck.dylib SHA-256")
    args = parser.parse_args()
    app = args.app.absolute()
    output = app.parent / "VideoBench-macOS.zip"
    if output.is_symlink():
        raise SystemExit("Refusing to replace a symlink")
    with TemporaryDirectory() as temp, TemporaryDirectory(dir=app.parent) as adjacent:
        clean = Path(temp) / app.name
        copy_bundle(app, clean)
        verify(clean, args.candle_sha256, args.verifier_sha256)
        staged = Path(adjacent) / output.name
        with ZipFile(staged, "x") as archive:
            for path in sorted(clean.rglob("*")):
                if path.is_file():
                    # Preserve Unix permissions without build timestamps.
                    info = ZipInfo(path.relative_to(clean.parent).as_posix())
                    info.create_system = 3
                    info.external_attr = (stat.S_IFREG | (path.stat().st_mode & 0o777)) << 16
                    archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
        extracted = Path(temp) / "extracted"
        subprocess.run(["/usr/bin/ditto", "-x", "-k", staged, extracted], check=True)
        verify(extracted / app.name, args.candle_sha256, args.verifier_sha256)
        digest = sha256(staged.read_bytes()).hexdigest()
        staged.replace(output)
    print(output)
    print("SHA256", digest)


if __name__ == "__main__":
    main()
