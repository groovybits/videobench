#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check four unedited timing and audio exports from the portrait sound-shift fixture."""
import argparse
import csv
from decimal import Decimal
import io
import json
from pathlib import Path
import re

PICTURE = "deck_a_time_ms,deck_b_time_ms,video_offset_ms,gap_before"
LEVELS = "channel,bin_start_s,bin_end_s,min,max,rms_linear"
SYNC = "deck_a_time_ms,video_offset_ms,rendered_audio_offset_ms,relative_av_drift_ms,correlation"
NUMBER = re.compile(r"-?(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,6})?")
LIMIT = 128 * 1024


def read_rows(path, header, counts):
    """Parse only the bounded decimal format produced by console.js."""
    if not path.is_file():
        raise ValueError("Expected a regular CSV file")
    with path.open("rb") as stream:
        data = stream.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("CSV exceeds 128 KiB")
    reader = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    columns = header.split(",")
    if next(reader, None) != columns:
        raise ValueError("Unexpected header or column order")
    rows = []
    for i, row in enumerate(reader, 1):
        if i > max(counts) or len(row) != len(columns):
            raise ValueError(f"Unexpected row or column count at data row {i}")
        if header == SYNC and row[2:] == ["", "", ""]:
            row = row[:2]
        if not all(NUMBER.fullmatch(cell) for cell in row):
            raise ValueError(f"Invalid or missing value at data row {i}")
        rows.append(tuple(map(Decimal, row)))
    if len(rows) not in counts:
        raise ValueError(f"Unexpected data row count ({len(rows)})")
    return rows


def picture(path):
    rows = read_rows(path, PICTURE, (240,))
    for index, (a, b, offset, gap) in enumerate(rows):
        # First picture at or after 18.500 s on the 60000/1001 source clock.
        us = ((1109 + index) * 50050 + 1) // 3
        if (a * 1000, b * 1000, offset, gap) != (us, us + 1001000, 1001, 0):
            raise ValueError(f"Incorrect picture clock, offset or gap at pair {index + 1}")
    return {"pairs": len(rows), "offset_ms": 1001}


def levels(path, start_us):
    # Some browsers render mono AAC on two channels. Validate both when present.
    rows = read_rows(path, LEVELS, (160, 320))
    channels = len(rows) // 160
    for ch in range(channels):
        end = start_us
        power = []
        for i, (channel, start, stop, lo, hi, rms) in enumerate(rows[ch*160:(ch+1)*160]):
            a, b = start * 1000000, stop * 1000000
            # ceil(sampleRate / 40) samples per bin, possibly shorter at the end.
            # 44.1 kHz produces 1103 samples per full bin, slightly over 25 ms.
            if (channel != ch+1 or a != end or not 0 < b-a <= 25125
                    or (i < 159 and b-a < 25000) or b > start_us + 4000000
                    or (ch and (start, stop) != rows[i][1:3])):
                raise ValueError(f"Invalid audio clock at channel {ch+1}, bin {i+1}")
            if not (-1 <= lo <= hi <= 1 and 0 <= rms <= max(abs(lo), abs(hi))):
                raise ValueError(f"Invalid levels at channel {ch+1}, bin {i+1}")
            power.append(rms)
            end = b
        if max(power) == min(power):
            raise ValueError(f"Missing level changes on channel {ch+1}")
    return {"channels": channels, "bins_per_channel": 160}


def timing(path):
    rows = read_rows(path, SYNC, (15,))
    baseline = None
    missing, before, after = [], [], []
    for i, (time, video, *measurement) in enumerate(rows):
        if time != 18700 + 250*i or video != 1001:
            raise ValueError(f"Incorrect A/V clock or picture offset at window {i+1}")
        if not measurement:
            missing.append(int(time))
            continue
        sound, drift, correlation = measurement
        residual = sound - video
        # sync.js uses a 5 ms grid and rejects peaks at the ±300 ms search limits.
        if abs(residual) >= 300 or residual % 5 or not Decimal("0.8") <= correlation <= 1:
            raise ValueError(f"Invalid lag or correlation at window {i+1}")
        if baseline is None:
            baseline = residual
        if drift != residual - baseline:
            raise ValueError(f"Inconsistent relative drift at window {i+1}")
        # Use the same stable windows and tolerance as graph-clock.cjs.
        if time < 20200:
            before.append(int(drift))
        elif time >= 20900:
            after.append(int(drift))
    if len(before) < 3 or len(after) < 3:
        raise ValueError("Need at least three estimates on each side of the sound change")
    if any(abs(d) > 15 for d in before) or any(abs(d-80) > 15 for d in after):
        raise ValueError("Relative drift outside the 15 ms tolerance")
    return {"windows": len(rows), "missing_estimate_times_ms": missing,
            "before_ms": before, "after_ms": after}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("picture", "levels_a", "levels_b", "sync"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    result = {"scope": "Portrait sound-shift CSVs only", "device_verified": False, "passed": True}
    for name, check, extra in (("picture", picture, ()), ("levels_a", levels, (18500000,)),
                               ("levels_b", levels, (19501000,)), ("sync", timing, ())):
        try:
            result[name] = check(getattr(args, name), *extra)
        except (OSError, UnicodeError, csv.Error):
            result[name] = {"error": "Missing, unreadable or malformed CSV"}
            result["passed"] = False
        except ValueError as exc:
            result[name] = {"error": str(exc)}
            result["passed"] = False
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
