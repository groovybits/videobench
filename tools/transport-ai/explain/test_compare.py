import subprocess
import unittest
from unittest.mock import patch

from compare import BRIEF, CASES, LETTERS, evaluate, item, score, select


class Selectors(unittest.TestCase):
    def test_answer_key_and_wrong_choices(self):
        self.assertEqual(len(CASES), 5)
        for case in CASES:
            self.assertEqual(sorted(case.order), list("0123"))
            for choice, variant in zip(LETTERS, case.order):
                row = score(case, choice)
                self.assertEqual(row["accepted"], variant == "0")
                self.assertEqual(row["explanation"] is None, variant in "12")
                self.assertEqual(row["facts"], variant != "1")
                self.assertEqual(row["cautious"], variant != "2")
                self.assertEqual(row["words"] > BRIEF, variant == "3")
            self.assertEqual(item(case)["choices"].count(case.reference), 1)

    @patch("compare.subprocess.run")
    def test_runtime_contract(self, run):
        data = item(CASES[0])
        run.return_value = subprocess.CompletedProcess([], 0, b"A\n")
        self.assertEqual(select(["tool"], data, "/private/fixture.gguf"), "A")
        args = run.call_args.args[0]
        self.assertIn("--offline", args)
        self.assertNotIn("/private/", args[args.index("-p") + 1])
        self.assertEqual(run.call_args.kwargs["input"], b"")
        for output in (b"", b"AB", b"A. advice", b"x", b"\xff"):
            run.return_value = subprocess.CompletedProcess([], 0, output)
            self.assertEqual(select(["tool"], data), "invalid output")
        run.side_effect = subprocess.TimeoutExpired([], 45)
        self.assertEqual(select(["tool"], data), "timeout")

    def test_no_model_no_score(self):
        result = evaluate("missing", lambda case, data: "model unavailable")
        self.assertEqual(result["completed"], 0)
        self.assertEqual(result["cases"], 5)
        self.assertIsNone(result["median_ms"])
        self.assertNotIn("choice", result["rows"][0])


if __name__ == "__main__":
    unittest.main()
