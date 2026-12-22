#!/usr/bin/env python3
"""Verify full, zero-offset VideoBench exports from two distinct same-clock encodes.

Checks sample identity and timestamp coverage against decoded frames, not pixels.
Clip warnings are reported once per deck and fail only with --require-clean.
"""
import argparse
import csv
import filecmp
from fractions import Fraction
import json
from pathlib import Path
import subprocess


def timestamps(path):
    probe = subprocess.run([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0",
        "-show_entries", "stream=time_base,nb_frames:frame=best_effort_timestamp",
        "-of", "json", str(path.resolve()),
    ], text=True, capture_output=True)
    if probe.returncode or probe.stderr.strip():
        raise ValueError(f"FFprobe failed for {path.name} (status {probe.returncode}) {probe.stderr.strip()}")
    data = json.loads(probe.stdout)
    if not data.get("streams") or not data.get("frames"):
        raise ValueError(f"No decoded video frames in {path.name}")
    stream = data["streams"][0]
    scale = Fraction(stream["time_base"]) * 1_000_000
    times = [int(f["best_effort_timestamp"]) * scale for f in data["frames"]]
    if "nb_frames" in stream and len(times) != int(stream["nb_frames"]):
        raise ValueError(f"Incomplete decode of {path.name}")
    if times[0] < 0 or any(t <= prev for prev, t in zip(times, times[1:])):
        raise ValueError(f"Invalid decoded timestamp order in {path.name}")
    return times


def verify(pairs, a, b):
    if filecmp.cmp(a, b, shallow=False):
        raise ValueError("Use two distinct encodes to exercise both capture paths")
    native = timestamps(a)
    if native != timestamps(b):
        raise ValueError("A and B have different decoded frame counts or timestamps")

    zero = ("b_minus_a_us", "a_truncated", "b_truncated", "seek_preview",
            "identical_files", "a_partial", "b_partial")
    required = set(zero)
    for deck in ("a", "b"):
        required.update((deck + "_sample", deck + "_time_us", deck + "_capture_warning"))
    warnings = {}
    count = 0
    previous = -1
    with pairs.open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source, strict=True)
        header = reader.fieldnames or []
        if len(set(header)) != len(header) or not required.issubset(header):
            raise ValueError("Missing or duplicate CSV columns")
        for count, row in enumerate(reader, 1):
            if None in row or None in row.values() or count > len(native):
                raise ValueError(f"Malformed or extra pair {count}")
            for key in zero:
                if row[key] != "0":
                    raise ValueError(f"Pair {count} requires {key}=0")
            # Match the player's Math.round for nonnegative media times.
            stamp = int(native[count - 1] + Fraction(1, 2))
            if stamp <= previous:
                raise ValueError(f"Duplicate microsecond timestamp at pair {count}")
            previous = stamp
            for deck in ("a", "b"):
                if row[deck + "_sample"] != str(count):
                    raise ValueError(f"Wrong {deck}_sample at pair {count}")
                if row[deck + "_time_us"] != str(stamp):
                    raise ValueError(f"Wrong {deck}_time_us at pair {count}, expected {stamp}")
                warning = row[deck + "_capture_warning"]
                if warning not in ("0", "1"):
                    raise ValueError(f"Invalid {deck}_capture_warning at pair {count}")
                if deck in warnings and warnings[deck] != (warning == "1"):
                    raise ValueError(f"Changing {deck}_capture_warning at pair {count}")
                warnings[deck] = warning == "1"
    if count != len(native):
        raise ValueError(f"Expected {len(native)} pairs, found {count}")
    return {"pair_count": count, "timestamps_exact": True, "clip_capture_warnings": warnings}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pairs", type=Path, metavar="PAIRS_CSV")
    parser.add_argument("a", type=Path, metavar="A_MP4")
    parser.add_argument("b", type=Path, metavar="B_MP4")
    parser.add_argument("--require-clean", action="store_true", help="fail on any clip capture warning")
    args = parser.parse_args()
    try:
        result = verify(args.pairs, args.a, args.b)
    except (OSError, ValueError, KeyError, ZeroDivisionError, csv.Error) as error:
        parser.exit(1, f"Export check failed. {error}\n")
    print(json.dumps(result, indent=2))
    if args.require_clean and any(result["clip_capture_warnings"].values()):
        parser.exit(1, "Export check failed. Capture warning present.\n")


if __name__ == "__main__":
    main()
