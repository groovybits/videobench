"""Match native Mac Candle inputs and notices before packaging or pairing ZIPs."""
import argparse
from hashlib import sha256
from pathlib import Path
import stat
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
PUBLISHED = "tools/candle-native/notices/"
BUNDLED = "Resources/Notices/Candle/"
# Re-review these pins when updating the runner, host, lockfile or license texts.
SOURCE = {
    "tools/candle-native/Cargo.toml": "ed11436fc6330b755fb4705f5b42c8cec3507e14e9bb50a3f2e4989822c506d4",
    "tools/candle-native/Cargo.lock": "8366417db484e0f44d084f107dcfc16dc89cd23130f2857ab1e3fb3d9f2e7d47",
    "tools/candle-native/README.md": "976470782e849503001c2f14be4bb7de859d660ef83513ad022dffd05adb72d0",
    "tools/candle-native/check.py": "668b7040cb279cce26bc88739eaa0bfc6e729ea483f30c60af01ad09a0fe816e",
    "tools/candle-native/src/main.rs": "a09f32fd1303a79b9a4adc6bedb119e93d3e413bde78b43886c82187f34bc86b",
    "tools/candle-native/src/report.rs": "532d9a2472dc9fd09dfe39d3dafae5cb9d8bd7fc028639fbf76428208aab7b6f",
    "desktop/macos/Sources/CandleBridge.swift": "f037dcd92eae3ce735615b5f8880d6c3ea0cc736f5fb24c1d9e30c0c0804f3ce",
    "desktop/macos/Sources/CandleFiles.swift": "325fca78ab5391bac94d9b9c1a42de1afad9c6260be9ca74bda8d4be79273faa",
    "desktop/macos/Sources/CandleInstall.swift": "a78ee1ca2b37e8def26c0b6254ed507567cac9b7dcf52418994e1d2a4d068ae4",
    "desktop/macos/Sources/CandleHost.swift": "a432e94f213aee3e723e54f48b5a1288dfa858cb31fc24e58da51b78bd0751b5",
    "desktop/macos/Sources/CandleSession.swift": "e3b740a7b10df7209f4486b564d191432c8bd7634d5500519576be24725fc129"
}
NOTICES = {
    "CANDLE-NATIVE-NOTICE.txt": "afc8bd352daad288ab5ef64cf3ced5990f93f0e81861edb0807668e623f612f7",
    "COPYING.LESSER-2.1": "246041b6ecf9bc32d718a62c57877c78b5eb397b6467e74ed7ae2626ab189c30",
    "COPYRIGHT-library.html.txt": "626556344c12679d7cab2c1aa2ce80de01937b62c2c88c62f0650a469be18799"
}


def checked(root, name, digest):
    path = root / name
    if path.resolve() != path or not path.is_file():
        raise SystemExit("Missing Candle material: " + name)
    data = path.read_bytes()
    if sha256(data).hexdigest() != digest:
        raise SystemExit("Review changed Candle material: " + name)
    return data


def materials(contents, *, stage=False):
    for name, digest in SOURCE.items():
        checked(ROOT, name, digest)
    dest = contents / BUNDLED
    if stage:
        if dest.resolve() != dest:
            raise SystemExit("Unexpected Candle notice destination")
        dest.mkdir(parents=True)
    for name, digest in NOTICES.items():
        data = checked(ROOT, PUBLISHED + name, digest)
        if stage:
            with (dest / name).open("xb") as out:
                out.write(data)
        checked(contents, BUNDLED + name, digest)


def entry(archive, name, digest):
    entries = [it for it in archive.infolist() if it.filename == name]
    if (len(entries) != 1 or stat.S_ISLNK(entries[0].external_attr >> 16)
            or sha256(archive.read(entries[0])).hexdigest() != digest):
        raise SystemExit("Missing, ambiguous or stale Candle entry: " + name)


def verify_pair(source_zip, app_zip, helper_sha256):
    # Supplement the existing release archive, revision and signature checks.
    with ZipFile(source_zip) as source, ZipFile(app_zip) as app:
        prefix = "VideoBench.app/Contents/"
        entry(app, prefix + "Helpers/videobench-candle", helper_sha256)
        for name, digest in SOURCE.items():
            entry(source, "videobench/" + name, digest)
        for name, digest in NOTICES.items():
            entry(source, "videobench/" + PUBLISHED + name, digest)
            entry(app, prefix + BUNDLED + name, digest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-zip", required=True)
    parser.add_argument("--app-zip", required=True)
    parser.add_argument("--candle-sha256", required=True)
    args = parser.parse_args()
    verify_pair(args.source_zip, args.app_zip, args.candle_sha256)
    print("Native Candle helper source and notice pins match both archives.")
