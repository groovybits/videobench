#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Replay the generated 16/15 control through libvmaf without realigning it.

POSIX only. Supply trusted local tools, a native quality report and the exact
MP4 inputs used to produce it. stdout contains a JSON summary and I420 hashes.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
from threading import Timer

PICTURE = 1920 * 1080 * 3 // 2
COUNTS = (16, 15)
OPTIONS = ["-nostdin", "-nostats", "-v", "error", "-xerror", "-noauto_conversion_filters"]


def local(path):
    if not path.is_file():
        raise ValueError("Expected a regular local file")
    return path.resolve(strict=True)


def digest(path):
    if path.suffix.lower() != ".mp4" or not 0 < path.stat().st_size <= 256 * 1024**2:
        raise ValueError("Expected an original MP4 up to 256 MiB")
    h = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024**2), b""):
            h.update(chunk)
    return h.hexdigest()


def feed(ffmpeg, path, target, count, writer):
    # Let the decoder reorder B-pictures, then count all displayed frames.
    command = [ffmpeg, *OPTIONS, "-threads", "1", "-protocol_whitelist", "file", "-f", "mov",
               "-enable_drefs", "0", "-use_absolute_path", "0", "-max_pixels", "2073600",
               "-i", path, "-map", "0:v:0", "-an", "-fps_mode", "passthrough", "-pix_fmt", "yuv420p",
               "-c:v", "rawvideo", "-threads", "1", "-f", "rawvideo", "pipe:1"]
    with writer, subprocess.Popen(command, stdout=subprocess.PIPE, bufsize=0) as decoder:
        deadline = Timer(120, decoder.kill)
        deadline.start()
        try:
            picture = memoryview(bytearray(PICTURE))
            hashes = []
            for index in range(count):
                view = picture
                while view:
                    n = decoder.stdout.readinto(view)
                    if not n:
                        raise IOError("Early decode EOF")
                    view = view[n:]
                if index not in target:
                    continue
                hashes.append(hashlib.sha256(picture).hexdigest())
                view = picture
                while view:
                    n = writer.write(view)
                    if not n:
                        raise IOError("Early scoring EOF")
                    view = view[n:]
            if decoder.stdout.read(1) or decoder.wait(timeout=10) or len(hashes) != len(target):
                raise IOError("Unexpected decoded count or decoder failure")
            return hashes
        finally:
            deadline.cancel()
            if decoder.poll() is None:
                decoder.kill()


def score(root, ffmpeg, cli, paths, pairs):
    cli["copy_model"](root)
    # Reuse the native model and feature settings. libvmaf takes candidate first.
    graph = "[1:v:0][0:v:0]libvmaf=" + cli["GRAPH"].split("libvmaf=", 1)[1]
    cmd = [ffmpeg, *OPTIONS, "-filter_complex_threads", "1"]
    with ExitStack() as stack:
        readers, writers = [], []
        for _ in paths:
            r, w = os.pipe()
            readers.append(stack.enter_context(os.fdopen(r, "rb", buffering=0)))
            writers.append(stack.enter_context(os.fdopen(w, "wb", buffering=0)))
            cmd += ["-protocol_whitelist", "pipe", "-threads", "1", "-thread_queue_size", "1",
                    "-analyzeduration", "1", "-probesize", "32", "-f", "rawvideo", "-video_size", "1920x1080",
                    "-pixel_format", "yuv420p", "-framerate", "24", "-colorspace", "bt709", "-color_range", "tv",
                    "-color_trc", "bt709", "-color_primaries", "bt709", "-i", f"pipe:{r}"]
        cmd += ["-filter_complex", graph, "-map", "[q]", "-fps_mode", "passthrough", "-f", "null", "-"]
        fds = tuple(reader.fileno() for reader in readers)
        with subprocess.Popen(cmd, pass_fds=fds, cwd=root) as scorer, ThreadPoolExecutor(2) as pool:
            for reader in readers:
                reader.close()
            jobs = [pool.submit(feed, ffmpeg, paths[i], {p[i] for p in pairs}, COUNTS[i], writers[i])
                    for i in (0, 1)]
            try:
                status = scorer.wait(timeout=120)
            finally:
                if scorer.poll() is None:
                    scorer.kill()
            if status:
                raise IOError("libvmaf replay failed")
            hashes = [job.result() for job in jobs]
    return json.loads((root / "quality.json").read_bytes()), hashes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ffmpeg", required=True, type=Path, help="paired FFmpeg executable")
    parser.add_argument("--framealign", required=True, type=Path, help="trusted FrameAlign checkout or vmaf_cli.py")
    parser.add_argument("--model", required=True, type=Path, help="pinned vmaf_v1.0.16_3d0h.json")
    parser.add_argument("report", type=Path)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    if os.name != "posix" or not __debug__:
        parser.error("Use POSIX Python 3 with assertions enabled")
    helper = args.framealign / "vmaf_cli.py" if args.framealign.is_dir() else args.framealign
    ffmpeg = local(args.ffmpeg)
    os.environ.pop("FFREPORT", None)
    os.environ["FRAMEALIGN_VMAF_MODEL"] = str(local(args.model))
    cli = runpy.run_path(str(local(helper)))
    paths = [local(args.reference), local(args.candidate)]
    report = local(args.report)
    assert 0 < report.stat().st_size <= 4 * 1024**2, "Invalid report size"
    original = json.loads(report.read_bytes())
    assert original["source_sha256"] == [digest(p) for p in paths], "Original file identity mismatch"
    assert original["models"] == cli["MODELS"] and original["vmaf_alias"] == "neg"
    alignment = original["alignment"]
    assert (alignment["reference_count"], alignment["candidate_count"]) == COUNTS
    pairs = alignment["pairs"]
    assert all(len(row) == 3 and all(type(n) is int and 0 <= n <= 64 for n in row) for row in pairs)
    assert [(a, b) for a, b, _ in pairs] == [(i + int(i >= 7), i) for i in range(15)], "Unexpected control map"
    with tempfile.TemporaryDirectory(prefix="vmaf-replay-") as folder:
        replay, hashes = score(Path(folder), ffmpeg, cli, paths, pairs)
    assert original["source_sha256"] == [digest(p) for p in paths], "Input changed during replay"
    assert replay["version"] == original["version"]
    assert len(replay["frames"]) == len(original["frames"]) == len(pairs)
    keys = set(replay["frames"][0]["metrics"])
    assert keys >= set(cli["METRICS"])
    for i, (a, b) in enumerate(zip(original["frames"], replay["frames"])):
        assert a["frameNum"] == b["frameNum"] == i
        assert a["metrics"]["vmaf"] == a["metrics"]["neg"]
        assert set(a["metrics"]) - {"vmaf"} == set(b["metrics"]) == keys
        for key in keys:
            assert a["metrics"][key] == b["metrics"][key], (i, key, a["metrics"][key], b["metrics"][key])
    pooled = original["pooled_metrics"]
    assert pooled["vmaf"] == pooled["neg"]
    assert {k: v for k, v in pooled.items() if k != "vmaf"} == replay["pooled_metrics"]
    print(json.dumps({"pairs": [p[:2] for p in pairs], "matching_values": len(keys) * len(pairs),
                      "pooled_equal": True, "application_picture_bytes": 2 * PICTURE,
                      "libvmaf": replay["version"], "selected_i420_sha256": hashes}, indent=2))


if __name__ == "__main__":
    main()
