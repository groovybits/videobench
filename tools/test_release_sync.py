"""Offline fixtures, no account access, macOS signature service or live player needed."""
import io
import json
import os
from pathlib import Path
import plistlib
import tarfile
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import release_sync as m


def enc(data):
    return json.dumps(data).encode()


def package(revision, dirty=False):
    stream = io.BytesIO()
    records = {"Cargo.toml": b'[package]\nname="framealign"\nversion="1.2.3-beta.1"\n',
               ".cargo_vcs_info.json": enc({"git": {"sha1": revision, "dirty": dirty}})}
    with tarfile.open(fileobj=stream, mode="w:gz") as archive:
        for path, value in records.items():
            member = tarfile.TarInfo("framealign-1.2.3-beta.1/" + path)
            member.size = len(value)
            archive.addfile(member, io.BytesIO(value))
    return stream.getvalue()


class Checks(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)

    def test_sparse_registry(self):
        comp = {"crate": "framealign", "version": "1.2.3-beta.1", "revision": "a" * 40}
        for revision, dirty, yanked, corrupted, expected in [
                ("a", False, False, False, True), ("a", False, True, False, False),
                ("b", False, False, False, False), ("a", True, False, False, False),
                ("a", False, False, True, False)]:
            data = package(revision * 40, dirty)
            index = enc({"name": "framealign", "vers": comp["version"], "cksum": m.digest(data), "yanked": yanked})
            rows = {m.INDEX + "fr/am/framealign": index,
                    "https://static.crates.io/crates/framealign/framealign-1.2.3-beta.1.crate":
                        data + (b"x" if corrupted else b"")}

            def read(url, *args):
                return rows[url]

            if expected:
                self.assertIn(m.digest(data), m.check_crate(comp, read))
            else:
                with self.assertRaises(ValueError):
                    m.check_crate(comp, read)
        with self.assertRaises(ValueError):
            m.check_crate({**comp, "version": "1.2.3-beta.2"}, read)

    def test_tags_and_peeling(self):
        tag = "suite-v1.2.3-beta.1"
        commit = {"type": "commit", "sha": "a" * 40}
        obj = {"type": "tag", "sha": "b" * 40}
        for first in (commit, obj):
            refs = {m.API + "videobench/git/ref/tags/" + tag: enc({"ref": "refs/tags/" + tag, "object": first}),
                    m.API + "videobench/git/tags/" + obj["sha"]: enc({"tag": tag, "object": commit, "sha": obj["sha"]})}
            self.assertEqual(m.check_tag("videobench", tag, commit["sha"], refs.__getitem__), commit["sha"])
            with self.assertRaises(ValueError):
                m.check_tag("videobench", tag, "c" * 40, refs.__getitem__)

    def test_release_checksum(self):
        spec = {"release": "release", "tag": "suite-v1.0.0", "stage": "stable", "version": "1.0.0"}
        raw = enc(spec)
        items = {"suite.json": raw, "VideoBench-1.0.0.zip": b"code", "compose.registry.yaml": b"test",
                 "VideoBench-macOS.zip": b"app", "SHA256SUMS": (m.digest(b"app") + "  VideoBench-macOS.zip\n").encode()}
        for k, data in items.items():
            (self.root / k).write_bytes(data)
        release = {"html_url": "release", "draft": False, "prerelease": False, "tag_name": spec["tag"],
                   "assets": [{"name": k, "digest": "sha256:" + m.digest(data)} for k, data in items.items()]}
        self.assertEqual(m.check_release(spec, raw, lambda _: enc(release), self.root), spec["tag"])
        (self.root / "VideoBench-macOS.zip").write_bytes(b"different")
        with self.assertRaises(ValueError):
            m.check_release(spec, raw, lambda _: enc(release), self.root)
        with self.assertRaises(ValueError):
            m.check_release(spec, b"new", lambda _: enc(release))
        release["draft"] = True
        with self.assertRaises(ValueError):
            m.check_release(spec, raw, lambda _: enc(release))

    def test_signed_app(self):
        rows = ["Authority=Developer ID Application: Example", "TeamIdentifier=QWER123456", "source=Notarized Developer ID"]
        self.assertIn("matched", m.check_signature(self.root, "QWER123456", lambda *_: "\n".join(rows)))
        for i in range(3):
            with self.assertRaises(ValueError):
                m.check_signature(self.root, "QWER123456", lambda *_: "\n".join(rows[:i] + rows[i + 1:]))

    def test_live_bytes_and_directory(self):
        files = {"lab/videobench/index.html": b"ui", "lab/videobench/bench.js": b"code"}
        site = {**files, "lab/videobench/": b"ui"}

        def read(url, limit):
            return site[url.removeprefix(m.WEB)][:limit + 1]

        self.assertIn("2 files", m.check_host(files, read))
        for k in site:
            site[k] += b"x"
            with self.assertRaises(ValueError):
                m.check_host(files, read)
            site[k] = site[k][:-1]

    def test_staged_mark_and_manifest(self):
        files = {"lab/assets/mark.svg": b"mark", "lab/videobench/bench.js": b"code"}
        manifest = self.root / "manifest.json"
        manifest.write_bytes(enc({"videobench/bench.js": m.digest(b"code")}))
        (self.root / "assets").mkdir()
        mark = self.root / "assets/mark.svg"
        mark.write_bytes(b"mark")
        self.assertIn("2 files", m.check_manifest(files, manifest, self.root))
        mark.write_bytes(b"bad")
        with self.assertRaises(ValueError):
            m.check_manifest(files, manifest, self.root)

    def test_installed_bundle(self):
        files = {"lab/videobench/bench.js": b"bench"}
        spec = {"version": "0.2.0-beta.8.1", "browser_matcher": {"version": "0.3.0-beta.8"}}
        resources = self.root / "Contents/Resources"
        script = resources / "Web/lab/videobench/bench.js"
        script.parent.mkdir(parents=True)
        script.write_bytes(b"bench")
        binary = self.root / "Contents/MacOS/VideoBench"
        binary.parent.mkdir()
        binary.touch(mode=0o755)
        info = {"CFBundleIdentifier": "net.ensomnia.videobench.desktop", "CFBundleShortVersionString": "0.2.0",
                "CFBundleVersion": "8.1", "CFBundleExecutable": "VideoBench"}
        (self.root / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
        records = [{"path": "lab/videobench/bench.js", "size": 5, "sha256": m.digest(b"bench")}]
        manifest = {"product": "VideoBench Desktop", "upstreamUIVersion": spec["version"], "files": records,
                    "browserMatcher": spec["browser_matcher"], "upstreamRevision": "sha256:" +
                    m.digest(json.dumps(records, sort_keys=True, separators=(",", ":")).encode())}
        (resources / "release-manifest.json").write_bytes(enc(manifest))
        self.assertIn("build 8.1", m.check_app(spec, files, self.root, "8.1", "a"*40))
        with self.assertRaises(ValueError):
            m.check_app(spec, files, self.root, "8.0", "a"*40)
        script.write_bytes(b"replaced")
        with self.assertRaises(ValueError):
            m.check_app(spec, files, self.root, "8.1", "a"*40)

    def test_enforced_aliases(self):
        name = "framealign"
        local = self.root / name
        prefix = self.root / "brew"
        actual = prefix / "Cellar" / name / "1.2.3/bin" / name
        actual.parent.mkdir(parents=True)
        actual.touch(mode=0o755)
        local.symlink_to(actual)
        (prefix / "bin").mkdir()
        (prefix / "bin" / name).symlink_to(actual)
        with patch.dict(os.environ, {"PATH": str(self.root)}):
            self.assertIn("Homebrew", m.check_alias(name, local, prefix, "1.2.3"))
            with self.assertRaisesRegex(ValueError, "wrong Homebrew keg"):
                m.check_alias(name, local, prefix, "1.2.4")
            local.unlink()
            local.touch(mode=0o755)
            with self.assertRaises(ValueError):
                m.check_alias(name, local, prefix)

    def test_cli_versions_and_filters(self):
        exe = self.root / "cli"
        exe.touch(mode=0o755)
        ver = "1.2.3-beta.1"
        rows = [" .. " + f + " V->V" for f in sorted(m.FILTERS)]

        def run(path, *flags):
            if flags == ("--version",):
                return "framealign " + ver
            if flags == ("-version",):
                return "ffmpeg version 9.0.1-framealign-" + ver
            return "\n".join(rows)

        for name in m.NAMES:
            self.assertIn(ver, m.check_binary(name, exe, ver, "9.0.1", run))
            with self.assertRaises(ValueError):
                m.check_binary(name, exe, "1.2.4", "9.0.1", run)
        rows.pop()
        with self.assertRaises(ValueError):
            m.check_binary("ffmpeg-phalign", exe, ver, "9.0.1", run)


if __name__ == "__main__":
    unittest.main()
