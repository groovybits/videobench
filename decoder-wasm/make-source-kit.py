#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Package the pinned AV1 decoder sources from the supplied local hosted ZIP."""

import argparse
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
ENGINE = ROOT.parent / "lab/videobench/engine"
DECODER_SHA256 = "d8d8cd033aa80145c46babe4ca9791c382cf18f6434838005e7250cdf8205b39"
HOSTED_SHA256 = "94454adad726f8fd6b6e6f5223ac0f5e906201425451d1ccd7c94469d6e9a7a5"
FFMPEG = "ffmpeg-9.0.1.tar.xz"
LOCAL_FILES = {
    f"decoder-wasm/{name}": ROOT / name
    for name in ("README.md", "test-monitor.py", "monitor-audio.c", "check-fields.py", "adapter.c", "build.py", "check.cjs", "no-host.c", "notice.txt")
}
LOCAL_FILES["decoder-wasm/DECODER-NOTICE.txt"] = ENGINE / "DECODER-NOTICE.txt"
# Map hosted member names to their SHA-256. The build scripts use both archive pins.
HOSTED_MEMBERS = {
    FFMPEG: "cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635",
    "aom.tar.gz": "9e9775180dec7dfd61a79e00bda3809d43891aee6b2e331ff7f26986207ea22e",
    "aom.pc": "661cff523f4db3ba5335c91b710ccf58b45c219add2080e1528578d9ec638d02",
    "build-aom.sh": "c854ded78cb43f2f90ac2c79bb37eb4a571cf6130bc4e4b37f33b3d6dd3350af",
    "build-decoder.py": "cdffa7d7dd95f18862888bed7e94630363a2588f3fc82e2f87fcaca8f9b95d85",
    "aom/LICENSE": "4764a286d8b2faeaf42f4418e7d7a28d58fc8fd4d00a3d0a7f44b0a4099de7f2",
    "aom/PATENTS": "661fb8e504744e95587b556b94a58343448300606a41bea8c7a9b97125696e61",
    "aom/AUTHORS": "b1314d8a827bb8ce2da5bd9a0991e227a53b86a6b208442e60a09a4ece7e6543",
}


def kit_path(name):
    if name == FFMPEG:
        return f"decoder-wasm/{name}"
    if name.startswith("aom/"):
        return f"libaom-notices/{name.removeprefix('aom/')}"
    return name


def verify_source_kit(path):
    expected = sorted([*LOCAL_FILES, *(kit_path(name) for name in HOSTED_MEMBERS)])
    with ZipFile(path) as kit:
        if sorted(kit.namelist()) != expected:
            raise ValueError("Unexpected video decoder source entries")
        for name, local_path in LOCAL_FILES.items():
            if kit.read(name) != local_path.read_bytes():
                raise ValueError(f"Decoder source mismatch for {name}")
        for name, digest in HOSTED_MEMBERS.items():
            if sha256(kit.read(kit_path(name))).hexdigest() != digest:
                raise ValueError(f"Decoder source pin mismatch for {name}")
        for archive, script in ((FFMPEG, "decoder-wasm/build.py"), ("aom.tar.gz", "build-aom.sh")):
            if HOSTED_MEMBERS[archive].encode("ascii") not in kit.read(script):
                raise ValueError(f"Build script pin mismatch for {archive}")


def write_kit(hosted_path, output):
    with hosted_path.open("rb") as source:
        if sha256(source.read()).hexdigest() != HOSTED_SHA256:
            raise ValueError("Supply the exact hosted.zip for the pinned AV1 decoder")
        with ZipFile(source) as hosted:
            files = {name: path.read_bytes() for name, path in LOCAL_FILES.items()}
            # Ship the checked-out preview adapter with the pinned upstream archives.
            for name in ("no-host.c", "notice.txt"):
                member = f"decoder-wasm/{name}"
                if files[member] != hosted.read(member):
                    raise ValueError(f"Checkout differs from the hosted rebuild source for {member}")
            files.update((kit_path(name), hosted.read(name)) for name in HOSTED_MEMBERS)

    with NamedTemporaryFile(dir=output.parent, prefix=".decoder-source-", delete=False) as temp:
        pending = Path(temp.name)
    try:
        with ZipFile(pending, "w") as kit:
            for name, data in sorted(files.items()):
                member = ZipInfo(name, (2026, 1, 1, 0, 0, 0))
                member.create_system = 3
                member.external_attr = 0o100644 << 16
                method = ZIP_STORED if name.endswith((".tar.xz", ".tar.gz")) else ZIP_DEFLATED
                kit.writestr(member, data, method, compresslevel=9)
        verify_source_kit(pending)
        pending.replace(output)
    finally:
        pending.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hosted_zip", type=Path)
    parser.add_argument("--out", type=Path, default=ENGINE / "decoder-source.zip")
    args = parser.parse_args()
    try:
        write_kit(args.hosted_zip, args.out)
    except ValueError as error:
        parser.error(str(error))
    print(f"{args.out.name}: {args.out.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
