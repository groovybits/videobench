# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run fixed local TapeDeck cases on an ad hoc Mac Catalyst test build."""
from pathlib import Path
import argparse
import os
import platform
import plistlib
import subprocess
import tempfile
import time
import uuid

PROJECT = Path(__file__).resolve().parents[1] / "PerceptionStudio.xcodeproj"


def run_phase(binary, cache, phase):
    marker = cache / ("StudioSmoke-" + phase)
    last = marker.stat().st_mtime_ns if marker.exists() else 0
    with subprocess.Popen([binary, "StudioSmoke-" + phase],
                          env={**os.environ, "NSUnbufferedIO": "YES"}) as child:
        try:
            end = time.monotonic() + 135
            while time.monotonic() < end:
                if marker.is_file() and marker.stat().st_mtime_ns > last:
                    result = marker.read_text()
                    if result != "PASS":
                        raise SystemExit(f"FAIL {phase} · {result}")
                    print("PASS", phase, flush=True)
                    return
                if child.poll() is not None:
                    raise SystemExit(f"FAIL {phase} · app exited with {child.returncode}")
                time.sleep(.25)
            raise SystemExit(f"FAIL {phase} · timed out waiting for a new result")
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    child.kill()
                    raise SystemExit(f"FAIL {phase} · test process did not exit")


def run(root, repeats):
    identifier = "net.ensomnia.videobench.sandbox-test." + uuid.uuid4().hex
    subprocess.run([
        "xcodebuild", "-project", PROJECT, "-scheme", "StoreMac", "-configuration", "Debug",
        "-destination", "generic/platform=macOS,variant=Mac Catalyst", "-derivedDataPath", root,
        "ARCHS=" + platform.machine(), "CODE_SIGN_STYLE=Manual", "CODE_SIGN_IDENTITY=-",
        "PRODUCT_BUNDLE_IDENTIFIER=" + identifier,
        "SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG STUDIO_MAC_SMOKE", "build"
    ], check=True, timeout=600)
    app = root / "Build/Products/Debug-maccatalyst/Perception Studio.app"
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if info["CFBundleIdentifier"] != identifier:
        raise SystemExit("Expected a fresh test-only application identity")
    flags = plistlib.loads(subprocess.check_output(
        ["codesign", "-d", "--entitlements", "-", "--xml", app]))
    if flags.get("com.apple.security.app-sandbox") is not True:
        raise SystemExit("Mac smoke test requires App Sandbox")
    binary = app / "Contents/MacOS/Perception Studio"
    cache = Path.home() / "Library/Containers" / identifier / "Data/Library/Caches"
    for phase in ["card", "save"] + ["reopen"] * repeats:
        run_phase(binary, cache, phase)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, choices=range(1, 11), default=2,
                        help="Number of cold launches to recheck the same saved comparison")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="store-mac-") as temp:
        run(Path(temp).resolve(), args.repeats)
