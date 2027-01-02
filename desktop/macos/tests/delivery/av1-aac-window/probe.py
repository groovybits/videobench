#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Measure AV1 folder audio clocks with disposable media. See README.md."""
import json
import os
from pathlib import Path
from subprocess import check_output
from tempfile import TemporaryDirectory


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args):
    return check_output(args, cwd=work, timeout=90, env={**os.environ, "SVT_LOG": "1"})


def ff(*args):
    return run("ffmpeg", "-v", "error", "-nostdin", "-n", "-filter_threads", "1", *args)


def fixture():
    ff("-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=0.75",
       "-c:v", "libx264", "-threads:v", "2", "-crf", "21", "-preset", "veryfast", "picture.mp4")
    tones = ["-f", "lavfi", "-i", "aevalsrc=0.32*sin(2*PI*440*t)|0.32*sin(2*PI*660*t):s=44100:d=0.070",
             "-f", "lavfi", "-i", "aevalsrc=0.32*sin(2*PI*880*t)|0.32*sin(2*PI*1100*t):s=44100:d=0.090"]
    ff("-i", "picture.mp4", *tones, "-map", "0:v", "-map", "1:a", "-map", "2:a",
       "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-threads:a", "1",
       "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=spa",
       "-disposition:a:0", "default", "-disposition:a:1", "0", "-movie_timescale", "44100", "pair.mp4")


def probe(path):
    return json.loads(run("ffprobe", "-v", "error", "-show_entries",
                          "stream=codec_name,time_base,duration_ts,channels,sample_rate:stream_tags=language:"
                          "packet=stream_index,pts,dts,duration,data_hash",
                          "-show_data_hash", "sha256", "-of", "json", path))


def box(data, kind, index=0):
    # Only the small, non-fragmented MP4s generated below are supported.
    while data:
        size = int.from_bytes(data[:4], "big")
        check(8 <= size <= len(data), f"Invalid MP4 box while looking for {kind}")
        if data[4:8] == kind:
            if index == 0:
                return data[8:size]
            index -= 1
        data = data[size:]
    raise ValueError(f"Missing {kind}")


def audio_header_ms(path):
    movie = box((Path(work) / path).read_bytes(), b"moov")
    clock = box(movie, b"mvhd")
    audio = box(movie, b"trak", 1)
    header = box(audio, b"tkhd")
    handler = box(box(audio, b"mdia"), b"hdlr")
    check(clock[0] == header[0] == 0 and int.from_bytes(clock[12:16], "big") == 1000
          and handler[8:12] == b"soun", f"Unexpected movie clock or track order in {path}")
    return int.from_bytes(header[20:24], "big")


def decoded(*options):
    return ff("-i", "pair.mp4", "-map", "0:a:1", *options, "-c:a", "pcm_f32le", "-f", "f32le", "-")


def render(start, delta, end):
    # Output-side seek removes Start once. atrim uses the original input clock.
    mode = "ordinary" if delta is None else f"limit{delta:+d}"
    path = f"cut-{start}-{mode}.mp4"
    limit = [] if delta is None else ["-af", f"atrim=end_pts={end + delta}"]
    ff("-threads", "2", "-i", "pair.mp4", "-map", "0:v:0", "-map", "0:a:1",
       "-ss", f"0.{start:03d}", "-c:v", "libsvtav1", "-threads:v", "2", "-svtav1-params", "lp=1",
       "-preset", "8", "-g", "60", "-b:v", "500k", "-fps_mode:v", "passthrough", "-enc_time_base:v", "demux",
       "-c:a", "aac", "-threads:a", "1", "-ar", "44100", "-ac", "2", "-b:a", "192k", *limit, path)
    data = probe(path)
    video, audio = data["streams"]
    check(video["codec_name"] == "av1" and audio["codec_name"] == "aac" and
          audio["channels"] == 2 and audio["time_base"] == "1/44100" and
          audio["tags"]["language"] == "spa", path)
    pictures = [p for p in data["packets"] if p["stream_index"] == 0]
    check(len(pictures) == 18 - (start * 24 + 999) // 1000 and
          all(p.get("data_hash") and "pts" in p and "dts" in p for p in pictures), path)
    last = [p for p in data["packets"] if p["stream_index"] == 1][-1]
    return path, (video, pictures), last["pts"] + last["duration"], audio["duration_ts"]


with TemporaryDirectory(prefix="av1-window-") as work:
    for tool in ("ffmpeg", "ffprobe"):
        print(run(tool, "-version").decode().splitlines()[0])
    run("swiftc", "-parse-as-library", str(Path(__file__).with_name("AudioRead.swift").resolve()), "-o", "read")
    fixture()
    _, english, spanish = probe("pair.mp4")["streams"]
    end = spanish["duration_ts"]
    check(english["duration_ts"] == 3087 and end == 3969 and spanish["time_base"] == "1/44100" and
          spanish["tags"]["language"] == "spa", "Unexpected generated track duration or language")
    source = decoded()
    rows = []
    for ms in [*range(40, 50), 89]:
        expected = end - (441 * ms + 5) // 10
        # Check the seek against stereo float PCM, including half-sample ties.
        cut = decoded("-ss", f"0.{ms:03d}", "-af", f"atrim=end_pts={end}")
        check(len(cut) == expected * 8 and cut == source[(end - expected) * 8:end * 8],
              f"Different seek rounding or source span at {ms} ms")
        reference = None
        for offset in (None, 0, -1, 1):
            name, picture, packet, duration = render(ms, offset, end)
            if reference is None:
                reference = picture
            check(picture == reference, f"Changed AV1 packets or timing in {name}")
            rows.append((name, ms, offset, expected, packet, duration))

    check(len(rows) == 44, "Missing comparison")
    reads = run("./read", *(r[0] for r in rows)).decode().splitlines()
    samples = {name: (int(n), float(sec)) for name, n, sec in map(str.split, reads)}
    print("Start_ms  filter  wanted  packet_end  duration_ts  Apple_frames  Apple_range_ms  header_ms")
    errors = []
    for name, ms, offset, expected, packet, duration in rows:
        frames, seconds = samples[name]
        header = audio_header_ms(name)
        mode = "none" if offset is None else f"{offset:+d}"
        print(f"{ms:8} {mode:>7} {expected:7} {packet:11} {duration:12} {frames:13} {seconds*1000:15.3f} {header:10}")
        if offset == 0 and ms % 10 in (0, 6, 7, 8, 9):
            if not (expected == packet == duration == frames and header == 90 - ms
                    and abs(seconds * 1000 - header) < 0.001):
                errors.append(name)
        if offset in (-1, 1) and packet != expected + offset:
            errors.append(name)
    check(not errors, f"Inspect packet or reader disagreement in {errors}")
    print("PASS 11 seeks, 44 files, 6 exact timing checks and 22 one-frame fault controls")
