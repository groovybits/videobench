#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build a temporary Mac bundle. Test only generated MPEG-TS over loopback."""
import os
from pathlib import Path
import platform
import plistlib
import socket
import struct
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[1]
HOST = "127.0.0.1"
MONITOR_MS = 36_000 if os.getenv("LIVE_LONG_CHECK") == "1" else 1200


def receiver(executable, original, mode):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.bind((HOST, 0))
        port = sock.getsockname()[1]
    with subprocess.Popen([executable, original, mode, f"{HOST}:{port}", str(MONITOR_MS)],
                          stdout=subprocess.PIPE, text=True) as child:
        # Only send after the first progress report. Reading the pipe after
        # process exit instead of live would miss every single packet here.
        assert child.stdout.readline().strip() == "ready"
        if mode != "quiet":
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as tx:
                ts = original.read_bytes()
                for index, start in enumerate(range(0, len(ts), 1316)):
                    data = ts[start:start+1316]
                    if mode in ("rtp", "monitor"):
                        data = struct.pack("!BBHII", 128, 33, index + (index > 2), index * 90, 11) + data
                    tx.sendto(data, (HOST, port))
                    time.sleep(0.002)
        result, _ = child.communicate(timeout=12 + MONITOR_MS / 1000)
        assert child.returncode == 0, result
        print(result.strip())


with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary).resolve()
    contents = root / "LiveCheck.app/Contents"
    (contents / "MacOS").mkdir(parents=True)
    (contents / "Helpers").mkdir()
    executable = contents / "MacOS/LiveCheck"
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleExecutable": "LiveCheck", "CFBundlePackageType": "APPL",
        "CFBundleIdentifier": "net.ensomnia.videobench.livecheck",
    }))
    subprocess.run(["rustc", "--edition=2021", "-D", "warnings",
                    MAC.parents[1] / "tools/transport-iat/main.rs", "-o",
                    contents / "Helpers/transport-iat"], check=True)
    sources = ["ArrivalReceiver", "SelectedFile", "MovieReader", "VMAFJob", "TransportMovie"]
    subprocess.run(["xcrun", "swiftc", "-target", f"{platform.machine()}-apple-macos14.0",
                    "-module-cache-path", os.environ.get("SWIFT_MODULE_CACHE_PATH", root / "cache"),
                    *[MAC / f"Sources/{name}.swift" for name in sources],
                    HERE / "main.swift", "-o", executable], check=True)
    original = root / "original.ts"
    subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i",
                    "testsrc2=size=320x180:rate=24:duration=1", "-c:v", "libx264",
                    "-g", "12", "-threads", "1", "-pix_fmt", "yuv420p", "-f", "mpegts",
                    original], check=True, timeout=20)
    for mode in ["udp", "rtp", "quiet", "monitor"]:
        receiver(executable, original, mode)
