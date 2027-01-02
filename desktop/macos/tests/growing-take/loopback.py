#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Generated UDP and RTP PT33 takes through native recording and interval playback."""
import json
import queue
import socket
import struct
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOST = "127.0.0.1"
RATE = 16_000_000
TS_PACKET = 188
PAYLOAD = 7 * TS_PACKET
FIRST_SEQUENCE = 65534
RTP_CLOCK = 90_000
WATERMARK = 9_000_000


def send_take(data, mode, address, stop):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.settimeout(1)
        for index, offset in enumerate(range(0, len(data), PAYLOAD)):
            if stop.is_set():
                return
            chunk = data[offset:offset + PAYLOAD]
            datagram = chunk
            if mode == "rtp":
                sequence = (FIRST_SEQUENCE + index) & 0xffff
                timestamp = offset * 8 * RTP_CLOCK // RATE
                datagram = struct.pack("!BBHII", 0x80, 33, sequence, timestamp, 1) + chunk
            sock.sendto(datagram, address)
            if stop.wait(len(chunk) * 8 / RATE):
                return


def check_take(folder, data, mode):
    take = folder / mode
    take.mkdir()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.bind((HOST, 0))
        address = probe.getsockname()

    reports = queue.Queue()
    stop = threading.Event()
    with ThreadPoolExecutor(max_workers=1) as workers, subprocess.Popen(
        [str(folder / "receiver"), "--listen", f"{HOST}:{address[1]}",
         "--mode", mode, "--monitor", "yes", "--record", "full.ts",
         "--sample", "tail.ts", "--progress", "yes"],
        cwd=take, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
    ) as receiver:
        def read_reports():
            for line in receiver.stdout:
                reports.put(line)
            reports.put(None)

        def wait_for_report(predicate, stage, timeout):
            deadline = time.monotonic() + timeout
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError(f"{mode}: timed out waiting for {stage}")
                try:
                    line = reports.get(timeout=remaining)
                except queue.Empty:
                    raise TimeoutError(f"{mode}: timed out waiting for {stage}") from None
                assert line is not None, f"{mode}: receiver exited while waiting for {stage}"
                report = json.loads(line)
                if predicate(report):
                    return report
                assert report["stop"] == "progress", report

        reader = threading.Thread(target=read_reports, daemon=True)
        reader.start()
        try:
            wait_for_report(lambda row: row["stop"] == "progress", "receiver readiness", 5)
            sender = workers.submit(send_take, data, mode, address, stop)
            live = wait_for_report(
                lambda row: row["recording"]["complete_bytes"] > WATERMARK,
                "live byte watermark", 10,
            )
            assert live["stop"] == "progress" and live["recording"]["state"] == "writing", live
            watermark = live["recording"]["complete_bytes"]
            subprocess.run([str(folder / "check"), str(take), "live", str(watermark)],
                           check=True, timeout=30)
            if sender.done():
                sender.result()
                raise AssertionError(f"{mode}: sender finished before live review")
            sender.result(timeout=20)
            wait_for_report(
                lambda row: row["stop"] == "progress" and row["recording"]["complete_bytes"] == len(data),
                "receiver to drain the sent bytes", 5,
            )
            receiver.stdin.write(b"\n")
            receiver.stdin.flush()
            report = wait_for_report(lambda row: row["stop"] != "progress", "final report", 5)
            assert receiver.wait(timeout=5) == 0
        finally:
            stop.set()
            if receiver.poll() is None:
                receiver.kill()
                receiver.wait(timeout=5)
            reader.join(timeout=5)

    datagrams = (len(data) + PAYLOAD - 1) // PAYLOAD
    expected_rtp = {"gap_slots": 0, "late_or_duplicate": 0} if mode == "rtp" else None
    assert report["schema"] == "transport-monitor/1" and report["mode"] == mode, report
    assert report["stop"] == "stopped" and report["recording"] == {
        "state": "saved", "complete_bytes": len(data), "datagrams": datagrams,
    }, report
    assert report["received"] == report["accepted"] == datagrams, report
    assert report["ts_packets"] == len(data) // TS_PACKET, report
    assert report["invalid"] == report["continuity_errors"] == report["transport_errors"] == 0, report
    assert report["rtp"] == expected_rtp, report
    assert report["iat"]["clock"] == "socket-receive-monotonic", report
    assert report["iat"]["intervals"] == datagrams - 1, report
    assert (take / "full.ts").read_bytes() == data
    assert not (take / "full.ts.partial").exists()
    subprocess.run([str(folder / "check"), str(take), "reopen"], check=True, timeout=30)
    wrap = ", clean 65535→0 sequence wrap" if mode == "rtp" else ""
    print(f"PASS {mode.upper()} growing take: {len(data)} committed bytes, {datagrams} datagrams"
          f"{wrap}, stable earlier interval and reopened picture/sound", flush=True)


def main():
    folder = Path(sys.argv[1]).resolve()
    data = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "testsrc2=size=320x180:rate=25", "-f", "lavfi", "-i",
        "sine=frequency=997:sample_rate=48000", "-t", "14", "-c:v", "libx264",
        "-threads", "1", "-preset", "ultrafast", "-g", "25", "-c:a", "aac",
        "-muxrate", str(RATE), "-f", "mpegts", "-",
    ], timeout=20)
    assert len(data) > WATERMARK + 500_000 and len(data) % TS_PACKET == 0
    for mode in ("udp", "rtp"):
        check_take(folder, data, mode)


if __name__ == "__main__":
    main()
