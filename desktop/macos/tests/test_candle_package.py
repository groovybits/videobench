#!/usr/bin/env python3
"""No network, signing identities or model files needed for the Mac package checks."""
from hashlib import sha256
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[3]
MAC = ROOT / "desktop/macos"
BUILD = runpy.run_path(str(MAC / "build.py"))
PACKAGE = runpy.run_path(str(MAC / "scripts/package-app.py"))
DEVELOPER = runpy.run_path(str(ROOT / "tools/developer-id.py"))
CANDLE = "Contents/Helpers/videobench-candle"
IDENTITY = "net.ensomnia.videobench.desktop.videobench-candle"


class CandlePackagingTests(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.app = Path(scratch.name) / "VideoBench.app"
        for path in ("Contents/MacOS/VideoBench", "Contents/Frameworks/libgvbavformat.dylib",
                     "Contents/Helpers/transport-iat", CANDLE):
            target = self.app / path
            target.parent.mkdir(exist_ok=True, parents=True)
            target.write_text(path)
            target.chmod(0o755)
        self.helper = self.app / CANDLE
        self.pin = sha256(self.helper.read_bytes()).hexdigest()

    def refused(self, pin, reason):
        with patch("subprocess.check_output") as inspect, patch("subprocess.run") as run:
            for fn in (PACKAGE["verify_code_inventory"], DEVELOPER["verify"]):
                with self.subTest(fn=fn.__name__), self.assertRaisesRegex(SystemExit, reason):
                    fn(self.app, candle_sha256=pin)
            inspect.assert_not_called()
            run.assert_not_called()

    def test_both_verifiers_require_matching_opt_in_and_reject_extra_executables(self):
        self.refused(None, "executable")
        self.refused("0" * 64, "SHA-256")
        extra = self.app / "Contents/Helpers/other"
        extra.write_text("unexpected")
        extra.chmod(0o755)
        self.refused(self.pin, "executable")
        extra.unlink()
        self.helper.chmod(0o644)
        self.refused(self.pin, "executable")
        self.helper.unlink()
        self.refused(self.pin, "executable")
        PACKAGE["verify_code_inventory"](self.app, None)

    def test_no_model_files_in_an_opt_in_build(self):
        for name in ("tokenizer.json", "model.GGUF"):
            extra = self.app / "Contents" / name
            extra.write_text("fixture")
            self.refused(self.pin, "model files")
            extra.unlink()

    def test_helper_must_be_universal_and_identified(self):
        verify = PACKAGE["verify_code_inventory"]
        arches = "x86_64 arm64\n"
        with patch("subprocess.check_output", return_value="arm64\n"), self.assertRaisesRegex(SystemExit, "universal"):
            verify(self.app, self.pin)
        with patch("subprocess.run"), patch("subprocess.check_output", side_effect=[
                arches, arches, "Signature=adhoc\nIdentifier=other\n"]), self.assertRaisesRegex(SystemExit, "signature"):
            verify(self.app, self.pin)

    def test_only_the_reviewed_nested_identifier_before_outer_signature(self):
        for pin in (None, self.pin):
            allowed, calls = DEVELOPER["signing_plan"](self.app, "identity", pin)
            nested = dict(DEVELOPER["NESTED"])
            if pin:
                nested[CANDLE] = IDENTITY
            self.assertEqual(allowed, set(nested) | {"Contents/MacOS/VideoBench"})
            self.assertEqual([cmd[-3:] for cmd in calls[:-1]],
                             [("--identifier", identifier, self.app / path) for path, identifier in nested.items()])
            self.assertEqual(calls[-1][-1], self.app)
            for cmd in calls:
                self.assertIn("--timestamp", cmd)
                self.assertIn("runtime", cmd)
        with self.assertRaisesRegex(SystemExit, "SHA-256"):
            DEVELOPER["signing_plan"](self.app, "identity", "")

    def test_reject_single_slice_before_build(self):
        with patch("subprocess.run") as run, self.assertRaisesRegex(SystemExit, "universal"):
            BUILD["build_candle"](self.app.parent, self.app / "Contents", ["arm64"])
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
