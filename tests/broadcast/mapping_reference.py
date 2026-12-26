#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check pair IDs against known edits, independent of coverage and score."""
from array import array
from collections import Counter
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

clip = runpy.run_path(str(Path(__file__).with_name('precision_cli.py')))['clip']


def flat(frame, plane, values):
    values[:] = array(values.typecode, [128 if values.typecode == 'B' else 512]) * len(values)


class KnownEdits(unittest.TestCase):
    def test_source_ids(self):
        master = list(range(24))
        cases = [
            ('same', master, master, None),
            ('omit 7', master, master[:7] + master[8:], None),
            ('insert 14', master, master[:14] + [40] + master[14:], None),
            ('unrelated', master, list(range(30, 54)), None),
            ('repeated', master, [1]*24, None),
            ('flat', master, master, flat),
        ]
        with tempfile.TemporaryDirectory() as folder:
            for index, (name, a, b, edit) in enumerate(cases):
                with self.subTest(name=name):
                    left = clip(Path(folder)/f'a{index}.nut', 422, 10, a, edit=edit)
                    right = clip(Path(folder)/f'b{index}.nut', 422, 8, b, edit=edit)
                    # An ambiguous repeated picture cannot identify a unique
                    # original. Flat fields carry no distinguishing content.
                    counts = Counter(b)
                    truth = {(i, b.index(value)) for i, value in enumerate(a)
                             if edit is None and counts[value] == 1}
                    result = subprocess.run([os.environ.get('FRAMEALIGN_BIN', 'framealign'), left, right],
                                            capture_output=True, timeout=20)
                    self.assertIn(result.returncode, (0, 2), result.stderr)
                    report = json.loads(result.stdout)
                    pairs = [(x, y) for x, y, _ in report['pairs']]
                    self.assertEqual([report['left_count'], report['right_count']], [len(a), len(b)])
                    self.assertEqual(len(pairs), len(set(pairs)))
                    self.assertEqual(report['matched_count'], len(pairs))
                    false = set(pairs) - truth
                    missed = truth - set(pairs)
                    print(f'{name}: {len(pairs)} accepted, {len(false)} false, {len(missed)} missed, '
                          f'A {len(set(x for x, _ in pairs))}/{len(a)}, B {len(set(y for _, y in pairs))}/{len(b)}')
                    self.assertFalse(false)
                    self.assertFalse(missed)
                    self.assertEqual(result.returncode, 0 if truth else 2)


if __name__ == '__main__':
    unittest.main()
