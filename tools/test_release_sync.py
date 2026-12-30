"""Offline fixtures, no account access, macOS signature service or live player needed."""
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import plistlib
import runpy
import subprocess
import tarfile
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo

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

    def test_player_only_matcher(self):
        tag = "suite-v0.6.0"
        native = {"source": "groovybits/framealign", "version": "0.6.0", "revision": "a" * 40}
        browser = {**native, "revision": "b" * 40, "player_maintenance": "0.6.6"}
        spec = {"version": "0.6.0", "stage": "stable", "tag": tag, "browser_matcher": native,
                "release": "https://github.com/groovybits/videobench/releases/tag/" + tag,
                "components": {"videobench": {"source": "groovybits/videobench", "revision": tag},
                               "core": {**native, "crate": "framealign"},
                               "filter": {"source": "groovybits/ffmpeg-phalign", "crate": "ffmpeg-phalign",
                                          "version": "0.6.0", "revision": "c" * 40},
                               "gallery": {"source": "groovybits/tapedeck", "revision": "d" * 40}}}
        updated = {**spec, "browser_matcher": browser}
        notice = ("FrameAlign 0.6.0 for WebAssembly\nhttps://github.com/groovybits/framealign/tree/"
                  + browser["revision"] + "\n" + m.digest(b"wasm") + "\n").encode()
        archive = io.BytesIO()
        with ZipFile(archive, "w") as z:
            z.writestr("videobench-engine/NOTICE.txt", notice)
        assets = {"NOTICE.txt": notice, "framealign.wasm": b"wasm", "source.zip": archive.getvalue()}
        for invalid in (None, "0.6.0", "0.6.5", "0.7.1", "0.6.7-beta.1"):
            pin = {**browser, "player_maintenance": invalid}
            with self.subTest(player=invalid), self.assertRaises(ValueError):
                m.check_browser({**spec, "browser_matcher": pin}, invalid if invalid != "0.6.5" else "0.6.6",
                                assets.__getitem__)
        for change in ({"revision": "b" * 39}, {"revision": "x" * 40}, {"version": "0.6.1"},
                       {"source": "other/framealign"}, {"extra": True}, {"revision": native["revision"]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                m.check_browser({**spec, "browser_matcher": {**browser, **change}}, "0.6.6", assets.__getitem__)
        with self.assertRaises(ValueError):
            m.check_browser(updated)
        with self.assertRaises(ValueError):
            m.check_browser({**spec, "browser_matcher": {**native, "revision": "b"*40}}, "0.6.6", assets.__getitem__)
        for name, value in (("framealign.wasm", b"other"), ("NOTICE.txt", notice.replace(b"b"*40, b"a"*40)),
                            ("NOTICE.txt", notice + b"extra\n")):
            with self.subTest(asset=name), self.assertRaises(ValueError):
                m.check_browser(updated, "0.6.6", {**assets, name: value}.__getitem__)

        # Simulate the two committed manifests. The desktop needs the UI pin,
        # but GitHub's suite asset checksum still covers the original bytes.
        revision, ui = "1" * 40, "2" * 40
        index = (spec["release"] + ' data-player-build="0.6.6" <a id="player-version" href="/">0.6.6</a>').encode()
        files = {"index.html": index, "tools.html": b"tools", "bench.js": b"bench",
                 **{"engine/" + name: data for name, data in assets.items()}}
        manifest = {revision: enc(spec), ui: (json.dumps(updated, indent=2) + "\n").encode()}

        def git(args, **kwargs):
            if args[-2] == "-t":
                return b"commit\n"
            if args[-2] == "show":
                return manifest[args[-1].split(":")[0]]
            if args[-2] == "blob":
                return files[args[-1]]
            self.assertIn("ls-tree", args)
            return b"".join(f"100644 blob {name}\tlab/videobench/{name}\0".encode() for name in files)

        with patch.object(m.subprocess, "check_output", git):
            actual, raw, stamped = m.release_input(self.root, revision, ui)
            self.assertEqual(actual, updated)
            self.assertEqual(raw, enc(spec))
            self.assertIn(b"0.6.6+22222222", stamped["lab/videobench/index.html"])
            with self.assertRaises(ValueError):
                m.release_input(self.root, ui, ui)
            manifest[ui] = manifest[ui].replace(b"c" * 40, b"e" * 40)
            with self.assertRaises(ValueError):
                m.release_input(self.root, revision, ui)

    def test_file_writer_inventory(self):
        base = Path(m.__file__).resolve().parents[1]
        scripts = {"lab/" + path: (base / "lab" / path).read_bytes() for path in m.FILE_WRITER}
        old = {"lab/asset": b"keep"}
        current = {**old, "lab/videobench/bench.js": b"import('./file-ts/panel.mjs')"}
        for assets, expected in [(old.copy(), old), ({**current, **scripts}, current)]:
            m.exclude_file_writer(assets)
            self.assertEqual(assets, expected)
        first = next(iter(scripts))
        for bad in ({}, {p: data for p, data in scripts.items() if p != first},
                    {**scripts, first: b"changed"}, {**scripts, first + ".extra": b"unexpected"}):
            assets = {**current, **bad}
            with self.assertRaises(ValueError):
                m.exclude_file_writer(assets)
            self.assertEqual(assets, {**current, **bad})

    def test_both_writers_checked_before_exclusion(self):
        base = Path(m.__file__).resolve().parents[1]
        scripts = {"lab/" + path: (base / "lab" / path).read_bytes()
                   for path in m.FILE_WRITER.keys() | m.NATIVE_WRITER.keys()}
        player = {"lab/videobench/bench.js": b"import('./file-ts/panel.mjs');import('./native-ts/panel.mjs')"}
        assets = {**player, **scripts}
        m.exclude_file_writer(assets)
        self.assertEqual(assets, player)
        name = "lab/videobench/native-ts/metadata-worker.mjs"
        for bad in ({k: v for k, v in scripts.items() if k != name}, {**scripts, name: b"changed"},
                    {**scripts, "lab/videobench/native-ts/decoder.wasm": b"extra"}):
            assets = {**player, **bad}
            with self.assertRaises(ValueError):
                m.exclude_file_writer(assets)
            self.assertEqual(assets, {**player, **bad})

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

    def test_downloads_require_verified_channel_and_tag(self):
        spec = {"version": "1.0.0", "tag": "suite-v1.0.0",
                "components": {"core": {"crate": "framealign"}, "filter": {"crate": "ffmpeg-phalign"}}}
        base = "https://github.com/groovybits/"
        repo = base + "videobench/"
        build = repo + "blob/suite-v1.0.0/"
        release = repo + "releases/download/suite-v1.0.0/"
        targets = ["/lab/videobench/", "/lab/videobench/#shelf", base + "homebrew-ensomnia",
                   "https://crates.io/crates/framealign", "https://crates.io/crates/ffmpeg-phalign",
                   build + "compose.registry.yaml", release + "VideoBench-1.0.0.zip"]
        targets.extend(base + name + "/releases/tag/suite-v1.0.0"
                       for name in ("videobench", "tapedeck", "ffmpeg-phalign", "framealign"))
        targets.extend(repo + "blob/main/INSTALL.md" + path for path in (
            "", "#add-command-line-analysis", "#run-the-player-in-a-container",
            "#optional-offline-tapedeck-storage"))
        targets.append(build + "desktop/macos/README.md")
        image = "/lab/downloads/VideoBench-macOS-1.1.0-1234abcd.dmg"
        targets.extend([image, image + ".sha256"])
        ids = ["install", "apple-store", "developer-tools"]
        home = ["/lab/downloads/", "/lab/videobench/", image] + ["/lab/downloads/#" + i for i in ids]

        def get(url):
            catalog = url == m.WEB + "lab/downloads/"
            self.assertIn(url, (m.WEB + "lab/", m.WEB + "lab/downloads/"))
            links = "".join(f'<a href="{t}">Get</a>' for t in (targets if catalog else home))
            anchors = "".join(f'<section id="{i}"></section>' for i in ids) if catalog else ""
            return f'<main>{links}{anchors}</main>'.encode()

        self.assertIn("16 current", m.check_downloads(spec, get))
        with self.assertRaises(ValueError):
            m.check_downloads(spec, get, True)
        for old, new in (("suite-v1.0.0", "suite-v0.9.0"), ('href="/lab/downloads/"', 'href="#"'),
                         ('id="apple-store"', 'id="install"'), (".dmg.sha256", ".dmg.sum"),
                         ("1234abcd", "bad"), ("blob/main/INSTALL", "blob/stale/INSTALL")):
            with self.subTest(old=old), self.assertRaises(ValueError):
                m.check_downloads(spec, lambda u: get(u).replace(old.encode(), new.encode()))
        home[2] = image.replace("1234abcd", "87654321")
        with self.assertRaisesRegex(ValueError, "inconsistent"):
            m.check_downloads(spec, get)
        home[2] = image
        targets.append(release + "VideoBench-macOS.zip")
        m.check_downloads(spec, get, True)
        with self.assertRaises(ValueError):
            m.check_downloads(spec, get)

        # The suite archive moves forward independently of the other projects.
        targets.pop()
        spec.update(version="1.4.0", tag="suite-v1.4.0")
        spec["components"]["gallery"] = {}
        for entry in spec["components"].values():
            entry["version"] = "1.1.0"
        targets[:] = [link.replace("1.0.0", "1.4.0" if link.startswith(repo) else "1.1.0")
                      for link in targets]
        self.assertIn("16 current", m.check_downloads(spec, get))
        for name in ("tapedeck", "ffmpeg-phalign", "framealign"):
            old = (name + "/releases/tag/suite-v1.1.0").encode()
            with self.subTest(repo=name), self.assertRaisesRegex(ValueError, name):
                m.check_downloads(spec, lambda u: get(u).replace(old, old.replace(b"1.1.0", b"1.4.0")))

    def test_source_download_digests(self):
        spec = {"release": "release", "tag": "suite-v1.2.3", "stage": "stable", "version": "1.2.3"}
        raw = enc(spec)
        files = {"suite.json": raw, "VideoBench-1.2.3.zip": b"code", "compose.registry.yaml": b"image",
                 "SHA256SUMS": b"sums"}
        digests = {name: m.digest(data) for name, data in files.items()}
        release = {"html_url": "release", "draft": False, "prerelease": False, "tag_name": spec["tag"],
                   "assets": [{"name": k, "digest": "sha256:" + v} for k, v in digests.items()]}
        self.assertEqual(m.check_release(spec, raw, lambda _: enc(release), source_digests=digests), spec["tag"])
        for name in digests:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "public digest differs"):
                m.check_release(spec, raw, lambda _: enc(release), source_digests={**digests, name: m.digest(b"old")})
        del digests["SHA256SUMS"]
        with self.assertRaisesRegex(ValueError, "source download set"):
            m.check_release(spec, raw, lambda _: enc(release), source_digests=digests)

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
        with self.assertRaises(ValueError):
            m.check_release(spec, raw, lambda _: enc(release))
        sidecar = "VideoBench-macOS.zip.sha256"
        (self.root / sidecar).write_bytes(items["SHA256SUMS"])
        release["assets"].append({"name": sidecar, "digest": "sha256:" + m.digest(items["SHA256SUMS"])})
        self.assertEqual(m.check_release(spec, raw, lambda _: enc(release), self.root), spec["tag"])
        (self.root / "VideoBench-macOS.zip").write_bytes(b"different")
        with self.assertRaises(ValueError):
            m.check_release(spec, raw, lambda _: enc(release), self.root)
        with self.assertRaises(ValueError):
            m.check_release(spec, b"new", lambda _: enc(release))
        release["draft"] = True
        with self.assertRaises(ValueError):
            m.check_release(spec, raw, lambda _: enc(release))

    def test_distribution_tools_without_keychain(self):
        script = str(Path(__file__).with_name("developer-id.py"))
        with patch("sys.platform", "darwin"), patch("sys.argv", [script, "--check-tools"]), \
                patch.dict(os.environ), patch("os.umask"), patch("os.access", return_value=True), \
                patch("subprocess.check_output") as read, patch("subprocess.run") as run:
            with redirect_stdout(io.StringIO()) as out:
                runpy.run_path(script, run_name="__main__")
            self.assertIn("No identity, notary profile or package checked", out.getvalue())
            self.assertEqual([c.args[0] for c in read.call_args_list],
                             [("/usr/bin/xcrun", "--find", name) for name in ("notarytool", "stapler")])
            read.side_effect = subprocess.CalledProcessError(1, "xcrun")
            with self.assertRaisesRegex(SystemExit, "notarytool, stapler"):
                runpy.run_path(script, run_name="__main__")
            run.assert_not_called()

    def test_distribution_stamp(self):
        script = str(Path(__file__).with_name("developer-id.py"))
        stage = runpy.run_path(script)["stage"]
        index = b'data-player-build="1.0.0" <a id="player-version" href="/">1.0.0</a>'
        package = self.root / "VideoBench-macOS.zip"
        commit = "a" * 40
        for pin in (None, "b" * 40, commit):
            html = m.stamp_player(index, pin)
            path = "lab/videobench/index.html"
            records = [{"path": path, "size": len(html), "sha256": m.digest(html)}]
            revision = m.digest(json.dumps(records, sort_keys=True, separators=(",", ":")).encode())
            files = {"Info.plist": plistlib.dumps(dict(CFBundleIdentifier="net.ensomnia.videobench.desktop",
                        CFBundleExecutable="VideoBench", CFBundleShortVersionString="1.0.0",
                        CFBundleVersion="1", LSMinimumSystemVersion="14.0")),
                     "Resources/release-manifest.json": enc(dict(upstreamUIVersion="1.0.0",
                        upstreamRevision="sha256:" + revision, files=records)),
                     "Resources/Web/" + path: html}
            with ZipFile(package, "w") as z:
                for name, data in files.items():
                    info = ZipInfo("VideoBench.app/Contents/" + name)
                    info.external_attr = 0o100644 << 16
                    z.writestr(info, data)
            args = SimpleNamespace(commit=commit, zip=package, sha256=m.digest(package.read_bytes()))
            with TemporaryDirectory() as tmp, redirect_stdout(io.StringIO()):
                if pin == commit:
                    self.assertEqual(stage(args, Path(tmp))[0].name, "VideoBench.app")
                else:
                    with self.assertRaisesRegex(SystemExit, "VIDEOBENCH_REVISION"):
                        stage(args, Path(tmp))

    def test_distribution_binary(self):
        check = runpy.run_path(str(Path(__file__).with_name("developer-id.py")))["check_binary"]
        executable = self.root / "VideoBench"
        links = "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0)\n"
        with patch("subprocess.check_output", side_effect=["x86_64 arm64\n", links]) as inspect:
            check(executable)
            self.assertEqual(inspect.call_args_list[0].args[0], ("/usr/bin/lipo", "-archs", executable))
            self.assertEqual(inspect.call_args_list[1].args[0], ("/usr/bin/otool", "-arch", "all", "-L", executable))
        with patch("subprocess.check_output", return_value="arm64\n"), self.assertRaisesRegex(SystemExit, "x86_64"):
            check(executable)
        with patch("subprocess.check_output", side_effect=["arm64 x86_64", links + "\t/opt/homebrew/lib/foo.dylib\n"]), \
                self.assertRaisesRegex(SystemExit, "non-system"):
            check(executable)

    def test_distribution_local_app_is_diagnostic_only(self):
        script = str(Path(__file__).with_name("developer-id.py"))
        app = self.root / "VideoBench.app"
        app.mkdir()
        (app / "file").write_bytes(b"original")
        copy_local = runpy.run_path(script)["copy_local"]
        with TemporaryDirectory() as tmp:
            copy = copy_local(app, Path(tmp))
            (copy / "file").write_bytes(b"temporary")
            self.assertEqual((app / "file").read_bytes(), b"original")
        (app / "link").symlink_to(app / "file")
        with TemporaryDirectory() as tmp, self.assertRaisesRegex(SystemExit, "Unexpected local"):
            copy_local(app, Path(tmp))
        for mode in ("--sign-and-submit", "--detect"):
            argv = [script, mode, "--app", str(app), "--commit", "a" * 40]
            with patch("sys.platform", "darwin"), patch("sys.argv", argv), patch.dict(os.environ), \
                    patch("os.umask"), patch("subprocess.check_output") as inspect, patch("subprocess.run") as run:
                with self.assertRaises(SystemExit):
                    runpy.run_path(script, run_name="__main__")
                inspect.assert_not_called()
                run.assert_not_called()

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
