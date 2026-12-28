# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check both staging gates and kit integrity offline, without signing."""
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

stage = runpy.run_path(str(Path(__file__).resolve().parents[1] / "stage.py"))


class TransportStage(unittest.TestCase):
    def test_modes(self):
        for mac in (False, True):
            for release in (False, True):
                settings = {"ACTION": "build", "CONFIGURATION": "Debug", "CODE_SIGNING_ALLOWED": "NO",
                            "PLATFORM_NAME": "macosx" if mac else "iphonesimulator"}
                if mac:
                    settings["EFFECTIVE_PLATFORM_NAME"] = "-maccatalyst"
                if release:
                    settings.update(VIDEOBENCH_TRANSPORT_TESTFLIGHT="YES", ACTION="install",
                                    CONFIGURATION="Release", CODE_SIGNING_ALLOWED="YES",
                                    PRODUCT_BUNDLE_IDENTIFIER="net.ensomnia.videobench.ios",
                                    MARKETING_VERSION="1.8.16", CURRENT_PROJECT_VERSION="64",
                                    PLATFORM_NAME="macosx" if mac else "iphoneos")
                with patch.dict(os.environ, settings, clear=True):
                    check = stage["check_transport_build"]
                    check(mac, release)
                    with self.assertRaises(SystemExit):
                        check(mac, not release)
                    for key in settings:
                        with self.subTest(key=key, mac=mac, release=release), patch.dict(os.environ, {key: ""}):
                            with self.assertRaises(SystemExit):
                                check(mac, release)

    def test_no_implicit_opt_in(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True):
            app = Path(directory) / "Example.app"
            package = stage["transport_package"]
            self.assertIsNone(package(app, False))
            for key in ("TESTFLIGHT", "WASM", "SHA256"):
                with patch.dict(os.environ, {"VIDEOBENCH_TRANSPORT_" + key: "yes"}):
                    with self.assertRaises(SystemExit):
                        package(app, False)
            engine = app / stage["ENGINE"]
            engine.mkdir(parents=True)
            (engine / "transport.wasm").write_bytes(b"stale")
            with self.assertRaises(SystemExit):
                package(app, False)

    def test_hashes(self):
        parts = {"a.txt": b"a", "b.zip": b"b"}
        sums = b"".join(stage["sha256"](v).hexdigest().encode() + b"  " + k.encode() + b"\n"
                        for k, v in parts.items())
        check = stage["check_hashes"]
        check(sums, parts)
        for bad in (sums * 2, sums.splitlines()[0], sums.replace(b"a.txt", b"b.zip"), b""):
            with self.assertRaises(SystemExit):
                check(bad, parts)
        with self.assertRaises(SystemExit):
            check(sums, dict(parts, extra=b"extra"))


if __name__ == "__main__":
    unittest.main()
