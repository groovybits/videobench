#!/usr/bin/env python3
"""Reproduce one controlled switch on recordings. No user media or network."""
# SPDX-License-Identifier: LGPL-2.1-or-later
import argparse
import json
import re
import subprocess
from pathlib import Path


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason)


def run(*args):
    return subprocess.check_output(args)


def encode(*args):
    run("ffmpeg", "-nostdin", "-v", "error", "-n", *args[:-1],
        "-c:v", "ffv1", "-c:a", "pcm_s16le", args[-1])


def measure(a, b):
    graph = "[0:v][1:v][0:a][1:a]avalign[va][vb][aa][ab]"
    cmd = ["ffmpeg-phalign", "-hide_banner", "-nostdin", "-nostats", "-i", a, "-i", b,
           "-filter_complex", graph, "-map", "[va]", "-map", "[vb]",
           "-map", "[aa]", "-map", "[ab]", "-f", "null", "-"]
    log = subprocess.run(cmd, stderr=subprocess.PIPE, check=True, text=True).stderr
    b.with_suffix(".log").write_text(log)
    cli = json.loads(run("framealign", "--av-align", a, b))
    b.with_suffix(".json").write_text(json.dumps(cli, indent=2) + "\n")
    matches = [tuple(map(int, row)) for row in re.findall(
        r"pair=\d+ reference=(\d+) candidate=(\d+) distance=(\d+)", log)]
    require(matches == [tuple(row) for row in cli["pairs"]], "CLI and filter disagree")
    require(len(matches) == 120, "incomplete or extra pairs")
    delay = matches[0][1] - matches[0][0]
    require(all((i, i+delay, 0) == row for i, row in enumerate(matches)),
            "ambiguous, changed or interrupted sequence")
    audio = cli["audio"]
    for key in ("lag_samples", "audio_delay_us", "overlap_samples", "av_delta_us"):
        values = re.findall(r"\b" + key + r"=(-?\d+)\b", log)
        require(values == [str(audio[key])], key + " unknown or inconsistent")
    require(audio["overlap_samples"] == 192000 and audio["sample_rate"] == 48000
            and audio["correlation"] == 1, "incomplete sound match")
    require(audio["audio_delay_us"] * 48000 == audio["lag_samples"] * 1000000,
            "inconsistent audio time base")
    require("video_delay_range_us=300000,300000" in log and delay == 9,
            "unexpected picture delay for this test")
    ready = audio["av_delta_us"] == 0 and audio["lag_samples"] == delay * 1600
    print(b.name, len(matches), "pairs,", delay, "frames,", audio["lag_samples"],
          "samples, relative A/V", audio["av_delta_us"], "us", "GO" if ready else "HOLD")
    return ready, delay, audio["lag_samples"]


def decode(path):
    pictures = run("ffmpeg", "-v", "error", "-i", path, "-map", "0:v",
                   "-fps_mode", "passthrough", "-pix_fmt", "yuv420p", "-f", "rawvideo", "-")
    times = run("ffprobe", "-v", "error", "-select_streams", "v:0",
                "-show_entries", "frame=pts_time", "-of", "csv=p=0", path)
    sound = run("ffmpeg", "-v", "error", "-i", path, "-map", "0:a", "-f", "s16le", "-")
    require(len(pictures) == 120 * 320 * 180 * 3 // 2 and len(times.splitlines()) == 120,
            "incorrect picture count")
    require(len(sound) == 192000 * 2, "incorrect count of mono audio samples")
    return pictures, times, sound


def main(folder):
    folder.mkdir(parents=True, exist_ok=False)
    a, b, late, out = [folder / (n+".mkv") for n in ("primary", "spare", "late-sound", "joined")]
    encode("-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=4",
           "-f", "lavfi", "-i", "anoisesrc=color=pink:seed=5566:sample_rate=48000:duration=4:amplitude=0.08", a)
    for samples, name in [(14400, b), (19200, late)]:
        encode("-i", a, "-vf", "tpad=start=9:start_mode=add:color=black",
               "-af", f"adelay={samples}S:all=1", name)
    safe, frames, lag = measure(a, b)
    hold, _, wrong_lag = measure(a, late)
    require(safe and not hold and wrong_lag-lag == 4800, "unexpected handoff decision")
    # This source is exactly 30 fps and 48 kHz. Join video and audio separately
    # to avoid padding the first audio segment to a rounded video duration.
    graph = ("[0:v]trim=end_frame=60,setpts=PTS-STARTPTS[va];"
             "[0:a]atrim=end_sample=96000,asetpts=N/SR/TB[aa];"
             f"[1:v]trim=start_frame={60+frames},setpts=PTS-STARTPTS[vb];"
             f"[1:a]atrim=start_sample={96000+lag},asetpts=N/SR/TB[ab];"
             "[va][vb]concat=n=2:v=1:a=0,settb=1/30,setpts=N[v];"
             "[aa][ab]concat=n=2:v=0:a=1,asetpts=N/SR/TB[a]")
    encode("-i", a, "-i", b, "-filter_complex", graph, "-map", "[v]", "-map", "[a]",
           "-fps_mode", "passthrough", out)
    require(decode(a) == decode(out), "decoded video, picture times or PCM changed")
    print("PASS 120 pictures, all picture timestamps and 192000 audio samples match exactly.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new folder for generated files")
    main(parser.parse_args().output.resolve())
