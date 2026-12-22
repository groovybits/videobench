#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline check of the two Beta 7 phone kit Report CSVs. No device result."""
import argparse
import csv
import io
import json
from pathlib import Path
import re
import stat

MAP = "a_time_us,b_time_us,b_minus_a_us,picture_id".split(",")
REPORT = (
    "a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,hash_distance,"
    "preview_rgb_mse,preview_psnr_db,a_capture_warning,b_capture_warning,"
    "a_truncated,b_truncated,seek_preview,identical_files,a_partial,b_partial"
).split(",")
LIMIT = 128 * 1024


def read_csv(path, columns):
    """Read a bounded UTF-8 CSV. Never echo cell contents or local paths."""
    if not stat.S_ISREG(path.stat().st_mode):
        raise ValueError("Expected a regular CSV file")
    with path.open("rb") as source:
        data = source.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("CSV exceeds 128 KiB")
    reader = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    if next(reader, None) != columns:
        raise ValueError("Unexpected column names or order")
    rows = []
    for line, row in enumerate(reader, 2):
        if len(row) != len(columns) or any(len(cell) > 32 for cell in row):
            raise ValueError(f"Malformed CSV row {line}")
        if len(rows) >= 512:
            raise ValueError("Too many rows for a phone kit export")
        rows.append(row)
    if not rows:
        raise ValueError("CSV has no data rows")
    return rows


def reference(path, cut):
    # Round nonnegative 60000/1001 timestamps to the nearest microsecond.
    def us(i):
        return (i * 50050 + 1) // 3

    rows = read_csv(path, MAP)
    result = []
    for ident in range(1109, 1349):
        if cut and 1229 <= ident <= 1240:
            continue
        n = len(result)
        a = us(ident)
        b = us(n if cut else ident + 60)
        if n >= len(rows) or rows[n] != list(map(str, (a, b, b - a, ident))):
            raise ValueError(f"Unexpected source ID or clock at reference pair {n + 1}")
        # A retains the twelve unpaired samples. B's cut starts at time zero.
        result.append((ident - 1108, n + 1, a, b, b - a))
    if len(rows) != len(result):
        raise ValueError("Unexpected extra reference rows")
    return result


def verify(kit, report, cut):
    expected = reference(kit / ("expected-cut.csv" if cut else "expected-B.csv"), cut)
    rows = read_csv(report, REPORT)
    observed = []
    # Start A is nonzero. Start B is nonzero only in the sound test.
    required = ["0", "0", "1", "0" if cut else "1", "0", "0", "0", "0"]
    flags = {}
    for i, row in enumerate(rows, 1):
        if (not all(re.fullmatch(r"(?:0|[1-9][0-9]{0,9})", v) for v in row[:4] + row[5:6])
                or not re.fullmatch(r"(?:0|-?[1-9][0-9]{0,9})", row[4])
                or any(v not in ("0", "1") for v in row[8:])):
            raise ValueError(f"Invalid number or flag at pair {i}")
        if (int(row[5]) > 64 or not re.fullmatch(r"[0-9]{1,5}\.[0-9]{6}", row[6])
                or float(row[6]) > 65025 or (row[7] == "Inf") != (float(row[6]) == 0)
                or (row[7] != "Inf" and not re.fullmatch(r"[0-9]{1,3}\.[0-9]{4}", row[7]))):
            raise ValueError(f"Invalid preview metric at pair {i}")
        for key, value, want in zip(REPORT[8:], row[8:], required):
            if value != want:
                flags.setdefault(key, i)
        observed.append(tuple(map(int, row[:5])))
    expected_set, actual_set = set(expected), set(observed)
    first = next((i for i, (a, b) in enumerate(zip(expected, observed), 1) if a != b), None)
    if first is None and len(expected) != len(observed):
        first = min(len(expected), len(observed)) + 1
    return {
        "csv_exact": observed == expected and not flags,
        "expected": len(expected), "observed": len(observed),
        "distinct_expected_pairs_found": len(expected_set & actual_set),
        "missing_expected_pairs": len(expected_set - actual_set),
        "unexpected_distinct_pairs": len(actual_set - expected_set),
        "duplicate_rows_by_pair": len(observed) - len(actual_set),
        "first_mismatched_pair": first,
        "first_bad_pair_by_flag": flags,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kit", type=Path, help="directory containing both expected CSVs")
    parser.add_argument("sound", type=Path, help="Report for A.mp4 and B.mp4")
    parser.add_argument("cut", type=Path, help="Report for A.mp4 and cut.mp4")
    args = parser.parse_args()
    result = {"scope": "CSV pair maps and capture flags only", "device_verified": False}
    for label, report in (("sound", args.sound), ("cut", args.cut)):
        try:
            result[label] = verify(args.kit, report, label == "cut")
        except (OSError, UnicodeError, csv.Error):
            result[label] = {"csv_exact": False, "error": "Missing, unreadable or malformed CSV"}
        except ValueError as exc:
            result[label] = {"csv_exact": False, "error": str(exc)}
    print(json.dumps(result, indent=2))
    return 0 if result["sound"]["csv_exact"] and result["cut"]["csv_exact"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
