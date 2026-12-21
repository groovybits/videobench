"""Quantify zero-bit transitions on a synthetic hold, small motion, a cut and large motion."""
import argparse
import csv
import json
from pathlib import Path
import subprocess
import sys

import numpy as np

from beta_cases import pictures  # pinned ffmpeg-phalign/crate-test on PYTHONPATH


def ffmpeg(data, *args):
    return subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-threads", "1", "-filter_threads", "1",
         *args, "pipe:1"], input=data, stdout=subprocess.PIPE, check=True
    ).stdout


def measure(program, thumbnails):
    result = subprocess.run([str(Path(program).resolve())], input=thumbnails,
                            stdout=subprocess.PIPE, check=True)
    rows = list(csv.DictReader(result.stdout.decode("ascii").splitlines()))
    assert len(rows) == 176 and rows[0]["changed_bits"] == rows[0]["percent"] == ""
    for i, row in enumerate(rows):
        assert int(row["frame"]) == i and row["valid_hash"] == "true"
        if i:
            assert 0 <= int(row["changed_bits"]) <= 64
            assert float(row["percent"]) == int(row["changed_bits"]) * 100 / 64
    return rows


def tiles(program, input_bytes, args):
    # Scale once, then hash each tile in its own temporal sequence.
    gray = ffmpeg(input_bytes, *args, "-vf", "scale=96:96:flags=area,format=gray", "-f", "rawvideo")
    grid = np.frombuffer(gray, dtype="u1").reshape(176, 3, 32, 3, 32)
    return [measure(program, grid[:, y, :, x, :].tobytes()) for y in range(3) for x in range(3)]


def run(program):
    quiet, busy = pictures("beacon")[12:78], pictures("traffic")[:50]
    frames = np.concatenate((np.repeat(quiet[:1], 30, axis=0), quiet, busy,
                             np.repeat(busy[-1:], 30, axis=0)))
    raw = ("-f", "rawvideo", "-s", "256x144", "-pix_fmt", "yuv420p", "-r", "30", "-i", "-")
    scale = ("-vf", "scale=32:32:flags=area,format=gray", "-f", "rawvideo")
    encoded = ffmpeg(frames.tobytes(), *raw, "-c:v", "libx264", "-preset", "veryfast",
                     "-crf", "33", "-threads", "1", "-f", "h264")
    original = ffmpeg(frames.tobytes(), *raw, *scale)
    compressed = ffmpeg(encoded, "-f", "h264", "-i", "-", *scale)
    tracks = [measure(program, data) for data in (original, compressed)]
    regions = [tiles(program, frames.tobytes(), raw), tiles(program, encoded, ("-f", "h264", "-i", "-"))]
    thumbs = np.frombuffer(original, dtype="u1").reshape(176, -1).astype("i2")
    # Point 30 is another copy of the held frame. Count only internal motion transitions.
    segments = (("hold", 1, 31), ("beacon", 31, 96), ("cut", 96, 97),
                ("traffic", 97, 146), ("hold", 146, 176))
    for name, start, stop in segments:
        for i in range(start, stop):
            sad = int(np.abs(thumbs[i] - thumbs[i-1]).sum())
            assert (sad == 0) == (name == "hold")
            if name == "hold":
                assert tracks[0][i]["changed_bits"] == "0"
            maxima = [max(int(tile[i]["changed_bits"]) for tile in group) for group in regions]
            if name == "hold":
                assert maxima[0] == 0
            yield [i, name, sad, *(track[i]["changed_bits"] for track in tracks), *maxima]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("probe")
    parser.add_argument("--report", type=Path, help="Write a standalone interactive HTML plot")
    args = parser.parse_args()
    rows = list(run(args.probe))
    writer = csv.writer(sys.stdout)
    writer.writerow(["frame_30hz", "segment", "source_gray32_sad", "source_bits", "crf33_bits",
                     "source_peak_tile_bits", "crf33_peak_tile_bits"])
    writer.writerows(rows)
    if args.report:
        template = Path(__file__).with_suffix(".html").read_text(encoding="utf-8")
        payload = json.dumps(rows, separators=(",", ":"))
        with args.report.open("x", encoding="utf-8") as output:
            output.write(template.replace("/*DATA*/[]", payload))
