"""Probe the Mac Source fps folder writer with two generated transport programs."""
import argparse
from array import array
from math import cos, pi, sin
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
MAC = HERE.parents[2]
ROOT = MAC.parents[1]


def run(*args, **options):
    return subprocess.run(args, check=True, timeout=120, **options).stdout


def stereo(folder, tag, left, right):
    path = folder / (tag + ".mp4")
    probe = run("ffprobe", "-v", "error", "-select_streams", "a", "-show_entries",
                "stream=codec_name,sample_rate,channels:stream_tags=language", "-of", "json",
                path, capture_output=True)
    stream, = json.loads(probe)["streams"]
    assert stream["codec_name"] == "aac" and stream["tags"]["language"] == tag
    assert stream["channels"] == 2 and stream["sample_rate"] == "48000"
    samples = array("h", run("ffmpeg", "-v", "error", "-nostdin", "-threads", "2", "-i", path,
                             "-map", "0:a:0", "-f", "s16le", "-", capture_output=True))
    for channel, expected in enumerate((left, right)):
        signal = samples[96000 + channel:192000:2]
        assert len(signal) == 48000

        def energy(hz):
            step = 2 * pi * hz / 48000
            return sum(sum(v * f(step * i) for i, v in enumerate(signal)) ** 2 for f in (cos, sin))

        power = energy(expected)
        assert power > 1e14
        assert all(power > 100 * energy(hz) for hz in (440, 660, 880, 1100) if hz != expected)
    print("PASS", tag, left, right, "Hz")


def check(folder, strict):
    modules = ("StaticServer", "SelectedFile", "VMAFJob", "MovieReader", "QuickEncodes",
               "PlaybackCopy", "AV1ReviewFile", "DeliveryEncode", "TransportMovie")
    run("xcrun", "swiftc", "-j", "2", "-parse-as-library", "-target",
        os.uname().machine + "-apple-macos14.0", "-module-cache-path", folder / "cache",
        *(MAC / "Sources" / (m + ".swift") for m in modules), HERE / "Program.swift",
        "-o", folder / "probe")
    shutil.copyfile(ROOT / "lab/videobench/bench.js", folder / "bench.js")
    cmd = ["ffmpeg", "-v", "error", "-nostdin", "-n", "-filter_threads", "1"]
    for size, left, right in [("320x180", 880, 1100), ("640x360", 440, 660)]:
        cmd += ["-f", "lavfi", "-i", f"testsrc2=size={size}:rate=24:duration=3",
                "-f", "lavfi", "-i", f"aevalsrc=0.16*sin(2*PI*{left}*t)|0.16*sin(2*PI*{right}*t):s=48000:d=3"]
    for index in range(4):
        cmd += ["-map", str(index)]
    run(*cmd, "-c:v", "libx264", "-threads:v", "2", "-preset", "veryfast", "-bf", "0", "-g", "24",
        "-c:a", "aac", "-threads:a", "1", "-b:a", "160k",
        "-metadata:s:a:0", "language=spa", "-metadata:s:a:1", "language=eng",
        "-program", "program_num=102:st=0:st=1", "-program", "program_num=101:st=2:st=3",
        "-streamid", "0:513", "-streamid", "1:514", "-streamid", "2:257", "-streamid", "3:258",
        "-f", "mpegts", folder / "two.ts")
    env = dict(os.environ, TMPDIR=str(folder) + "/", HOME=str(folder), CFFIXED_USER_HOME=str(folder))
    output = run(folder / "probe", cwd=folder, env=env, stdout=subprocess.PIPE, text=True)
    print("Result, language, first picture in ms before and after export")
    print(output, end="")
    stereo(folder, "eng", 440, 660)
    stereo(folder, "spa", 880, 1100)
    lines = [line.split() for line in output.splitlines() if line.startswith(("EXACT ", "SHIFT "))]
    assert [line[1] for line in lines] == ["eng", "spa"]
    for status, tag, before, after in lines:
        if status == "SHIFT":
            if strict or abs(float(after) - 41) > 0.000001:
                raise SystemExit(f"{tag} moved from {before} to {after} ms")
            print("REPRO", tag, "first picture shifted to 41 ms")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without Python optimization")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strict", action="store_true", help="Fail on any change to the first picture time")
    with tempfile.TemporaryDirectory() as tmp:
        check(Path(tmp), parser.parse_args().strict)
