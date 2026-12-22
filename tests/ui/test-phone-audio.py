#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline portrait sound-shift CSV controls. No media, device or browser needed."""
import csv
from fractions import Fraction
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

CHECK = Path(__file__).with_name("phone-audio.py")


def fixture(rate=48000, channels=1):
    picture = ["deck_a_time_ms,deck_b_time_ms,video_offset_ms,gap_before".split(",")]
    for i in range(1109, 1349):
        a, b = (round(Fraction(n * 1001 * 1000000, 60000)) / 1000 for n in (i, i+60))
        picture.append([a, b, 1001, 0])

    def levels(start):
        width = (rate + 39) // 40

        def stamp(i):
            return round(start + min(4, i * width / rate), 6)

        rows = ["channel,bin_start_s,bin_end_s,min,max,rms_linear".split(",")]
        for channel in range(1, channels+1):
            for i in range(160):
                rows.append([channel, stamp(i), stamp(i+1), -0.4, 0.5, 0.1 if i % 2 else 0.2])
        return rows

    sync = ["deck_a_time_ms,video_offset_ms,rendered_audio_offset_ms,relative_av_drift_ms,correlation".split(",")]
    for i in range(15):
        drift = 0 if i < 7 else 80
        # Simulate 10 ms of constant browser latency and a blank at the edit.
        values = ["", "", ""] if i == 7 else [1011 + drift, drift, 0.965]
        sync.append([18700 + i*250, 1001, *values])
    return [picture, levels(18.5), levels(19.501), sync]


class Checks(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.files = [Path(temp.name) / (name+".csv") for name in ("picture", "a", "b", "sync")]

    def write(self, exports):
        for path, rows in zip(self.files, exports):
            with path.open("w", encoding="utf-8-sig", newline="") as handle:
                csv.writer(handle).writerows(rows)

    def check(self, code=1):
        result = subprocess.run([sys.executable, "-IB", str(CHECK), *map(str, self.files)],
                                capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        self.assertEqual(result.stderr, "")
        data = json.loads(result.stdout)
        self.assertIs(data["device_verified"], False)
        self.assertIs(data["passed"], code == 0)
        return data

    def test_expected_and_resampled(self):
        for rate, channels in [(48000, 1), (44100, 2)]:
            with self.subTest(rate=rate):
                self.write(fixture(rate, channels))
                data = self.check(0)
                self.assertEqual(data["sync"]["missing_estimate_times_ms"], [20450])
                self.assertEqual(data["sync"]["before_ms"], [0]*6)
                self.assertEqual(data["sync"]["after_ms"], [80]*6)
                self.assertEqual(data["levels_a"]["channels"], channels)
                self.assertEqual(data["picture"]["pairs"], 240)

    def test_each_truncated_or_invalid_header(self):
        for k in range(4):
            for row in (0, -1):
                with self.subTest(table=k, row=row):
                    exports = fixture()
                    exports[k].pop(row)
                    self.write(exports)
                    self.check()

    def test_wrong_values(self):
        for table, row, column, value in [
                (0, 1, 0, 18500), (0, 240, 1, 23499), (0, 11, 2, 1000), (0, 14, 3, 1),
                (1, 1, 0, 2), (1, 50, 1, 19.501), (2, 160, 2, 24), (1, 3, 3, 0.7),
                (2, 4, 5, -1), (1, 5, 5, 1), (1, 30, 3, "NaN"), (2, 9, 4, "=1"),
                (3, 1, 0, 18701), (3, 10, 1, 1000), (3, 3, 2, 1016), (3, 15, 3, 0),
                (3, 6, 4, 1.01), (3, 9, 4, 0.799), (3, 6, 4, ""), (3, 8, 3, 0)]:
            with self.subTest(table=table, row=row, column=column, value=value):
                exports = fixture()
                exports[table][row][column] = value
                self.write(exports)
                self.check()

    def test_drift_evidence_and_tolerance(self):
        for drift, blanks, code in [(65, 3, 0), (95, 3, 0), (100, 3, 1), (0, 0, 1),
                                    (80, 4, 1), (81, 0, 1), (300, 0, 1)]:
            with self.subTest(drift=drift, blanks=blanks):
                exports = fixture()
                for i in range(10, 16):
                    exports[3][i][2:] = ["", "", ""] if i < 10+blanks else [1011+drift, drift, 0.8]
                self.write(exports)
                self.check(code)

    def test_decks_and_levels(self):
        exports = fixture()
        exports[1], exports[2] = exports[2], exports[1]
        self.write(exports)
        self.check()
        exports = fixture(44100, 2)
        for row in exports[2][161:]:
            row[3:] = [0, 0, 0]
        self.write(exports)
        self.check()

    def test_bad_files(self):
        self.write(fixture())
        self.files[2].unlink()
        self.assertEqual(self.check()["picture"]["pairs"], 240)
        for bad in [b"", b"\xff", b'"bad', b"x"*131073]:
            self.files[2].write_bytes(bad)
            self.check()


if __name__ == "__main__":
    unittest.main()
