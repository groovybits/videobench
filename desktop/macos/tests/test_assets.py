#!/usr/bin/env python3
"""Offline tests for the macOS resource packager, runnable on any host."""
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = Path("desktop/macos/scripts/stage-assets.py")
MANIFEST = "release-manifest.json"


class AssetTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name).resolve()
        self.dest = self.work / "Test App.app/Contents/Resources"

    def stage(self, *args, root=ROOT, succeeds=True, revision=""):
        result = subprocess.run(
            [sys.executable, root / SCRIPT, *args], cwd=self.work,
            capture_output=True, text=True, env={**os.environ, "VIDEOBENCH_REVISION": revision},
        )
        self.assertEqual(result.returncode == 0, succeeds, result.stdout + result.stderr)

    def checkout(self):
        # An archive-like checkout, without .git or any prebuilt resources.
        root = self.work / "source tree"
        for name in ("lab", "matcher", "quality-wasm", "decoder-wasm"):
            shutil.copytree(ROOT / name, root / name, symlinks=True)
        for name in (SCRIPT, "tools/verify.py", "suite.json"):
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, root / name)
        return root

    def test_desktop_build_tracks_suite(self):
        self.stage(self.dest)
        player = json.loads((self.dest / MANIFEST).read_bytes())["upstreamUIVersion"]
        suite = json.loads((ROOT / "suite.json").read_bytes())
        maintenance = suite["browser_matcher"].get("player_maintenance")
        if maintenance is not None:
            self.assertEqual(player, maintenance)
        # Mac build numbers are independent of suite and player versions.
        mac = ROOT / "desktop/macos"
        builder = runpy.run_path(str(mac / "build.py"))
        self.assertTrue(builder["native_version_allowed"](suite, player),
                        f"Unexpected desktop player {player} for suite {suite['version']}")
        build = builder["BUILD"]
        self.assertRegex(build, r"^[1-9][0-9]*(?:\.[0-9]+){0,2}$")
        self.assertEqual(builder["PREVIEW_ID"], builder["IDENTIFIER"] + ".preview.b" + build.replace(".", "-"))
        documented = re.search(r"VideoBench (\S+) · Mac build ([0-9.]+)", (mac / "README.md").read_text())
        self.assertIsNotNone(documented, "Missing player and Mac build pair in the Mac guide")
        self.assertEqual(documented.groups(), (player, build))

    def test_native_release_boundaries(self):
        native_version_allowed = runpy.run_path(str(ROOT / "desktop/macos/build.py"))["native_version_allowed"]
        suite = {"stage": "stable", "version": "1.1.1", "browser_matcher": {}}
        for player in ("1.1.1", "1.1.2", "1.2.0"):
            self.assertTrue(native_version_allowed(suite, player, "1.2.0"))
        for player in ("1.0.1", "1.1.0", "1.2.1", "1.3.0", "2.0.0"):
            self.assertFalse(native_version_allowed(suite, player, "1.2.0"))
        self.assertTrue(native_version_allowed(suite, "1.2.1", "1.2.1"))
        self.assertFalse(native_version_allowed(suite, "1.2.0", "1.1.1"))
        self.assertFalse(native_version_allowed(suite, "2.0.0", "2.0.0"))
        self.assertFalse(native_version_allowed(dict(suite, stage="beta"), "1.2.0", "1.2.0"))
        suite["browser_matcher"]["player_maintenance"] = "1.1.2"
        self.assertFalse(native_version_allowed(suite, "1.2.0", "1.2.0"))
        self.assertFalse(native_version_allowed(suite, "1.1.3", "1.1.3"))
        self.assertTrue(native_version_allowed(suite, "1.1.2", "1.1.2"))

    def test_batch_identity(self):
        revision = "0123abcd" + "f" * 32
        self.stage(self.dest, revision=revision)
        version = json.loads((self.dest / MANIFEST).read_bytes())["upstreamUIVersion"]
        html = (self.dest / "Web/lab/videobench/index.html").read_text()
        self.assertIn(f'data-player-build="{version}+0123abcd"', html)
        self.assertIn(f'>{version}+0123abcd</a>', html)
        self.stage("--check", self.dest, revision=revision)
        self.stage("--check", self.dest, revision="f"*40, succeeds=False)
        self.stage("--check", self.dest, revision="not-a-pin", succeeds=False)

    def test_reproducible_from_clean_archive(self):
        self.stage(self.dest)
        (self.dest / "VideoBench.icns").write_bytes(b"separate native artwork")
        root = self.checkout()
        self.stage("--check", self.dest, root=root)
        other = self.work / "another build"
        self.stage(other, root=root)
        manifest = (self.dest / MANIFEST).read_bytes()
        self.assertEqual(manifest, (other / MANIFEST).read_bytes())
        self.assertNotIn(str(ROOT).encode(), manifest)
        self.assertFalse((root / "tools/__pycache__").exists())
        info = json.loads(manifest)
        suite = json.loads((root / "suite.json").read_bytes())
        self.assertIn('data-player-build="' + info["upstreamUIVersion"] + '"',
                      (root / "lab/videobench/index.html").read_text())
        self.assertEqual(info["browserMatcher"], suite["browser_matcher"])
        expected = []
        inventory = runpy.run_path(str(root / "tools/verify.py"))
        optional = set()
        for group, prefix, count in (("FILE_WRITER", "file-ts", 16), ("NATIVE_WRITER", "native-ts", 42)):
            scripts = inventory[group]
            self.assertEqual(len(scripts), count)
            self.assertTrue(all(name.startswith(f"videobench/{prefix}/") for name in scripts))
            optional.update("lab/" + name for name in scripts)
        self.assertEqual(len(optional), 58)
        for path in sorted((root / "lab").rglob("*"), key=str):
            if path.is_file():
                name = path.relative_to(root).as_posix()
                if name in optional:
                    self.assertFalse((self.dest / "Web" / name).exists())
                    optional.remove(name)
                    continue
                data = path.read_bytes()
                self.assertEqual((self.dest / "Web" / name).read_bytes(), data)
                expected.append({"path": name, "size": len(data), "sha256": sha256(data).hexdigest()})
        self.assertFalse(optional)
        self.assertEqual(info["files"], expected)
        paths = {item["path"] for item in expected}
        self.assertIn("lab/videobench/result-store.js", paths)
        self.assertIn("lab/videobench/experiment.js", paths)

    def test_rebuild_picks_up_player_changes(self):
        root = self.checkout()
        self.stage(self.dest, root=root)
        source = root / "lab/videobench/bench.js"
        source.write_bytes(source.read_bytes() + b"\n// new build\n")
        self.stage("--check", self.dest, root=root, succeeds=False)
        new = self.work / "rebuilt"
        self.stage(new, root=root)
        self.assertEqual(source.read_bytes(), (new / "Web/lab/videobench/bench.js").read_bytes())
        self.assertNotEqual(json.loads((self.dest / MANIFEST).read_bytes())["upstreamRevision"],
                            json.loads((new / MANIFEST).read_bytes())["upstreamRevision"])

    def test_invalid_sources_fail_before_staging(self):
        root = self.checkout()
        wasm = root / "lab/videobench/engine/framealign.wasm"
        wasm.write_bytes(b"damaged engine")
        self.stage(self.dest, root=root, succeeds=False)
        self.assertFalse(self.dest.exists())
        wasm.unlink()
        wasm.symlink_to(ROOT / wasm.relative_to(root))
        self.stage(self.dest, root=root, succeeds=False)
        self.assertFalse(self.dest.exists())

    def test_check_detects_tampering_without_writing(self):
        self.stage(self.dest)
        self.stage(self.dest, succeeds=False)
        extra = self.dest / "Web/unlisted.js"
        extra.write_bytes(b"extra")
        self.stage("--check", self.dest, succeeds=False)
        extra.unlink()
        for name in (MANIFEST, "Web/lab/videobench/bench.js"):
            path = self.dest / name
            backup = self.work / path.name
            path.rename(backup)
            self.stage("--check", self.dest, succeeds=False)
            path.symlink_to(backup)
            self.stage("--check", self.dest, succeeds=False)
            self.assertTrue(path.is_symlink())
            path.unlink()
            path.write_bytes(b"bad bytes")
            self.stage("--check", self.dest, succeeds=False)
            self.assertEqual(path.read_bytes(), b"bad bytes")
            backup.replace(path)

    def test_destination_symlink(self):
        alias = self.work / "alias"
        alias.symlink_to(self.work, target_is_directory=True)
        self.stage(alias / "Resources", succeeds=False)
        self.assertFalse((self.work / "Resources").exists())
        self.stage(self.dest)
        web = self.dest / "Web"
        web.rename(self.work / "Web")
        web.symlink_to(self.work / "Web", target_is_directory=True)
        self.stage("--check", self.dest, succeeds=False)


if __name__ == "__main__":
    unittest.main()
