#!/usr/bin/env python3
"""Check the native macOS reader against the shared high-rate video fixtures."""
import json
from pathlib import Path
import platform
import struct
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
GENERATOR = ROOT / "tests/ui/phone-fixtures.sh"
READER = ROOT / "desktop/macos/Sources/MovieReader.swift"


def require(condition, description):
    if not condition:
        raise RuntimeError(description)


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-n", "-threads", "1",
                    "-filter_threads", "1", *args], check=True, timeout=60)


def oracle(path):
    # Ground truth is display order after decoding, regardless of GOP order.
    rows = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-threads", "1", "-select_streams", "v:0",
        "-show_entries", "frame=best_effort_timestamp_time,pict_type", "-of", "json", path
    ], timeout=60))["frames"]
    require(any(row["pict_type"] == "B" for row in rows), "Expected reordered video")
    return [round(float(row["best_effort_timestamp_time"]) * 1_000_000) for row in rows]


def number(rgba, angle):
    # Read the 11-bit source ID from the returned pixels. The input number is
    # painted on the top edge of the 270 x 480 picture before any rotation.
    result = 0
    for bit in range(11):
        x, y = 12 + 24 * bit, 14
        col, row, pitch = {0: (x, y, 90), 90: (y, 270-x, 160),
                           180: (270-x, 480-y, 90), 270: (480-y, x, 160)}[angle]
        offset = 4 * ((row // 3)*pitch + col // 3)
        color = rgba[offset:offset+4]
        require(len(color) == 4 and color[3] == 255, "Invalid RGBA sample")
        result |= int(color[0] > 128) << bit
    return result


def check(probe, path, start, end, angle=0, cancel=False):
    times = oracle(path)
    expected = [(i, t) for i, t in enumerate(times) if start <= t < end]
    if cancel:
        expected = expected[:1]
    portrait = angle in (0, 180)
    w, h = (90, 160) if portrait else (160, 90)
    args = [probe, path, str(start), str(end), str(w), str(h)]
    if cancel:
        args.append("cancel")
    # Stream the probe output to keep only one returned picture in memory.
    with subprocess.Popen(args, stdout=subprocess.PIPE) as child:
        try:
            header = child.stdout.read(24)
            require(len(header) == 24, f"{path.name}: missing metadata")
            width, height, duration = struct.unpack(">3q", header)
            require((width, height) == (3*w, 3*h) and duration > times[-1],
                    f"{path.name}: incorrect display metadata {width} x {height} / {duration}")
            for i, timestamp in expected:
                clock = child.stdout.read(8)
                require(len(clock) == 8, f"{path.name}: missing picture {i}")
                us = struct.unpack(">q", clock)[0]
                require(us == timestamp, f"{path.name}: picture {i} at {us}, expected {timestamp}")
                value = number(child.stdout.read(w*h*4), angle)
                if path.name == "B.mp4":
                    source = max(0, i - 60)
                elif path.name == "cut.mp4":
                    source = i + 1109 + (12 if i >= 120 else 0)
                else:
                    source = i
                require(value == source, f"{path.name}: read {value} at {timestamp}, expected {source}")
            require(not child.stdout.read(1), f"{path.name}: extra picture")
            require(child.wait(timeout=10) == 0, f"{path.name}: probe failed")
        finally:
            if child.poll() is None:
                child.kill()
    print(f"PASS {path.name} [{start}, {end}) {len(expected)} clocks and IDs" + (" and cancel" if cancel else ""))
    return len(expected)


def test(probe, temp):
    kit = temp / "kit"
    subprocess.run(["sh", GENERATOR, kit], check=True, stdout=subprocess.DEVNULL, timeout=120)
    a, b = kit / "A.mp4", kit / "B.mp4"
    require(check(probe, a, 18_500_000, 22_500_000) == 240, "Reference window")
    require(check(probe, b, 19_501_000, 23_501_000) == 240, "Delayed window")
    require(check(probe, kit / "cut.mp4", 0, 5_000_000) == 228, "Deleted frames")
    require(check(probe, a, 0, 30_000_000) == 1439, "Reference clock")
    require(check(probe, b, 0, 30_000_000) == 1499, "Leading hold")
    times = oracle(a)
    require(check(probe, a, times[1109], times[1117]) == 8, "Half-open boundary")
    require(check(probe, a, times[1109]+1, times[1117]+1) == 8, "Subframe boundary")
    check(probe, a, times[1109], times[1117], cancel=True)
    for angle in [90, 180, 270]:
        path = temp / f"rotation-{angle}.mov"
        ffmpeg("-display_rotation", str(angle), "-i", a, "-an", "-c:v", "copy", path)
        require(check(probe, path, 18_500_000, 22_500_000, angle) == 240, "Rotation")
    vfr = temp / "vfr.mp4"
    ffmpeg("-i", a, "-an", "-frames:v", "150", "-vf", "settb=1/60000,setpts=1001*(N+floor(N/5))",
           "-fps_mode", "passthrough", "-enc_time_base:v", "1/60000", "-c:v", "libx264",
           "-bf", "2", "-threads:v", "1", "-crf", "16", vfr)
    pts = oracle(vfr)
    require(max(b-a for a, b in zip(pts, pts[1:])) > 30_000, "VFR fixture lost the long intervals")
    require(check(probe, vfr, 0, 5_000_000) == 150, "Variable frame rate")
    encoders = subprocess.check_output(["ffmpeg", "-hide_banner", "-encoders"], timeout=15)
    if b"libx265" in encoders:
        # Exercise phone-style 10-bit HEVC in MOV. This checks identity in an
        # SDR preview only. It does not certify color accuracy or HDR handling.
        hevc = temp / "hevc.mov"
        ffmpeg("-i", a, "-t", "1.6", "-an", "-c:v", "libx265", "-pix_fmt", "yuv420p10le",
               "-tag:v", "hvc1", "-color_primaries", "bt709", "-color_trc", "bt709",
               "-colorspace", "bt709", "-preset", "ultrafast", "-x265-params",
               "pools=none:frame-threads=1:log-level=error:bframes=2", hevc)
        require(check(probe, hevc, 0, 2_000_000) == 96, "HEVC")
    else:
        print("SKIP 10-bit HEVC fixture, FFmpeg has no libx265 encoder")
    multi = temp / "multi.mp4"
    ffmpeg("-i", a, "-map", "0:v", "-map", "0:v", "-c", "copy", multi)
    for path, start, end, w, h in [(multi, 0, 10, 32, 32), (a, -1, 10, 32, 32),
                                 (a, 9, 9, 32, 32), (a, 0, 10, 320, 181),
                                 (a, 0, 10, 0, 32), (a, 30_000_000, 31_000_000, 32, 32)]:
        result = subprocess.run([probe, path, str(start), str(end), str(w), str(h)],
                                capture_output=True, timeout=30)
        require(result.returncode == 2 and not result.stdout, "Invalid input was not rejected cleanly")
    print("PASS multiple video tracks, times and pixel bounds")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="VideoBenchReader-") as workspace:
        root = Path(workspace)
        target = root / "probe"
        subprocess.run(["xcrun", "swiftc", "-swift-version", "5", "-O",
                        "-target", platform.machine() + "-apple-macos14.0",
                        "-module-cache-path", root / "modules", READER, HERE / "main.swift",
                        "-o", target], check=True, timeout=240)
        test(target, root)
