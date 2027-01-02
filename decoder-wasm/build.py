#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build the offline decoder and distribute its corresponding sources together."""
import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
RELEASE = "ffmpeg-9.0.1"
ARCHIVE = RELEASE + ".tar.xz"
SHA256 = "cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635"
LIBS = ["libavformat/libavformat.a", "libavcodec/libavcodec.a", "libavutil/libavutil.a"]
FLAGS = """
--sysroot=../sdk/share/wasi-sysroot --enable-cross-compile --target-os=none --arch=wasm32
--cc=clang --ar=llvm-ar --ranlib=llvm-ranlib --nm=llvm-nm --strip=llvm-strip --host-cc=/usr/bin/cc
--disable-autodetect --disable-everything --disable-programs --disable-doc --disable-debug
--disable-network --disable-protocols --disable-asm --disable-pthreads --disable-w32threads
--disable-os2threads --disable-swresample --disable-swscale --disable-avfilter --disable-avdevice
--disable-iconv --disable-zlib --disable-bzlib --disable-lzma --enable-small --disable-runtime-cpudetect
--enable-static --disable-shared --enable-avformat --enable-avcodec --enable-avutil
--enable-demuxer=mov,matroska,mpegts,mxf,avi
--enable-decoder=h264,hevc,prores,dnxhd,vp8,vp9,mpeg1video,mpeg2video,mpeg4,ffv1,v210,rawvideo,mp2,ac3
--enable-parser=h264,hevc,mpegvideo,mpeg4video,dnxhd,vp8,vp9,mpegaudio,ac3
""".split() + [
    "--extra-cflags=-Wno-unused-command-line-argument -D_WASI_EMULATED_SIGNAL "
    "-D_WASI_EMULATED_PROCESS_CLOCKS -ffunction-sections -fdata-sections",
    "--extra-ldflags=-lwasi-emulated-signal -lwasi-emulated-process-clocks",
]


def build(directory, sdk, source, jobs):
    directory.joinpath("sdk").symlink_to(sdk, target_is_directory=True)
    ff = directory / RELEASE
    subprocess.run(["tar", "-xf", str(source)], cwd=directory, check=True)
    env = dict(PATH=str(sdk / "bin") + os.pathsep + os.environ["PATH"], LC_ALL="C", TMPDIR=str(directory))
    subprocess.run(["./configure", *FLAGS], cwd=ff, check=True, env=env)
    subprocess.run(["make", "-j", str(jobs), *LIBS], cwd=ff, check=True, env=env)
    subprocess.run([
        "clang", "--sysroot=../sdk/share/wasi-sysroot", "-O3", "-ffunction-sections",
        "-fdata-sections", "-mexec-model=reactor",
        "-Wl,--strip-all,-z,stack-size=4194304,--max-memory=402653184",
        "-I.", "-Icompat/stdbit", str(ROOT / "adapter.c"), str(ROOT / "no-host.c"),
        *LIBS, "-lwasi-emulated-signal", "-lwasi-emulated-process-clocks", "-lm",
        "-o", "../decoder.wasm",
    ], cwd=ff, check=True, env=env)
    subprocess.run(["node", str(ROOT / "check.cjs"), "decoder.wasm", "--imports-only"],
                   cwd=directory, check=True)
    notice = (ROOT / "notice.txt").read_bytes()
    notice += b"\n\nGNU Lesser General Public License\n\n" + (ff / "COPYING.LGPLv2.1").read_bytes()
    return (directory / "decoder.wasm").read_bytes(), notice


def distribute(destination, source, decoder, notice):
    destination.mkdir(parents=True, exist_ok=True)
    (destination / "decoder.wasm").write_bytes(decoder)
    (destination / "DECODER-NOTICE.txt").write_bytes(notice)
    files = {name: (ROOT / name).read_bytes() for name in
             ("adapter.c", "monitor-audio.c", "no-host.c", "build.py", "check.cjs", "README.md",
              "notice.txt")}
    files["DECODER-NOTICE.txt"] = notice
    files[ARCHIVE] = source.read_bytes()
    with zipfile.ZipFile(destination / "decoder-source.zip", "w") as bundle:
        for name, data in sorted(files.items()):
            member = zipfile.ZipInfo("decoder-wasm/" + name, (2026, 1, 1, 0, 0, 0))
            member.external_attr = 0o100644 << 16
            bundle.writestr(member, data,
                            zipfile.ZIP_STORED if name == ARCHIVE else zipfile.ZIP_DEFLATED,
                            compresslevel=9)
    for name in ("decoder.wasm", "DECODER-NOTICE.txt", "decoder-source.zip"):
        print(hashlib.sha256((destination / name).read_bytes()).hexdigest(), name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=ROOT / ARCHIVE)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("-j", type=int, default=min(8, os.cpu_count() or 1))
    args = parser.parse_args()
    if args.j < 1:
        parser.error("Use a positive job count.")
    source = args.archive.resolve()
    if not source.is_file() or hashlib.sha256(source.read_bytes()).hexdigest() != SHA256:
        parser.error("Supply the original " + ARCHIVE + " with SHA-256 " + SHA256)
    sdk = Path(os.environ.get("WASI_SDK_PATH", ".")).resolve()
    if not (sdk / "VERSION").is_file() or (sdk / "VERSION").read_text().splitlines()[0] != "27.0":
        parser.error("Set WASI_SDK_PATH to the full WASI SDK 27.0 installation.")
    with tempfile.TemporaryDirectory(prefix="decoder-") as temp:
        decoder, notice = build(Path(temp), sdk, source, args.j)
        for path in (Path(temp), ROOT, Path.home(), sdk):
            if len(str(path)) > 1 and os.fsencode(path) in decoder:
                raise RuntimeError("Build path found in decoder.")
        distribute(args.out, source, decoder, notice)


if __name__ == "__main__":
    main()
