#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Loopback regression. Run python3 tests/record.py /path/to/transport-iat [--rtp | --rtp-gap]."""
import argparse
import hashlib
import json
import mmap
import os
from pathlib import Path
import queue
import resource
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time

HOST = "127.0.0.1"
GROUP = 7 * 188
CAP = 32 << 20
RATE = 24_000_000


def generate(duration="12"):
    data = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "testsrc2=size=320x180:rate=24", "-f", "lavfi", "-i",
        "sine=frequency=440:sample_rate=48000", "-t", duration,
        "-c:v", "libx264", "-threads", "1", "-preset", "ultrafast",
        "-g", "24", "-c:a", "aac", "-muxrate", str(RATE), "-f", "mpegts", "-"
    ], timeout=30)
    assert len(data) % 188 == 0 and len(data) > CAP, len(data)
    return data


def drain(stream, reports):
    for line in stream:
        reports.put(line)
    reports.put(None)


def capture(proc, sender, address, data, rtp=False, rtp_gap=False, rate=RATE, large=False, late_gap=False):
    reports = queue.Queue()
    threading.Thread(target=drain, args=(proc.stdout, reports), daemon=True).start()

    last_line = None
    def read():
        nonlocal last_line
        line = reports.get(timeout=10)
        assert line, f"CLI closed stdout, exit status {proc.poll()}"
        last_line = line
        report = json.loads(line)
        assert report["schema"] == "transport-monitor/1"
        return report

    # An idle progress report confirms bind without adding a primer packet.
    assert read()["stop"] == "progress"
    previous = (0, 0, 0)
    advances = 0
    late_progress = False
    gap_progress = False
    before_late_bytes = None
    def observe(report):
        nonlocal late_progress, gap_progress
        if rtp_gap or late_gap:
            gaps = report["rtp"]["gap_slots"]
            assert gaps <= (2 if late_gap else 1), report["rtp"]
            gap_progress |= gaps == 1
        if large:
            recorded = report["recording"]["complete_bytes"]
            print(f"progress accepted={report['accepted']} bytes={recorded}", flush=True)
            if recorded > 256 << 20 and recorded >= len(data) * 9 // 10:
                late_progress = True

    for offset in range(0, len(data), GROUP):
        chunk = data[offset:offset + GROUP]
        if late_gap and offset + GROUP >= len(data):
            # Observe the early gap after its packet has left the rolling sample,
            # immediately before sending the last datagram with the second gap.
            while True:
                report = read()
                observe(report)
                sink = report["recording"]
                if report["accepted"] == offset // GROUP:
                    assert report["stop"] == "progress" and sink["state"] == "writing"
                    assert sink["complete_bytes"] == offset and offset - CAP > 10 * GROUP
                    assert report["rtp"]["gap_slots"] == 1, report["rtp"]
                    before_late_bytes = sink["complete_bytes"]
                    break
        header = b""
        if rtp:
            # RTP v2, MPEG-TS (PT 33), 90 kHz clock at the generated mux rate.
            sequence = offset // GROUP
            if late_gap:
                sequence += int(offset >= 10 * GROUP) + int(offset + GROUP >= len(data))
            if rtp_gap and offset >= len(data) // 2:
                sequence += 1  # Skip one sequence number while sending every TS chunk.
            sequence &= 0xffff
            timestamp = (offset * 8 * 90_000 // rate) & 0xffffffff
            header = struct.pack("!BBHII", 0x80, 33, sequence, timestamp, 0x12345678)
        sender.sendto(header + chunk, address)
        # Never catch up in bursts after a scheduling delay.
        time.sleep(len(chunk) * 8 / rate)
        while not reports.empty():
            report = read()
            observe(report)
            sink = report["recording"]
            assert report["stop"] == "progress" and sink["state"] == "writing"
            current = (report["accepted"], report["iat"]["intervals"], sink["complete_bytes"])
            if all(a > b for a, b in zip(current, previous)):
                advances += 1
                previous = current
    assert advances >= 2, advances

    count = (len(data) + GROUP - 1) // GROUP
    for _ in range(12):
        report = read()
        assert report["stop"] == "progress"
        observe(report)
        if report["accepted"] == count and (not large or late_progress):
            if late_gap:
                assert report["recording"]["state"] == "writing"
                assert report["recording"]["complete_bytes"] == len(data) > before_late_bytes
                assert report["rtp"]["gap_slots"] == 2, report["rtp"]
            break
    else:
        raise AssertionError(f"received {report['accepted']} of {count} datagrams")

    assert not large or late_progress, "missing late receiver progress past 256 MiB"
    assert not rtp_gap or gap_progress, "missing RTP gap in receiver progress"
    proc.stdin.write(b"\n")
    proc.stdin.flush()
    final = read()
    while final["stop"] == "progress":
        final = read()
    assert proc.wait(timeout=10) == 0 and final["stop"] == "stopped"
    assert final["accepted"] == count and final["invalid"] == 0
    assert final["recording"] == dict(state="saved", complete_bytes=len(data), datagrams=count)
    if rtp_gap or late_gap:
        assert final["rtp"]["gap_slots"] == (2 if late_gap else 1), final["rtp"]
    return final["sample_bytes"], advances, last_line


def main(binary, rtp=False, keep_full=None, rtp_gap=False, keep_receipt=None, late_gap=False):
    rtp = rtp or rtp_gap or late_gap
    with tempfile.TemporaryDirectory() as folder, socket.socket(
        socket.AF_INET, socket.SOCK_DGRAM
    ) as sender:
        sender.bind((HOST, 0))
        data = generate("12.5" if late_gap else "12")
        if late_gap:
            assert 36_000_000 <= len(data) <= 40_000_000, len(data)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
            receiver.bind((HOST, 0))
            address = receiver.getsockname()
        with subprocess.Popen([
            binary, "--listen", f"{HOST}:{address[1]}", "--mode", "rtp" if rtp else "udp",
            "--monitor", "yes", "--record", "full.ts", "--sample", "tail.ts",
            "--progress", "yes"
        ], cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            try:
                size, advances, receipt = capture(proc, sender, address, data, rtp, rtp_gap, late_gap=late_gap)
            finally:
                if proc.poll() is None:
                    proc.kill()

        full = Path(folder) / "full.ts"
        tail = Path(folder) / "tail.ts"
        recording = full.read_bytes()
        assert recording == data, "full recording differs"
        # Evict whole datagrams, including when the last one is short.
        start = ((len(data) - CAP + GROUP - 1) // GROUP) * GROUP
        assert size == len(data) - start and tail.read_bytes() == data[start:]
        if late_gap:
            assert start > 10 * GROUP and recording != tail.read_bytes()
        if not late_gap:
            probe = subprocess.check_output([
                "ffprobe", "-v", "error", "-count_frames", "-show_entries",
                "program=program_id,pmt_pid,pcr_pid:stream=id,codec_type,nb_read_frames",
                "-of", "json", str(full)
            ], timeout=30)
            info = json.loads(probe)
            types = {s["codec_type"] for s in info["streams"]
                     if int(s["nb_read_frames"]) > 0}
            assert {"audio", "video"} <= types
        if keep_full is not None:
            with keep_full.open("xb") as output:
                output.write(recording)
            print(f"bytes={len(recording)} SHA256={hashlib.sha256(recording).hexdigest()}")
            for program in info["programs"] if not late_gap else []:
                print(f"program={program['program_id']} PMT_PID={program['pmt_pid']} "
                      f"PCR_PID={program['pcr_pid']}")
            for stream in info["streams"] if not late_gap else []:
                print(f"{stream['codec_type']} PID={stream['id']} frames={stream['nb_read_frames']}")
        if keep_receipt is not None:
            save_receipt(keep_receipt, receipt)
        print(f"PASS full={len(data)} tail={size} live advances={advances} Stop A/V")


def save_receipt(path, receipt):
    with path.open("xb") as output:
        output.write(receipt)


def large_case(binary, rtp=False, keep_full=None, keep_receipt=None):
    rate = 72_000_000
    limit = 310 << 20
    with tempfile.TemporaryDirectory(dir=".") as folder, socket.socket(
        socket.AF_INET, socket.SOCK_DGRAM
    ) as sender:
        # Source, full recording, rolling tail, and filesystem headroom.
        assert shutil.disk_usage(folder).free >= 2 * limit + CAP + (64 << 20), "insufficient spare disk"
        source = Path(folder) / "source.ts"
        def cap_generator():
            resource.setrlimit(resource.RLIMIT_FSIZE, (limit, limit))

        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
            "testsrc2=size=320x180:rate=24", "-f", "lavfi", "-i",
            "sine=frequency=440:sample_rate=48000", "-t", "32",
            "-c:v", "libx264", "-threads", "1", "-preset", "ultrafast",
            "-g", "24", "-c:a", "aac", "-ac", "2", "-muxrate", str(rate),
            "-fs", str(limit), "-f", "mpegts", str(source)
        ], check=True, timeout=180, preexec_fn=cap_generator)
        length = source.stat().st_size
        assert 256 << 20 < length < limit and length % 188 == 0, length
        duration = float(subprocess.check_output([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1", str(source)
        ], timeout=30))
        assert duration >= 31.5, duration
        sender.bind((HOST, 0))
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
            receiver.bind((HOST, 0))
            address = receiver.getsockname()
        with source.open("rb") as input_file, mmap.mmap(input_file.fileno(), 0, access=mmap.ACCESS_READ) as data:
            with subprocess.Popen([
                str(binary), "--listen", f"{HOST}:{address[1]}", "--mode", "rtp" if rtp else "udp",
                "--monitor", "yes", "--record", "full.ts", "--sample", "tail.ts",
                "--progress", "yes"
            ], cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
                try:
                    size, advances, receipt = capture(proc, sender, address, data, rtp=rtp, rtp_gap=rtp, rate=rate, large=True)
                finally:
                    if proc.poll() is None:
                        proc.kill()
            full = Path(folder) / "full.ts"
            tail = Path(folder) / "tail.ts"
            assert full.stat().st_size == length
            digest = hashlib.sha256()
            with full.open("rb") as recorded:
                for offset in range(0, length, 1 << 20):
                    chunk = recorded.read(1 << 20)
                    assert chunk == data[offset:offset + (1 << 20)], "full recording differs"
                    digest.update(chunk)
            start = ((length - CAP + GROUP - 1) // GROUP) * GROUP
            assert size == length - start and tail.stat().st_size == size
            with tail.open("rb") as recorded:
                for offset in range(start, length, 1 << 20):
                    assert recorded.read(min(1 << 20, length - offset)) == data[offset:offset + (1 << 20)], "tail differs"
            info = json.loads(subprocess.check_output([
                "ffprobe", "-v", "error", "-count_frames", "-show_entries",
                "program=program_id,pmt_pid,pcr_pid:stream=id,codec_name,codec_type,nb_read_frames", "-of", "json", str(full)
            ], timeout=180))
            types = {s["codec_type"] for s in info["streams"]
                     if int(s.get("nb_read_frames", "0")) > 0}
            assert {"audio", "video"} <= types
            print(f"bytes={length} SHA256={digest.hexdigest()}")
            for program in info["programs"]:
                print(f"program={program['program_id']} PMT_PID={program['pmt_pid']} PCR_PID={program['pcr_pid']}")
            for stream in info["streams"]:
                if stream["codec_type"] in ("video", "audio"):
                    print(f"{stream['codec_type']} codec={stream['codec_name']} PID={stream['id']} frames={stream['nb_read_frames']}")
            if keep_full is not None:
                # Hard-link the verified take atomically: no overwrite or partial copy.
                os.link(full, keep_full)
                print(f"retained={keep_full}")
            if keep_receipt is not None:
                save_receipt(keep_receipt, receipt)
            print(f"PASS full={length} tail={size} live advances={advances} Stop A/V")


def multiprogram_case(binary, keep_full, keep_receipt, large=False, rolling=False):
    # Generate a real multiplex with separate video and audio elementary streams.
    if large:
        assert shutil.disk_usage(Path(__file__).resolve().parents[3]).free >= 4 << 30, "insufficient spare disk"
    rate = 72_000_000 if large else (24_000_000 if rolling else 2_000_000)
    data = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error",
        "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
        "-f", "lavfi", "-i", "color=c=blue:size=160x90:rate=24",
        "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000",
        "-t", "32" if large else ("12" if rolling else "4"), "-map", "0:v", "-map", "1:a", "-map", "2:v", "-map", "3:a",
        "-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709","-color_range","tv","-c:v", "libx264", "-threads", "1", "-preset", "ultrafast", "-g", "24",
        "-c:a", "aac", "-ac", "2", "-streamid", "0:256", "-streamid", "1:257",
        "-streamid", "2:258", "-streamid", "3:259",
        "-program", "program_num=101:st=0:st=1",
        "-program", "program_num=202:st=2:st=3",
        "-muxrate", str(rate), "-f", "mpegts", "-"
    ], timeout=180 if large else 30)
    assert data and len(data) % 188 == 0
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent) as folder, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
        sender.bind((HOST, 0))
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
            receiver.bind((HOST, 0))
            address = receiver.getsockname()
        with subprocess.Popen([
            str(binary), "--listen", f"{HOST}:{address[1]}", "--mode", "rtp",
            "--monitor", "yes", "--record", "full.ts", "--sample", "tail.ts", "--progress", "yes"
        ], cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            try:
                size, advances, receipt = capture(proc, sender, address, data, rtp=True, rate=rate, large=large)
            finally:
                if proc.poll() is None:
                    proc.kill()
        full = Path(folder) / "full.ts"
        assert full.read_bytes() == data, "full multiplex differs"
        start = max(0, ((len(data) - CAP + GROUP - 1) // GROUP) * GROUP)
        assert size == len(data) - start and (Path(folder) / "tail.ts").read_bytes() == data[start:]
        if rolling:
            assert start > 0 and size < len(data), "rolling sample did not evict earlier datagrams"
        assert not list(Path(folder).glob("*.partial"))
        info = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-count_frames", "-show_entries",
            "program=program_id:stream=id,codec_type,nb_read_frames,channels", "-of", "json", str(full)
        ], timeout=180 if large else 30))
        programs = {p["program_id"]: p["streams"] for p in info["programs"]}
        assert set(programs) == {101, 202}, programs
        for program, expected in ((101, {"video": "0x100", "audio": "0x101"}),
                                  (202, {"video": "0x102", "audio": "0x103"})):
            streams = programs[program]
            assert len(streams) == 2
            assert {s["codec_type"]: s["id"] for s in streams} == expected, streams
            assert all(int(s.get("nb_read_frames", "0")) > 0 for s in streams), streams
        assert all(s.get("channels") == 2 for streams in programs.values()
                   for s in streams if s["codec_type"] == "audio")
        # Verify the decoded pictures differ, and each stereo channel carries
        # the expected tone rather than merely trusting stream metadata.
        pictures = []
        import math
        for ordinal, frequency in enumerate((440, 880)):
            pictures.append(subprocess.check_output([
                "ffmpeg", "-v", "error", "-i", str(full), "-map", f"0:v:{ordinal}",
                "-frames:v", "1", "-f", "framemd5", "-"], timeout=30).splitlines()[-1].split(b",")[-1])
            pcm = subprocess.check_output([
                "ffmpeg", "-v", "error", "-i", str(full), "-map", f"0:a:{ordinal}",
                "-t", "1", "-f", "f32le", "-acodec", "pcm_f32le", "-"], timeout=30)
            samples = struct.unpack("<%df" % (len(pcm) // 4), pcm)
            assert len(samples) >= 48000 * 2
            for channel in (0, 1):
                signal = samples[channel::2][:48000]
                def strength(hz):
                    return abs(sum(x * complex(math.cos(2 * math.pi * hz * i / 48000),
                                               math.sin(2 * math.pi * hz * i / 48000))
                                   for i, x in enumerate(signal)))
                assert strength(frequency) > 10 * strength(880 if frequency == 440 else 440)
        assert pictures[0] != pictures[1], "program pictures are identical"
        if keep_full is not None:
            os.link(full, keep_full)
        if keep_receipt is not None:
            save_receipt(keep_receipt, receipt)
        print(f"PASS RTP two programs full={len(data)} tail={size} live advances={advances} Stop A/V")


def tiny_case(binary, keep_full=None, keep_receipt=None, review=False):
    rate = 2_000_000
    data = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
        "testsrc2=size=320x192:rate=24" if review else "testsrc2=size=160x90:rate=24", "-f", "lavfi", "-i",
        "sine=frequency=440:sample_rate=48000", "-t", "8" if review else "4",
        *(["-vf", "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709"] if review else []),
        "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709",
        "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:v", "libx264", "-threads", "1", "-preset", "ultrafast",
        *(["-x264-params", "colorprim=bt709:transfer=bt709:colormatrix=bt709"] if review else []),
        "-g", "24", "-c:a", "aac", "-mpegts_service_id", "1",
        "-mpegts_start_pid", "256", "-muxrate", str(rate), "-f", "mpegts", "-"
    ], timeout=30)
    assert data and len(data) % 188 == 0
    with tempfile.TemporaryDirectory(dir=".") as folder, socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sender:
        sender.bind((HOST, 0))
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
            receiver.bind((HOST, 0))
            address = receiver.getsockname()
        with subprocess.Popen([
            str(binary), "--listen", f"{HOST}:{address[1]}", "--mode", "rtp" if review else "udp",
            "--monitor", "yes", "--record", "full.ts", "--sample", "tail.ts", "--progress", "yes"
        ], cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            try:
                size, advances, receipt = capture(proc, sender, address, data, rtp=review, rtp_gap=review, rate=rate)
            finally:
                if proc.poll() is None:
                    proc.kill()
        full = Path(folder) / "full.ts"
        assert hashlib.sha256(full.read_bytes()).digest() == hashlib.sha256(data).digest()
        assert size == len(data) and (Path(folder) / "tail.ts").read_bytes() == data
        assert not list(Path(folder).glob("*.partial"))
        info = json.loads(subprocess.check_output([
            "ffprobe", "-v", "error", "-count_frames", "-show_entries",
            "program=program_id:stream=id,codec_name,codec_type,nb_read_frames,width,height,r_frame_rate,color_range,color_space,color_transfer,color_primaries", "-of", "json", str(full)
        ], timeout=30))
        assert info["programs"] and {s["codec_type"] for s in info["streams"]
                                     if int(s.get("nb_read_frames", "0")) > 0} >= {"audio", "video"}
        if review:
            assert len(info["programs"]) == 1 and info["programs"][0]["program_id"] == 1
            streams = {s["codec_type"]: s for s in info["streams"]}
            video, audio = streams["video"], streams["audio"]
            assert (video["id"], video["codec_name"], video["width"], video["height"],
                    video["r_frame_rate"], video["nb_read_frames"]) == ("0x100", "h264", 320, 192, "24/1", "192")
            assert all(video.get(k) == v for k, v in (("color_range", "tv"), ("color_space", "bt709"),
                       ("color_transfer", "bt709"), ("color_primaries", "bt709")))
            assert audio["id"] == "0x101" and audio["codec_name"] == "aac"
        if keep_full is not None:
            os.link(full, keep_full)
        if keep_receipt is not None:
            save_receipt(keep_receipt, receipt)
        print(f"PASS tiny bytes={len(data)} SHA256={hashlib.sha256(data).hexdigest()} advances={advances} Stop A/V")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run without Python optimization to enable assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--rtp", action="store_true", help="send MPEG-TS over RTP (PT 33)")
    parser.add_argument("--rtp-gap", action="store_true",
                        help="send RTP with one sequence gap and all TS payloads")
    parser.add_argument("--keep-full", type=Path, metavar="/absolute/path/full.ts",
                        help="save the verified full recording to a new file")
    parser.add_argument("--keep-receipt", type=Path, help="save the actual final JSON receipt to a new file (requires --keep-full)")
    parser.add_argument("--multiprogram", action="store_true", help="capture two distinct programs over RTP")
    parser.add_argument("--rolling", action="store_true", help="use a short multiplex exceeding the rolling sample cap")
    parser.add_argument("--tiny", action="store_true", help="run the fast native handoff capture")
    parser.add_argument("--review", action="store_true", help="capture an eight-second RTP review with one gap")
    parser.add_argument("--large", action="store_true", help="run the controlled large case; --rtp injects one sequence gap")
    parser.add_argument("--late-gap", action="store_true", help="run compact RTP capture with early and final-datagram gaps")
    args = parser.parse_args()
    if args.rolling and (not args.multiprogram or args.large):
        parser.error("--rolling requires --multiprogram without --large")
    if args.multiprogram and (args.tiny or args.review or args.rtp or args.rtp_gap or args.late_gap):
        parser.error("--multiprogram is a separate RTP case")
    if args.late_gap and (args.tiny or args.review or args.large or args.rtp_gap):
        parser.error("--late-gap is a separate RTP case")
    if args.keep_receipt is not None and (args.keep_full is None or not args.keep_receipt.is_absolute()):
        parser.error("--keep-receipt requires an absolute path and --keep-full")
    if args.review and (args.tiny or args.large or args.rtp or args.rtp_gap or not args.keep_full or not args.keep_receipt):
        parser.error("--review requires --keep-full and --keep-receipt and no other case flags")
    if args.tiny and (args.large or args.rtp or args.rtp_gap):
        parser.error("--tiny is a UDP-only case")
    if args.large and args.rtp_gap:
        parser.error("--large uses --rtp to inject one sequence gap")
    if args.keep_full is not None and not args.keep_full.is_absolute():
        parser.error("--keep-full requires an absolute path")
    if args.multiprogram:
        root = Path(__file__).resolve().parents[3]
        for path in (args.keep_full, args.keep_receipt):
            if path is not None and not path.parent.resolve().is_relative_to(root):
                parser.error("multiprogram outputs must be inside the checkout")
    binary = args.binary.resolve(strict=True)
    if args.multiprogram:
        multiprogram_case(binary, args.keep_full, args.keep_receipt, large=args.large, rolling=args.rolling)
    elif args.review:
        tiny_case(binary, args.keep_full, args.keep_receipt, review=True)
    elif args.tiny:
        tiny_case(binary, args.keep_full, args.keep_receipt)
    elif args.large:
        large_case(binary, args.rtp, args.keep_full, args.keep_receipt)
    else:
        main(binary, args.rtp, args.keep_full, args.rtp_gap, args.keep_receipt, args.late_gap)
