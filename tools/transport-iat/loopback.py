#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated H.264 TS, local loopback only. Pass the compiled CLI as argv[1]."""
import hashlib
import json
from pathlib import Path
import select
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


def check_timeline(info, mode):
    timeline = info["timeline"]
    bins = timeline["bins"]
    assert info["stop"] == "deadline"
    assert timeline["window_ms"] == 250 and len(bins) == 4
    iat = info["iat"]
    assert sum(b["datagrams"] for b in bins) == info["accepted"]
    assert sum(b["intervals"] for b in bins) == iat["intervals"]
    for field in ("ts_packets", "continuity_errors", "transport_errors"):
        assert sum(b[field] for b in bins) == info[field]

    # The scheduler determines the occupied windows. The second datagram
    # owns an interval even when the previous arrival was in another window.
    first = 0
    measured = []
    for b in bins:
        end = first + b["datagrams"]
        assert first <= end <= len(groups)
        assert b["intervals"] == b["datagrams"] - int(first == 0 and end > 0)
        assert b["ts_packets"] * 188 == sum(map(len, groups[first:end]))
        assert b["continuity_errors"] == b["transport_errors"] == 0
        if mode == "rtp":
            # The sender skips exactly one sequence number at index four.
            assert b["rtp_gap_slots"] == int(first <= 4 < end)
        else:
            assert b["rtp_gap_slots"] is None
        if b["intervals"]:
            assert 0 <= b["min_ns"] <= b["mean_ns"] <= b["max_ns"]
            measured.append(b)
        else:
            assert b["min_ns"] is b["mean_ns"] is b["max_ns"] is None
        first = end
    assert min(b["min_ns"] for b in measured) == iat["min_ns"]
    assert max(b["max_ns"] for b in measured) == iat["max_ns"]
    mean = sum(b["mean_ns"] * b["intervals"] for b in measured) / iat["intervals"]
    assert abs(mean - iat["mean_ns"]) < 1  # Allow sub-nanosecond rounding.


def check_snapshots(report, progress):
    assert report.endswith(b"\n") and HOST.encode() not in report
    *snapshots, info = map(json.loads, report.splitlines())
    assert info["stop"] == "deadline"
    if not progress:
        assert not snapshots
        return info
    assert 1 <= len(snapshots) <= 3
    previous = 0
    for row in snapshots:
        assert row.keys() == info.keys() - {"sample_sha256"} and row["stop"] == "progress"
        assert previous + 250 <= row["elapsed_ms"] < 1000
        previous = row["elapsed_ms"]
        assert row["accepted"] <= info["accepted"]
        assert row["timeline"]["window_ms"] == 250
        bins = row["timeline"]["bins"]
        assert 1 <= len(bins) <= 4
        # The current bin may still receive data. Prior rows are immutable.
        assert bins[:-1] == info["timeline"]["bins"][:len(bins)-1]
        assert sum(b["datagrams"] for b in bins) == row["accepted"]
        assert sum(b["intervals"] for b in bins) == row["iat"]["intervals"]
    return info


for mode, progress in [("udp", False), ("udp", True), ("rtp", True)]:
    with tempfile.TemporaryDirectory() as folder, udp() as sender, udp() as other:
        with udp() as reserve:
            target = reserve.getsockname()
        out = Path(folder)/"sample.ts"
        args = [binary, "--mode", mode, "--listen", "%s:%d" % target,
                "--source", "%s:%d" % sender.getsockname(), "--seconds", "1", "--sample", out]
        if progress:
            args.extend(["--progress", "yes"])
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
        info = check_snapshots(report, progress)
        assert info["sample_bytes"] == len(video) and out.read_bytes() == video
        assert info["sample_sha256"] == hashlib.sha256(video).hexdigest()
        assert b"sample_sha256" not in b"".join(report.splitlines()[:-1])
        assert info["invalid"] == info["filtered"] == 1
        assert info["continuity_errors"] == info["transport_errors"] == 0
        assert info["accepted"] == len(groups) == info["iat"]["intervals"]+1
        assert info["rtp"] == ({"gap_slots": 1, "late_or_duplicate": 0} if mode == "rtp" else None)
        check_timeline(info, mode)
        refusal = subprocess.run(args, capture_output=True, timeout=3)
        assert refusal.returncode == 1 and out.read_bytes() == video
        print("PASS", mode, "progress" if progress else "default", "loopback", len(groups), "datagrams,", len(video)//188,
              "TS packets, four IAT windows, original sample bytes, peer filter and overwrite refusal")

# An idle port still updates the live graph, then exits with no recording.
with tempfile.TemporaryDirectory() as folder:
    with udp() as reserve:
        target = reserve.getsockname()
    out = Path(folder)/"empty.ts"
    args = [binary, "--mode", "udp", "--listen", "%s:%d" % target,
            "--seconds", "1", "--progress", "yes", "--sample", out]
    with subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0) as child:
        assert select.select([child.stdout], [], [], 3)[0]
        first = child.stdout.readline()
        assert child.poll() is None and json.loads(first)["stop"] == "progress"
        rest, error = child.communicate(timeout=4)
        assert child.returncode == 2 and not error and not out.exists()
    report = first + rest
    assert str(out).encode() not in report
    info = check_snapshots(report, True)
    assert len(info["timeline"]["bins"]) == 4 and info["accepted"] == 0
    assert all(b["mean_ns"] is None for b in info["timeline"]["bins"])
    print("PASS idle progress before exit, four empty windows, no sample")
