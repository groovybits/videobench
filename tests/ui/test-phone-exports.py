#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Synthetic Report CSV cases only. No network, source media or device needed."""
import csv
from fractions import Fraction
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

CHECK = Path(__file__).with_name("phone-exports.py")
HEADER = (
    "a_sample,b_sample,a_time_us,b_time_us,b_minus_a_us,hash_distance,"
    "preview_rgb_mse,preview_psnr_db,a_capture_warning,b_capture_warning,"
    "a_truncated,b_truncated,seek_preview,identical_files,a_partial,b_partial"
).split(",")


def make(cut):
    def stamp(n):
        return round(Fraction(n * 1001 * 1_000_000, 60000))

    expected = [["a_time_us", "b_time_us", "b_minus_a_us", "picture_id"]]
    report = [HEADER.copy()]
    for i in range(240):
        if cut and 120 <= i < 132:
            continue
        j = i - 12 if cut and i >= 132 else i
        a, b = stamp(i + 1109), stamp(j if cut else i + 1169)
        expected.append([a, b, b-a, i + 1109])
        mse, psnr = ("1.000000", "48.1308") if i else ("0.000000", "Inf")
        report.append([i+1, j+1, a, b, b-a, i % 10, mse, psnr, 0, 0, 1, int(not cut), 0, 0, 0, 0])
    return expected, report


class Checks(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.kit = Path(self.temp.name)
        self.sound = self.kit / "sound.csv"
        self.cut = self.kit / "cut.csv"
        self.mapping = self.kit / "expected-cut.csv"
        guide, sound = make(False)
        cut_guide, cut = make(True)
        for name, rows in [(self.kit / "expected-B.csv", guide), (self.mapping, cut_guide),
                           (self.sound, sound), (self.cut, cut)]:
            self.write(name, rows)

    def write(self, path, rows):
        with path.open("w", encoding="utf-8-sig", newline="") as handle:
            csv.writer(handle).writerows(rows)

    def check(self, code=1, swap=False):
        args = [self.sound, self.cut]
        result = subprocess.run([sys.executable, "-IB", str(CHECK), str(self.kit),
                                 *map(str, args[::-1] if swap else args)],
                                capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        self.assertEqual(result.stderr, "")
        data = json.loads(result.stdout)
        self.assertIs(data["device_verified"], False)
        self.assertEqual(data["sound"]["csv_exact"] and data["cut"]["csv_exact"], code == 0)
        return data

    def test_expected_cut_and_sound(self):
        result = self.check(0)
        for key, count in [("sound", 240), ("cut", 228)]:
            self.assertEqual(result[key]["distinct_expected_pairs_found"], count)
            self.assertEqual(result[key]["first_bad_pair_by_flag"], {})

    def test_order_and_multiplicity(self):
        for action in ("last", "duplicate", "reverse", "extra"):
            with self.subTest(action=action):
                _, rows = make(True)
                if action == "last":
                    rows.pop()
                if action == "duplicate":
                    rows[120] = rows[119]
                if action == "reverse":
                    rows[7], rows[8] = rows[8], rows[7]
                if action == "extra":
                    rows.append(rows[-1])
                self.write(self.cut, rows)
                info = self.check()["cut"]
                self.assertIsNotNone(info["first_mismatched_pair"])
                self.assertEqual(info["duplicate_rows_by_pair"], int(action in ("duplicate", "extra")))

    def test_wrong_sample_or_clock_after_cut(self):
        for field in range(5):
            with self.subTest(field=HEADER[field]):
                _, rows = make(True)
                rows[121][field] += -12 if field == 0 else 1
                self.write(self.cut, rows)
                data = self.check()["cut"]
                self.assertEqual(data["first_mismatched_pair"], 121)
                self.assertEqual(data["missing_expected_pairs"], 1)

    def test_capture_flags_even_when_map_is_exact(self):
        for field in range(8, 16):
            with self.subTest(field=HEADER[field]):
                _, rows = make(False)
                rows[239][field] ^= 1
                self.write(self.sound, rows)
                data = self.check()["sound"]
                self.assertEqual(data["distinct_expected_pairs_found"], 240)
                self.assertEqual(data["first_bad_pair_by_flag"], {HEADER[field]: 239})

    def test_source_map_cannot_redefine_the_target(self):
        for index in range(4):
            guide, _ = make(True)
            guide[121][index] += 1
            self.write(self.mapping, guide)
            self.assertIn("error", self.check()["cut"])
        self.mapping.unlink()
        self.check()

    def test_invalid_values_and_headers(self):
        for r, c, value in [(0, 1, "a_sample"), (1, 0, "=9"), (1, 5, 65), (2, 6, "NaN"),
                            (2, 7, "Inf"), (2, 8, "yes"), (1, 9, "")]:
            with self.subTest(row=r, column=c):
                _, rows = make(True)
                rows[r][c] = value
                self.write(self.cut, rows)
                self.assertIn("error", self.check()["cut"])

    def test_bad_files(self):
        self.check(swap=True)
        self.cut.unlink()
        self.assertTrue(self.check()["sound"]["csv_exact"])
        for bad in [b"", b"\xff", b'"bad', b"x" * 131073]:
            self.cut.write_bytes(bad)
            self.check()
        for row in ([], [1]*15, [1]*17):
            self.write(self.cut, [HEADER, row])
            self.check()


if __name__ == "__main__":
    unittest.main()
