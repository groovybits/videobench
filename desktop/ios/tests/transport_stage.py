# SPDX-License-Identifier: LGPL-2.1-or-later
"""Check both staging gates and kit integrity offline, without signing."""
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
import plistlib
import runpy
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

IOS = Path(__file__).resolve().parents[1]
stage = runpy.run_path(str(IOS / "stage.py"))
codecs = runpy.run_path(str(IOS / "codec_assets.py"))


def release_settings(mac=False):
    return {
        "VIDEOBENCH_APPLE_CODECS_TESTFLIGHT": "YES", "VIDEOBENCH_TRANSPORT_TESTFLIGHT": "YES",
        "CONFIGURATION": "Release", "ACTION": "install", "CODE_SIGNING_ALLOWED": "YES",
        "MARKETING_VERSION": "1.9.4", "CURRENT_PROJECT_VERSION": "72",
        "PRODUCT_BUNDLE_IDENTIFIER": "net.ensomnia.videobench.ios",
        "PLATFORM_NAME": "macosx" if mac else "iphoneos",
        "EFFECTIVE_PLATFORM_NAME": "-maccatalyst" if mac else "-iphoneos",
        "TARGET_NAME": "StoreMac" if mac else "PerceptionStudio",
        "DEPLOYMENT_LOCATION": "YES", "DEPLOYMENT_POSTPROCESSING": "YES",
        "ENABLE_USER_SCRIPT_SANDBOXING": "YES",
    }


def zip_bytes(entries, revision=b""):
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.comment = revision
        for name, content in entries.items():
            archive.writestr(name, content)
    return stream.getvalue()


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
        with tempfile.TemporaryDirectory(dir=IOS) as directory, patch.dict(os.environ, {}, clear=True):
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

    def test_private_release_build_context(self):
        for mac in (False, True):
            app = (Path("Perception Studio.app/Contents/Resources") if mac
                   else Path("PerceptionStudio.app"))
            settings = release_settings(mac)
            with patch.dict(os.environ, settings, clear=True):
                check = stage["check_codec_release"]
                check(app, mac, False)
                for key in settings:
                    with self.subTest(mac=mac, key=key), patch.dict(os.environ, {key: "wrong"}):
                        with self.assertRaisesRegex(SystemExit, key):
                            check(app, mac, False)
                with self.assertRaisesRegex(SystemExit, "product"):
                    check(app.with_name("Another.app"), mac, False)
                with self.assertRaises(SystemExit):
                    stage["codec_folder"]({"transport.wasm": b"fixture"}, mac, True)
                with patch.dict(os.environ, {"VIDEOBENCH_APPLE_CODECS": str(IOS)}):
                    self.assertEqual(stage["codec_folder"]({"transport.wasm": b"fixture"}, mac, True), IOS)
                    with self.assertRaisesRegex(SystemExit, "Debug"):
                        stage["codec_folder"]({"transport.wasm": b"fixture"}, mac)

    def test_review_checks_built_identity(self):
        check = stage["check_codec_release"]
        for mac in (False, True):
            with tempfile.TemporaryDirectory(dir=IOS) as directory:
                bundle = Path(directory) / ("Perception Studio.app" if mac else "PerceptionStudio.app")
                app = bundle / "Contents/Resources" if mac else bundle
                app.mkdir(parents=True)
                info = (app.parent if mac else app) / "Info.plist"
                fields = {"CFBundleIdentifier": "net.ensomnia.videobench.ios",
                          "CFBundleShortVersionString": "1.9.4", "CFBundleVersion": "72",
                          "CFBundlePackageType": "APPL",
                          "CFBundleExecutable": bundle.stem,
                          "CFBundleSupportedPlatforms": ["MacOSX" if mac else "iPhoneOS"]}
                settings = {k: v for k, v in release_settings(mac).items() if k.endswith("_TESTFLIGHT")}
                with patch.dict(os.environ, settings, clear=True):
                    info.write_bytes(plistlib.dumps(fields))
                    check(app, mac, True)
                    for key in fields:
                        info.write_bytes(plistlib.dumps(dict(fields, **{key: "wrong"})))
                        with self.subTest(mac=mac, key=key), self.assertRaisesRegex(SystemExit, "identity"):
                            check(app, mac, True)

    def test_private_release_requires_both_reviewed_pins_and_complete_kit(self):
        parts = {"transport.wasm": b"fixture", "transport-source.zip": b"fixture writer source",
                 "transport-player.zip": b"fixture original source",
                 "TRANSPORT-NOTICE.txt": b"FFmpeg LGPL",
                 "TRANSPORT-REBUILD.txt": b"transport.wasm desktop/ios"}
        sums = "".join(f"{sha256(data).hexdigest()}  {name}\n"
                       for name, data in sorted(parts.items())).encode()
        settings = dict(release_settings(), VIDEOBENCH_REVISION="a" * 40,
                        VIDEOBENCH_TRANSPORT_SHA256=sha256(sums).hexdigest(),
                        VIDEOBENCH_APPLE_SOURCE_SHA256=sha256(parts["transport-player.zip"]).hexdigest())
        with tempfile.TemporaryDirectory(dir=IOS) as directory:
            root = Path(directory).resolve()
            for name, data in {**parts, stage["SUMS"]: sums}.items():
                (root / name).write_bytes(data)
            settings["VIDEOBENCH_TRANSPORT_PACKAGE"] = str(root)
            package = stage["transport_package"]
            with patch.dict(os.environ, settings, clear=True), patch.dict(package.__globals__, {
                "WRITER_SIZE": len(parts["transport.wasm"]),
                "WRITER_SHA256": sha256(parts["transport.wasm"]).hexdigest(),
            }):
                app = root / "PerceptionStudio.app"
                self.assertEqual(package(app, False, codec_release=True), {**parts, stage["SUMS"]: sums})
                for key in ("VIDEOBENCH_TRANSPORT_SHA256", "VIDEOBENCH_APPLE_SOURCE_SHA256"):
                    with patch.dict(os.environ, {key: ""}), self.assertRaisesRegex(SystemExit, key):
                        package(app, False, codec_release=True)
                (root / "transport-player.zip").write_bytes(b"altered archive")
                with self.assertRaisesRegex(SystemExit, "checksum list"):
                    package(app, False, codec_release=True)
                (root / "transport-player.zip").unlink()
                with self.assertRaisesRegex(SystemExit, "missing files"):
                    package(app, False, codec_release=True)
        with self.assertRaisesRegex(SystemExit, "codec coverage"):
            codecs["check_release_materials"](parts)
        coverage = " ".join(codecs["MODULES"]).encode()
        codecs["check_release_materials"]({**parts, "TRANSPORT-NOTICE.txt": coverage,
                                          "TRANSPORT-REBUILD.txt": coverage})

    def test_original_codec_source_must_match_before_rewrite(self):
        verify = stage["verify_sources"]
        revision = "a" * 40
        with tempfile.TemporaryDirectory(dir=IOS) as directory:
            root = Path(directory)
            ios = root / "desktop/ios"
            entries = {
                "desktop/ios/stage.py": b"stage", "desktop/ios/PlayerOutputs.xcfilelist": b"outputs",
                "desktop/ios/TransportInputs.xcfilelist": b"$(SRCROOT)/codec_assets.py\n",
                "desktop/ios/codec_assets.py": b"assembler", "desktop/macos/scripts/stage-assets.py": b"shared",
                "tools/verify.py": b"verify", "suite.json": b"{}", "decoder-wasm/build.py": b"build",
                "decoder-wasm/no-host.c": b"source", "tools/transport-remux/source_kit.py": b"SOURCES = ()",
                "lab/videobench/index.html": b"original index", "lab/videobench/software-runtime.js": b"original JS",
            }
            for name, data in entries.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
            archive = "decoder-wasm/ffmpeg-9.0.1.tar.xz"
            ffmpeg = b"fixture ffmpeg"
            sums = f"{stage['sha256'](ffmpeg).hexdigest()}  {archive}\n".encode()
            decoder = zip_bytes({archive: ffmpeg})
            index = "Web/lab/videobench/index.html"
            files = {index: b"stamped index", stage["ENGINE"] + "decoder-source.zip": decoder}
            entries["lab/videobench/engine/decoder-source.zip"] = decoder
            package = {"transport-player.zip": zip_bytes(
                {"videobench/" + k: v for k, v in entries.items()}, revision.encode()),
                "transport-source.zip": zip_bytes({archive: ffmpeg, "SHA256SUMS": sums})}
            with patch.dict(os.environ, {"VIDEOBENCH_REVISION": revision}), patch.dict(
                    verify.__globals__, {"ROOT": root, "IOS": ios}):
                names = ("index.html", "software-runtime.js")
                self.assertEqual(verify(package, files, index, names),
                                 {"index.html": b"original index", "software-runtime.js": b"original JS"})
                (root / "lab/videobench/software-runtime.js").write_bytes(b"tampered JS")
                with self.assertRaisesRegex(SystemExit, "Original Apple codec source differs"):
                    verify(package, files, index, names)

    def test_codec_assembly_requires_every_pinned_module(self):
        add = codecs["add_codecs"]
        prefix = codecs["PLAYER"]
        modules = {name: name.encode() for name in codecs["MODULES"]}
        pins = {kind: sha256(modules[f"soft-{kind}.wasm"]).hexdigest()
                for kind in codecs["SOFTWARE_SHA256"]}
        writer = b"fixture transport"
        writer_pin = sha256(writer).hexdigest()
        baseline = b'<meta http-equiv="Content-Security-Policy" content="default-src self">'
        page = b"\n".join((baseline, codecs["meta"]("queue", "static"),
                           codecs["meta"]("local-hls", "apple-trial"),
                           codecs["meta"]("transport", writer_pin[:8])))
        files = {prefix + "index.html": page, stage["ENGINE"] + "transport.wasm": writer}
        runtime = b"\n".join(f"{kind}:'{pin}'".encode() for kind, pin in pins.items()) + b"\n"
        originals = dict.fromkeys(codecs["SCRIPTS"], b"original JS")
        originals.update({"index.html": baseline, "software-runtime.js": runtime + codecs["FETCH"]})
        with tempfile.TemporaryDirectory(dir=IOS) as directory, patch.dict(add.__globals__, {
            "TRANSPORT_SHA256": writer_pin, "MPEG2_SHA256": sha256(modules["mpeg2.wasm"]).hexdigest(),
            "SOFTWARE_SHA256": pins,
        }):
            root = Path(directory).resolve()
            for name, data in modules.items():
                (root / name).write_bytes(data)
            for name, data in modules.items():
                path = root / name
                path.unlink()
                with self.assertRaisesRegex(SystemExit, "Cannot read local file"):
                    add(files, root, root / "mpeg2.wasm", originals=originals)
                path.write_bytes(b"wrong module")
                with self.assertRaisesRegex(SystemExit, "Module hash mismatch"):
                    add(files, root, root / "mpeg2.wasm", originals=originals)
                path.write_bytes(data)
                self.assertEqual(files, {prefix + "index.html": page, stage["ENGINE"] + "transport.wasm": writer})
            add(files, root, root / "mpeg2.wasm", originals=originals)
            self.assertTrue(all(prefix + name in files for name in (*codecs["SCRIPTS"], *codecs["BINARIES"])))
            self.assertIn(codecs["READ_IMPORT"], files[prefix + "software-runtime.js"])


if __name__ == "__main__":
    unittest.main()
