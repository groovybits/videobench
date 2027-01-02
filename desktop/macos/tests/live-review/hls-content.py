# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check the generated HLS selection using FFmpeg, independently of the app."""
from array import array
import cmath
import json
import math
import subprocess
import sys


def decode(path, stream, *options):
    return subprocess.check_output([
        "ffmpeg", "-v", "error", "-xerror", "-nostdin", "-protocol_whitelist", "file",
        "-i", path, "-map", stream, *options, "-",
    ])


def pictures(path, stream, count):
    pixels = decode(path, stream, "-frames:v", str(count), "-fps_mode", "passthrough",
                    "-vf", "scale=32:18,format=gray", "-f", "rawvideo")
    size = 32 * 18
    assert len(pixels) == count * size, (path, len(pixels), count)
    return [pixels[i:i + size] for i in range(0, len(pixels), size)]


archive, output = sys.argv[1:]
facts = json.loads(subprocess.check_output([
    "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-show_streams", "-show_frames",
    "-show_entries", "stream=codec_name,duration,sample_rate:frame=media_type,best_effort_timestamp_time,nb_samples",
    "-of", "json", output,
]))
video, audio = facts["streams"]
assert [video["codec_name"], audio["codec_name"]] == ["h264", "aac"]
assert float(video["duration"]) == 2
video_pts = [float(f["best_effort_timestamp_time"]) for f in facts["frames"] if f["media_type"] == "video"]
assert len(video_pts) == 50, video_pts
video_start = video_pts[0]
assert all(abs(t - video_start - i / 25) < .001 for i, t in enumerate(video_pts)), video_pts

# Decode program 1 from the saved archive in presentation order. The marker
# makes the first, second and later seconds independently distinguishable.
source = pictures(archive, "0:p:1:v:0", 75)
for i, frame in enumerate(source):
    low, high = [(220, 255), (90, 165), (0, 30)][i // 25]
    assert low <= frame[2 * 32 + 2] <= high, ("archive marker", i)
for i, (expected, actual) in enumerate(zip(source[:50], pictures(output, "0:v:0", 50))):
    error = sum(abs(a - b) for a, b in zip(expected, actual)) / len(expected)
    assert error < 5, ("B picture differs from the selected source frame", i, error)

sample_rate = 48000
audio_rate = int(audio["sample_rate"])
audio_offset = None
audio_end = None
for frame in facts["frames"]:
    if frame["media_type"] != "audio":
        continue
    pts = float(frame["best_effort_timestamp_time"]) - video_start
    if audio_end is None:
        assert abs(pts) <= .040, ("B audio start", pts)
        audio_offset = pts
    else:
        assert abs(pts - audio_end) < .001, ("B audio timestamp gap or overlap", pts, audio_end)
    audio_end = pts + int(frame["nb_samples"]) / audio_rate
assert audio_end is not None and abs(audio_end - 2) <= .045, ("B audio end", audio_end)

tones = (440, 880, 1320)
window = 1920  # 40 ms, one video frame.
waves = [[cmath.exp(-2j * math.pi * hz * i / sample_rate) for i in range(window)] for hz in tones]


def check_tones(path, stream, seconds, offset=0):
    samples = array("f", decode(path, stream, "-t", str(seconds + .05), "-ac", "1",
                                "-ar", str(sample_rate), "-f", "f32le"))
    # Allow AAC priming and packet rounding near boundaries. The tone change
    # still has to follow the picture marker at one second within a frame.
    for second in range(seconds):
        for block in range(1, 24):
            start = second * sample_rate + block * window - round(offset * sample_rate)
            chunk = samples[start:start + window]
            assert len(chunk) == window, (path, "truncated PCM", start)
            levels = [2 * abs(sum(s * w for s, w in zip(chunk, wave))) / window for wave in waves]
            wanted = levels[second]
            assert wanted > .02 and wanted > 8 * max(levels[:second] + levels[second + 1:]), (
                path, start / sample_rate, tones[second], levels,
            )


check_tones(archive, "0:p:1:a:0", 3)
check_tones(output, "0:a:0", 2, audio_offset)
print("PASS B contains the selected 50 pictures in order and aligned, audible AAC from HLS program 1")
