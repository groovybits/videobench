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


def verify(app):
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
    app = parser.parse_args().app.absolute()
    output = app.parent / "VideoBench-macOS.zip"
    if output.is_symlink():
        raise SystemExit("Refusing to replace a symlink")
    with TemporaryDirectory() as temp, TemporaryDirectory(dir=app.parent) as adjacent:
        clean = Path(temp) / app.name
        copy_bundle(app, clean)
        verify(clean)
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
        verify(extracted / app.name)
        digest = sha256(staged.read_bytes()).hexdigest()
        staged.replace(output)
    print(output)
    print("SHA256", digest)


if __name__ == "__main__":
    main()
