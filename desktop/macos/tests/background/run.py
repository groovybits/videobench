#!/usr/bin/env python3
"""Build a temporary native background-comparison test from the current Swift sources."""

import argparse
import csv
from pathlib import Path
import os
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1]


def run(*args, timeout=120):
    subprocess.run(args, timeout=timeout, check=True)


def build(app, folder, entry=HERE / "Launch.swift"):
    # Only the test copy includes our entry point. Never run or modify the original
    # app, and use a separate identifier and defaults domain for the smoke test.
    contents = folder / "ComparisonTest.app/Contents"
    exe = contents / "MacOS/ComparisonTest"
    exe.parent.mkdir(parents=True)
    original = app / "Contents"
    info = plistlib.loads((original / "Info.plist").read_bytes())
    info.update(CFBundleIdentifier="net.ensomnia.videobench.backgroundtest",
                CFBundleName="ComparisonTest", CFBundleDisplayName="VideoBench background test",
                CFBundleExecutable=exe.name, LSUIElement=True)
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    shutil.copytree(original / "Resources", contents / "Resources", copy_function=shutil.copyfile)
    run(sys.executable, MAC / "scripts/stage-assets.py", "--check", contents / "Resources")
    sources = MAC / "Sources"
    main = (sources / "main.swift").read_text()
    marker = "let app = NSApplication.shared"
    if main.count(marker) != 1:
        raise ValueError("Review the app entry point before building the background test")
    test = folder / "main.swift"
    test.write_text(main.partition(marker)[0] + entry.read_text())
    others = sorted(p for p in sources.glob("*.swift") if p.name != "main.swift")
    binary = folder / "smoke"
    target = platform.machine() + "-apple-macos" + info["LSMinimumSystemVersion"]
    run("xcrun", "swiftc", "-O", "-target", target, "-module-cache-path",
        os.environ.get("SWIFT_MODULE_CACHE_PATH", folder / "modules"),
        *others, test, "-framework", "AppKit", "-framework", "WebKit", "-o", binary)
    # This temporary, host-only launch target needs only an executable signature.
    # Production signing and whole-bundle verification stay in build.py.
    run("codesign", "--force", "--sign", "-", "--timestamp=none", binary)
    binary.rename(exe)
    return exe


def excerpts(exe, folder):
    kit = folder / "numbered"
    run("sh", MAC.parents[1] / "tests/ui/phone-fixtures.sh", kit)
    report = folder / "excerpt.csv"
    for other, start, count in [("B", "19.501", 240), ("cut", "0", 228)]:
        with (kit / ("expected-" + other + ".csv")).open() as file:
            expected = [tuple(map(int, row[:3])) for row in list(csv.reader(file))[1:]]
        if len(expected) != count:
            raise ValueError("Unexpected source map")
        a, b = kit / "A.mp4", kit / (other + ".mp4")
        previous = None
        for reverse in (False, True):
            left, right, x, y = (b, a, start, "18.500") if reverse else (a, b, "18.500", start)
            run(exe, left, right, report, HERE / "page.js", x, y, timeout=70)
            with report.open() as file:
                rows = list(csv.reader(file))[1:]
            actual = []
            distances = []
            for row in rows:
                t, u, offset, distance = map(int, row[2:6])
                actual.append((u, t, -offset) if reverse else (t, u, offset))
                distances.append(distance)
                if any(int(row[i]) for i in (8, 9, 12, 13, 14, 15)):
                    raise ValueError("Unexpected warning, seek, shortcut or partial capture")
            if actual != expected or (previous is not None and previous != distances):
                raise ValueError(f"{other}, reverse={reverse}: got {len(rows)} pairs, expected {count} exact")
            previous = distances
            report.unlink()
            print(f"PASS {other}, reverse={reverse}: {count} exact times and offsets", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, default=MAC / "build/VideoBench.app")
    parser.add_argument("--scratch", type=Path, help="Parent of the auto-removed test directory")
    parser.add_argument("--phone", action="store_true", help="Also test late excerpts, both orders and a 12-frame deletion")
    parser.add_argument("--runs", type=int, default=1, choices=range(1, 11), help="Repeat the hide and return cycle in fresh launches")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=args.scratch, prefix="background-") as tmp:
        folder = Path(tmp).resolve()
        exe = build(args.app, folder)
        clips = [folder / name for name in ("master.mp4", "copy.mp4")]
        for clip, quality in zip([*clips, folder / "variant.mp4"], (14, 22, 19)):
            run("ffmpeg", "-nostdin", "-v", "error", "-n", "-f", "lavfi", "-i",
                "testsrc2=size=320x180:rate=16:duration=2", "-c:v", "libx264", "-g", "16",
                "-bf", "2", "-threads", "1", "-pix_fmt", "yuv420p", "-crf", str(quality),
                "-movflags", "+faststart", clip)
            # A whole-second WebKit File.lastModified must still match this
            # grant, but the full native timestamp remains authoritative.
            ns = clip.stat().st_mtime_ns
            os.utime(clip, ns=(ns, ns // 10**9 * 10**9 + 723000000))
        for attempt in range(args.runs):
            report = folder / f"pairs-{attempt}.csv"
            print(f"Background run {attempt+1} of {args.runs}", flush=True)
            run(exe, *clips, report, HERE / "page.js", timeout=70)
            run(sys.executable, HERE.parent / "check-export.py", report, *clips, "--require-clean")
            run(sys.executable, HERE.parent / "check-export.py", str(report)+".warm", clips[0],
                folder / "variant.mp4", "--require-clean")
        if args.phone:
            excerpts(exe, folder)


if __name__ == "__main__":
    main()
