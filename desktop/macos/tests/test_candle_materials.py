#!/usr/bin/env python3
"""No models, signing or native executable needed for these archive checks."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[3]
CHECKS = runpy.run_path(str(ROOT / "tools/candle_materials.py"))
PACKAGE = runpy.run_path(str(ROOT / "desktop/macos/scripts/package-app.py"))
HELPER = "VideoBench.app/Contents/Helpers/videobench-candle"
DUMMY = b"generated fixture"
PIN = sha256(DUMMY).hexdigest()


def archive(entries):
    result = BytesIO()
    with ZipFile(result, "w") as out:
        for name, data in entries.items():
            out.writestr(name, data)
    return result


class MaterialTests(unittest.TestCase):
    def test_missing_helper_source_or_changed_notice_on_either_side(self):
        sources = {"videobench/" + path: (ROOT / path).read_bytes() for path in CHECKS["SOURCE"]}
        bundle = {HELPER: DUMMY}
        for name in CHECKS["NOTICES"]:
            path = CHECKS["PUBLISHED"] + name
            sources["videobench/" + path] = (ROOT / path).read_bytes()
            bundle["VideoBench.app/Contents/" + CHECKS["BUNDLED"] + name] = sources["videobench/" + path]
        verify = CHECKS["verify_pair"]
        verify(archive(sources), archive(bundle), PIN)
        for key in ("videobench/tools/candle-native/src/report.rs", "videobench/tools/candle-native/Cargo.lock"):
            with self.subTest(key=key), self.assertRaisesRegex(SystemExit, "Candle entry"):
                verify(archive({k: v for k, v in sources.items() if k != key}), archive(bundle), PIN)
        for entries in (sources, bundle):
            key = next(n for n in entries if n.endswith("/CANDLE-NATIVE-NOTICE.txt"))
            saved = entries[key]
            entries[key] = b"changed"
            with self.subTest(key=key), self.assertRaisesRegex(SystemExit, "Candle entry"):
                verify(archive(sources), archive(bundle), PIN)
            entries[key] = saved
        with self.assertRaisesRegex(SystemExit, "Candle entry"):
            verify(archive(sources), archive(bundle), "0" * 64)

    def test_checked_copies_required_in_staged_bundle(self):
        with TemporaryDirectory() as tmp:
            contents = Path(tmp).resolve() / "Contents"
            materials = CHECKS["materials"]
            materials(contents, stage=True)
            materials(contents)
            (contents / CHECKS["BUNDLED"] / "COPYING.LESSER-2.1").write_bytes(b"changed")
            with self.assertRaisesRegex(SystemExit, "changed Candle material"):
                materials(contents)

    def test_standard_reader_requires_file_ts_notices_without_optional_helper(self):
        with TemporaryDirectory() as tmp:
            app = Path(tmp).resolve()
            folder = app / "Contents/Resources/Notices/file-ts"
            folder.mkdir(parents=True)
            for name in ("FILE-TS-CONTRIBUTIONS.txt", "COPYING.LESSER-2.1"):
                (folder / name).write_bytes((ROOT / "docs/file-ts" / name).read_bytes())
            PACKAGE["verify_file_ts_notices"](app)
            (folder / "FILE-TS-CONTRIBUTIONS.txt").unlink()
            with self.assertRaisesRegex(SystemExit, "file writer notice"):
                PACKAGE["verify_file_ts_notices"](app)


if __name__ == "__main__":
    unittest.main()
