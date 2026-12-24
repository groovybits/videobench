#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Explicitly local multicast check. No routing beyond the loopback interface."""
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

local = "127.0.0.1"
group = "239.255.41.17"
packet = bytes.fromhex("471fff10") + bytes(184)
with tempfile.TemporaryDirectory() as tmp, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
    sender.bind((local, 0))
    sender.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(local))
    sender.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 0)
    sender.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as reserve:
        reserve.bind((local, 0))
        dest = group, reserve.getsockname()[1]
    target = Path(tmp) / "loop.ts"
    args = [sys.argv[1], "--mode", "udp", "--listen", "%s:%d" % dest, "--seconds", "2",
            "--source", "%s:%d" % sender.getsockname(), "--interface", local,
            "--sample", str(target), "--progress", "yes"]
    with subprocess.Popen(args, stdout=subprocess.PIPE) as proc:
        assert json.loads(proc.stdout.readline())["stop"] == "progress"
        for i in range(4):
            sender.sendto(packet * 7, dest)
            time.sleep(0.08)
        data, _ = proc.communicate(timeout=4)
        report = json.loads(data.splitlines()[-1])
        assert proc.returncode == 0 and report["accepted"] == 4, report["received"]
        assert report["iat"]["intervals"] == 3 and target.read_bytes() == packet * 28
        print("PASS · loopback multicast, TTL 0, source pin, four arrivals, three intervals, 28 intact packets")
