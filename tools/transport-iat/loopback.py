#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated H.264 TS, local loopback only. Pass the compiled CLI as argv[1]."""
import json
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import time

HOST = "127.0.0.1"
binary = Path(sys.argv[1]).resolve(strict=True)
# Complete OS executable validation before starting a timed one-second run.
subprocess.run([binary, "--help"], stdout=subprocess.DEVNULL, check=True, timeout=10)
video = subprocess.check_output([
    "ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=24",
    "-frames:v", "24", "-c:v", "libx264", "-threads", "1", "-g", "12", "-f", "mpegts", "-"
], timeout=15)
assert len(video) % 188 == 0
groups = [video[i:i+1316] for i in range(0, len(video), 1316)]


def udp():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((HOST, 0))
    return sock


for mode in ["udp", "rtp"]:
    with tempfile.TemporaryDirectory() as folder, udp() as sender, udp() as other:
        with udp() as reserve:
            target = reserve.getsockname()
        out = Path(folder)/"sample.ts"
        args = [binary, "--mode", mode, "--listen", "%s:%d" % target,
                "--source", "%s:%d" % sender.getsockname(), "--seconds", "1", "--sample", out]
        with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            time.sleep(0.2)
            assert child.poll() is None, child.stderr.read()
            sender.sendto(b"bad", target)
            other.sendto(groups[0], target)
            for i, data in enumerate(groups):
                if mode == "rtp":
                    seq = (65534+i+(i >= 4)) % 65536
                    data = struct.pack("!BBHII", 128, 33, seq, 450*i, 1) + data
                sender.sendto(data, target)
                time.sleep(0.002)
            report, error = child.communicate(timeout=4)
            assert child.returncode == 0 and not error, (child.returncode, error, report)
        assert HOST.encode() not in report and str(out).encode() not in report
        info = json.loads(report)
        assert info["sample_bytes"] == len(video) and out.read_bytes() == video
        assert info["invalid"] == info["filtered"] == 1
        assert info["continuity_errors"] == info["transport_errors"] == 0
        assert info["accepted"] == len(groups) == info["iat"]["intervals"]+1
        assert info["rtp"] == ({"gap_slots": 1, "late_or_duplicate": 0} if mode == "rtp" else None)
        refusal = subprocess.run(args, capture_output=True, timeout=3)
        assert refusal.returncode == 1 and out.read_bytes() == video
        print("PASS", mode, "loopback", len(groups), "datagrams,", len(video)//188,
              "TS packets, original sample bytes, peer filter and overwrite refusal")
