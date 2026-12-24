#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Offline Mac SRT-only AVIO library. No installation, network or signing."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile

FF = "ffmpeg-9.0.1"
SRT = "srt-1.5.7"
# Matching the browser decoder and the Homebrew SRT 1.5.7 source formula.
PINS = {
    FF + ".tar.xz": "cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635",
    SRT + ".tar.gz": "017cd1e437ef2073a4dd10ddf7b55e86bc3d6ebac0393d13bd22f6a57055d32b",
}
NAME = "libgvbavformat.dylib"
INSTALL_NAME = "@rpath/" + NAME
ARCHS = ("arm64", "x86_64")
EXPORTS = """avformat_configuration avformat_license avformat_network_init avformat_network_deinit
avformat_version avio_close avio_closep avio_find_protocol_name avio_open avio_open2 avio_read_partial
avio_enum_protocols avio_write avio_flush av_dict_set av_dict_free av_log_set_level av_strerror
avutil_version srt_getversion""".split()
ARCHIVES = ["libavformat/libavformat.a", "libavcodec/libavcodec.a", "libavutil/libavutil.a"]
NOTICE = """\
GroovyVideoBench · Mac SRT transport

libgvbavformat.dylib contains portions of FFmpeg 9.0.1 and SRT 1.5.7.
Both upstream source archives are unmodified. The Mac build links static
archives into one replaceable library. It enables only SRT transport in
FFmpeg. SRT encryption and logging are disabled. Use a trusted network.

FFmpeg · Copyright the FFmpeg developers
GNU Lesser General Public License version 2.1 or later
https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz
SHA-256 cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635
Archive name ffmpeg-9.0.1.tar.xz

SRT · Copyright Haivision Systems Inc. and contributors
Mozilla Public License version 2.0
https://github.com/Haivision/srt/archive/refs/tags/v1.5.7.tar.gz
SHA-256 017cd1e437ef2073a4dd10ddf7b55e86bc3d6ebac0393d13bd22f6a57055d32b
Archive name srt-1.5.7.tar.gz

See the accompanying license texts. Both libraries are provided without
warranty. For an offline rebuild, download the archives above, save them
using the listed names and put them together in a folder called sources.
On macOS with Apple command line tools, Python 3.12+, CMake and pkg-config,
run the included build script from this folder.

python3 -IB build-srt.py --sources sources --output rebuilt

The script checks both archive hashes before unpacking, builds both Mac
architectures and leaves the library unsigned for local packaging. Rebuild
and sign your own copy of the app to use a replacement library.
"""


def unpack(sources, root):
    for filename, expected in PINS.items():
        with (sources / filename).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise SystemExit(f"Source hash mismatch for {filename}")
            f.seek(0)
            with tarfile.open(fileobj=f) as archive:
                archive.extractall(root, filter="data")


def build(root, arch, jobs):
    base = root / arch
    ff = base / "ff"
    ff.mkdir(parents=True)
    prefix = base / "install"
    # Exclude ambient libraries and loader overrides from configuration.
    env = {"PATH": os.environ["PATH"], "HOME": str(base), "LC_ALL": "C", "MACOSX_DEPLOYMENT_TARGET": "14.0",
           "PKG_CONFIG_LIBDIR": str(prefix / "lib/pkgconfig"), "PKG_CONFIG_PATH": ""}

    def run(*command, cwd=base):
        sp.run(command, check=True, cwd=cwd, env=env)

    run("cmake", "-S", "../" + SRT, "-B", "srt", "-DCMAKE_POLICY_VERSION_MINIMUM=3.5",
        "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_OSX_ARCHITECTURES=" + arch,
        "-DCMAKE_OSX_DEPLOYMENT_TARGET=14.0", "-DENABLE_ENCRYPTION=OFF", "-DENABLE_SHARED=OFF",
        "-DENABLE_APPS=OFF", "-DENABLE_LOGGING=OFF", "-DENABLE_STATIC=ON", "-DENABLE_CXX_DEPS=OFF",
        f"-DCMAKE_INSTALL_PREFIX={prefix}", f"-DCMAKE_CXX_FLAGS=-ffile-prefix-map={root}=/src")
    run("cmake", "--build", "srt", "--parallel", str(jobs), "--target", "install")

    run(f"../../{FF}/configure", "--cc=clang", "--cxx=clang++", "--arch=" + arch,
        "--target-os=darwin", "--enable-cross-compile", "--extra-cflags=-arch " + arch,
        "--extra-ldflags=-arch " + arch, "--extra-libs=-lc++", "--disable-autodetect",
        "--disable-everything", "--disable-programs", "--disable-doc", "--disable-debug",
        "--enable-small", "--disable-asm", "--enable-pic", "--disable-swscale", "--disable-swresample",
        "--disable-avfilter", "--disable-avdevice", "--enable-static", "--disable-shared",
        "--enable-network", "--enable-libsrt", "--enable-protocol=libsrt", cwd=ff)
    run("make", f"-j{jobs}", *ARCHIVES, cwd=ff)
    protocols = [line.strip() for line in (ff / "libavformat/protocol_list.c").read_text().splitlines()
                 if "&ff_" in line]
    if protocols != ["&ff_libsrt_protocol,"]:
        raise SystemExit("Expected SRT as the only protocol")

    # Pull just the requested entry points from the static archives. The app
    # signs its staged copy and resolves it by an absolute in-bundle path.
    (base / "exports.txt").write_text("".join("_" + name + "\n" for name in EXPORTS))
    run("clang++", "-arch", arch, "-dynamiclib", "-Wl,-no_adhoc_codesign", "-Wl,-dead_strip",
        "-Wl,-exported_symbols_list,exports.txt", "-Wl,-install_name," + INSTALL_NAME,
        *["-Wl,-u,_" + name for name in EXPORTS], *["ff/" + path for path in ARCHIVES],
        "install/lib/libsrt.a", "-o", NAME)
    return base / NAME


def verify(library, arches):
    sp.run(["lipo", library, "-verify_arch", *arches], check=True)
    for arch in arches:
        output = sp.check_output(["otool", "-arch", arch, "-L", library], text=True)
        print(output, end="")
        dependencies = {line.strip().split()[0] for line in output.splitlines()[1:]}
        if dependencies != {INSTALL_NAME, "/usr/lib/libSystem.B.dylib", "/usr/lib/libc++.1.dylib"}:
            raise SystemExit("Unexpected library dependency")
        symbols = sp.check_output(["nm", "-arch", arch, "-gjU", library], text=True).splitlines()
        if set(symbols) != {"_" + name for name in EXPORTS}:
            raise SystemExit("Unexpected library exports")
    print(NAME, "SHA-256", hashlib.sha256(library.read_bytes()).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__, epilog=NOTICE)
    parser.add_argument("--sources", type=Path, required=True, help="Directory containing both pinned archives")
    parser.add_argument("--output", type=Path, required=True, help="New directory for the unsigned library and notices")
    parser.add_argument("--arch", choices=(*ARCHS, "universal"), default="universal")
    parser.add_argument("--jobs", type=int, default=5)
    args = parser.parse_args()
    if sys.version_info < (3, 12) or sys.platform != "darwin":
        parser.error("Use Python 3.12 or later on macOS")
    if not 1 <= args.jobs <= 32:
        parser.error("Choose 1 to 32 jobs")
    if os.path.lexists(args.output):
        parser.error("Use a new output directory")
    arches = ARCHS if args.arch == "universal" else (args.arch,)
    with tempfile.TemporaryDirectory(prefix="gvb-srt-") as path:
        root = Path(path).resolve()
        unpack(args.sources, root)
        slices = [build(root, arch, args.jobs) for arch in arches]
        library = root / NAME
        sp.run(["lipo", "-create", *slices, "-output", library], check=True)
        verify(library, arches)
        args.output.mkdir(parents=True)
        notices = args.output / "Notices"
        notices.mkdir()
        shutil.copyfile(root / FF / "COPYING.LGPLv2.1", notices / "FFmpeg-LGPL-2.1.txt")
        shutil.copyfile(root / SRT / "LICENSE", notices / "SRT-MPL-2.0.txt")
        (notices / "SRT-BUILD.txt").write_text(NOTICE)
        shutil.copyfile(__file__, notices / "build-srt.py")
        shutil.copy(library, args.output / NAME)


if __name__ == "__main__":
    main()
