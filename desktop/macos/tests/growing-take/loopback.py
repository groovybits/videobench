#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated UDP capture; uses the native receiver and interval playback."""
import json
import queue
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

folder = Path(sys.argv[1]).resolve()
rate = 8_000_000
data = subprocess.check_output([
    "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
    "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i",
    "sine=frequency=997:sample_rate=48000", "-t", "45", "-c:v", "libx264",
    "-threads", "1", "-preset", "ultrafast", "-g", "25", "-c:a", "aac",
    "-muxrate", str(rate), "-f", "mpegts", "-"], timeout=90)
assert len(data) % 188 == 0
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
    probe.bind(("127.0.0.1", 0))
    address = probe.getsockname()
reports = queue.Queue()
stop = threading.Event()
sent = [0]
with subprocess.Popen([str(folder / "receiver"), "--listen", f"127.0.0.1:{address[1]}",
                       "--mode", "udp", "--monitor", "yes", "--record", "full.ts",
                       "--sample", "tail.ts", "--progress", "yes"], cwd=folder,
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE) as receiver:
    def read_reports():
        for line in receiver.stdout:
            reports.put(json.loads(line))
        reports.put(None)
    threading.Thread(target=read_reports, daemon=True).start()
    deadline = time.monotonic() + 100
    def read():
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("receiver did not reach the expected watermark")
        report = reports.get(timeout=min(20, remaining))
        assert report is not None, f"receiver exited {receiver.poll()}"
        return report
    def send():
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            for offset in range(0, len(data), 7 * 188):
                if stop.is_set():
                    break
                chunk = data[offset:offset + 7 * 188]
                sock.sendto(chunk, address)
                sent[0] += len(chunk)
                time.sleep(len(chunk) * 8 / rate)
    sender = None
    try:
        assert read()["stop"] == "progress"  # bound before sending
        sender = threading.Thread(target=send, daemon=True)
        sender.start()
        while True:
            report = read()
            if report["recording"]["complete_bytes"] > 9_000_000:
                break
        watermark = report["recording"]["complete_bytes"]
        assert report["recording"]["state"] == "writing"
        subprocess.run([str(folder / "check"), str(folder), "live", str(watermark)], check=True, timeout=120)
        assert sender.is_alive(), "sender finished before live review"
        stop.set()
        sender.join(timeout=5)
        assert not sender.is_alive()
        while report["recording"]["complete_bytes"] < sent[0]:
            report = read()
        assert report["recording"]["complete_bytes"] == sent[0]
        receiver.stdin.write(b"\n")
        receiver.stdin.flush()
        while True:
            report = read()
            if report["stop"] != "progress":
                break
        assert receiver.wait(timeout=15) == 0
        assert report["stop"] == "stopped" and report["recording"]["state"] == "saved"
        assert report["recording"]["complete_bytes"] == sent[0] and report["invalid"] == 0
        assert (folder / "full.ts").read_bytes() == data[:sent[0]]
        assert not (folder / "full.ts.partial").exists()
        subprocess.run([str(folder / "check"), str(folder), "reopen"], check=True, timeout=120)
        print(f"PASS UDP growing take: watermark={watermark}, stopped={sent[0]}, stable earlier interval and reopened picture/sound")
    finally:
        stop.set()
        if sender:
            sender.join(timeout=5)
        if receiver.poll() is None:
            receiver.kill()
            receiver.wait()
