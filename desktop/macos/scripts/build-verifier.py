#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Build the standalone Mac verifier from local source archives."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile

FF = "ffmpeg-9.0.1"
FF_ARCHIVE = FF + ".tar.xz"
FF_SHA256 = "cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635"
AOM_ARCHIVE = "libaom-3.12.1.tar.gz"
FF_URL = "https://ffmpeg.org/releases/" + FF_ARCHIVE
AOM_URL = "https://storage.googleapis.com/aom-releases/" + AOM_ARCHIVE
NAME = "libvbcheck.dylib"
INSTALL_NAME = "@rpath/" + NAME
ARCHES = ("arm64", "x86_64")
MIN_OS = "14.0"
EXPORTS = ("_vb_inspect", "_vb_stream", "_vb_audio")
ADAPTER_FILES = ("inspect.c", "inspect.h")
ARCHIVES = ("libavformat/libavformat.a", "libavcodec/libavcodec.a", "libavutil/libavutil.a")
DEMUXERS = ("mov", "mpegts")
DECODERS = ("aac", "h264", "mpeg2video", "hevc", "libaom_av1")
PARSERS = ("aac", "h264", "mpegvideo", "hevc", "av1")
BSFS = ("extract_extradata", "av1_frame_merge", "av1_frame_split")
SYSTEM_PATH = "/usr/bin:/bin:/usr/sbin:/sbin"


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def check_sources(folder, pins):
    for filename, expected in pins.items():
        path = folder / filename
        if not path.is_file():
            raise ValueError(f"Missing source {filename}")
        actual = digest(path)
        if actual != expected:
            raise ValueError(f"SHA-256 mismatch for {filename}: expected {expected}, got {actual}")


def unpack(work, sources):
    ffmpeg = work / FF
    aom_unpack = work / "aom-source"
    aom_unpack.mkdir()
    with tarfile.open(sources / FF_ARCHIVE, "r:xz") as archive:
        archive.extractall(work, filter="data")
    with tarfile.open(sources / AOM_ARCHIVE, "r:gz") as archive:
        archive.extractall(aom_unpack, filter="data")
    candidates = [aom_unpack, *aom_unpack.iterdir()]
    aom = [path for path in candidates
           if (path / "CMakeLists.txt").is_file() and (path / "aom/aom_decoder.h").is_file()]
    if len(aom) != 1 or not all((ffmpeg / name).is_file()
                               for name in ("configure", "COPYING.LGPLv2.1")):
        raise ValueError("Unexpected FFmpeg or libaom source layout")
    if not all((aom[0] / name).is_file() for name in ("LICENSE", "PATENTS")):
        raise ValueError("Missing libaom license or patent text")
    return ffmpeg, aom[0]


def check_configuration(ff):
    components = (ff / "config_components.h").read_text()
    for suffix, names in (("DEMUXER", DEMUXERS), ("DECODER", DECODERS),
                          ("PARSER", PARSERS), ("BSF", BSFS)):
        for name in names:
            macro = f"CONFIG_{name.upper()}_{suffix}"
            if not re.search(rf"^#define {macro} 1$", components, re.M):
                raise ValueError(f"FFmpeg did not enable {macro}")
    if re.search(r"^#define CONFIG_\w+_(?:PROTOCOL|INDEV|OUTDEV) 1$", components, re.M):
        raise ValueError("FFmpeg enabled a protocol or device")
    config = (ff / "config.h").read_text()
    for name in ("GPL", "NONFREE", "VERSION3", "NETWORK", "AVDEVICE"):
        if not re.search(rf"^#define CONFIG_{name} 0$", config, re.M):
            raise ValueError(f"FFmpeg did not disable CONFIG_{name}")


def build_slice(work, arch, jobs, ffmpeg, aom, adapter, cmake, pkg_config, sdk):
    base = work / arch
    ff = base / "ff"
    ff.mkdir(parents=True)
    prefix = base / "install"
    temp = base / "tmp"
    temp.mkdir()
    env = {
        "PATH": SYSTEM_PATH, "HOME": str(base), "TMPDIR": str(temp), "LC_ALL": "C",
        "SDKROOT": sdk, "MACOSX_DEPLOYMENT_TARGET": MIN_OS,
        "PKG_CONFIG_LIBDIR": str(prefix / "lib/pkgconfig"), "PKG_CONFIG_PATH": "",
    }

    def run(*command, cwd=base):
        sp.run(command, cwd=cwd, env=env, check=True)

    run(cmake, "-S", aom, "-B", "aom", "-G", "Unix Makefiles",
        "-DCMAKE_BUILD_TYPE=Release", "-DCMAKE_C_COMPILER=/usr/bin/clang",
        "-DCMAKE_CXX_COMPILER=/usr/bin/clang++", f"-DCMAKE_OSX_SYSROOT={sdk}",
        f"-DCMAKE_OSX_ARCHITECTURES={arch}", f"-DCMAKE_OSX_DEPLOYMENT_TARGET={MIN_OS}",
        f"-DCMAKE_INSTALL_PREFIX={prefix}", "-DCMAKE_INSTALL_LIBDIR=lib",
        "-DCMAKE_POSITION_INDEPENDENT_CODE=ON", "-DBUILD_SHARED_LIBS=OFF",
        "-DAOM_TARGET_CPU=generic", "-DCONFIG_AV1_ENCODER=0", "-DCONFIG_AV1_DECODER=1",
        "-DENABLE_DOCS=OFF", "-DENABLE_EXAMPLES=OFF", "-DENABLE_TESTS=OFF", "-DENABLE_TOOLS=OFF")
    run(cmake, "--build", "aom", "--parallel", str(jobs), "--target", "install")
    aom_library = prefix / "lib/libaom.a"
    if not aom_library.is_file() or any((prefix / "lib").glob("*.dylib")):
        raise ValueError("Expected a static libaom installation")

    target = f"{arch}-apple-macos{MIN_OS}"
    run(ffmpeg / "configure", "--cc=/usr/bin/clang", "--cxx=/usr/bin/clang++",
        f"--arch={arch}", "--target-os=darwin", "--enable-cross-compile",
        f"--extra-cflags=-target {target}", f"--extra-ldflags=-target {target}",
        f"--pkg-config={pkg_config}", "--pkg-config-flags=--static",
        "--disable-autodetect", "--disable-everything", "--disable-programs",
        "--disable-doc", "--disable-debug", "--disable-asm", "--enable-pic",
        "--enable-static", "--disable-shared", "--disable-swscale", "--disable-swresample",
        "--disable-avfilter", "--disable-avdevice", "--disable-network", "--disable-protocols",
        "--disable-gpl", "--disable-nonfree", "--disable-version3", "--enable-libaom",
        "--enable-demuxer=" + ",".join(DEMUXERS), "--enable-decoder=" + ",".join(DECODERS),
        "--enable-parser=" + ",".join(PARSERS), "--enable-bsf=" + ",".join(BSFS), cwd=ff)
    check_configuration(ff)
    run("/usr/bin/make", f"-j{jobs}", *ARCHIVES, cwd=ff)

    exports = base / "exports.txt"
    exports.write_text("\n".join(EXPORTS) + "\n")
    library = base / NAME
    run("/usr/bin/clang", "-target", target, "-std=c11", "-O2", "-fPIC", "-dynamiclib",
        "-Xlinker", "-exported_symbols_list", "-Xlinker", exports,
        "-Wl,-dead_strip", "-Wl,-no_adhoc_codesign", "-Wl,-install_name," + INSTALL_NAME,
        "-I", ff, "-I", ffmpeg, adapter / "inspect.c",
        *(ff / archive for archive in ARCHIVES), aom_library, "-o", library)
    return library


def verify_library(library, arches):
    def output(tool, *args):
        return sp.check_output(["/usr/bin/" + tool, *args, library], text=True)

    if set(output("lipo", "-archs").split()) != set(arches):
        raise ValueError("Unexpected library architectures")
    for arch in arches:
        options = ("-arch", arch)
        links = [line.split()[0] for line in output("otool", *options, "-L").splitlines()[1:]]
        if links != [INSTALL_NAME, "/usr/lib/libSystem.B.dylib"]:
            raise ValueError(f"{arch}: unexpected install name or dependencies: {links}")
        if set(output("nm", *options, "-gjU").splitlines()) != set(EXPORTS):
            raise ValueError(f"{arch}: unexpected exports")
        commands = output("otool", *options, "-l")
        if "cmd LC_RPATH" in commands:
            raise ValueError(f"{arch}: unexpected runtime search path")
        if not re.search(r"cmd LC_BUILD_VERSION\s+cmdsize \d+\s+platform (?:1|macos)"
                         rf"\s+minos {re.escape(MIN_OS)}\s", commands, re.I):
            raise ValueError(f"{arch}: expected macOS {MIN_OS} deployment target")


def write_notices(notices, ffmpeg, aom, pins, arch, jobs, library):
    rebuild = notices / "Verifier-rebuild"
    shutil.copyfile(ffmpeg / "COPYING.LGPLv2.1", notices / "FFmpeg-LGPL-2.1.txt")
    for filename in ("LICENSE", "PATENTS"):
        shutil.copyfile(aom / filename, notices / f"libaom-{filename}.txt")
    command = ["python3", "-IB", "build-verifier.py", "--sources", "sources",
               "--aom-sha256", pins[AOM_ARCHIVE]]
    recipe = command + ["--output", "rebuilt", "--arch", arch, "--jobs", str(jobs)]
    files = [*(rebuild / name for name in (*ADAPTER_FILES, "build-verifier.py")),
             *(rebuild / "sources" / name for name in pins)]
    manifest = "".join(f"{digest(path)}  {path.relative_to(rebuild)}\n" for path in files)
    (rebuild / "SHA256SUMS").write_text(manifest)
    (notices / "Verifier-BUILD.txt").write_text(
        f"VideoBench Mac verifier\n\n"
        f"{NAME} SHA-256 {digest(library)}\n"
        f"FFmpeg 9.0.1, copyright the FFmpeg developers, LGPL-2.1-or-later.\n"
        f"{FF_URL}\n"
        f"libaom 3.12.1, copyright Alliance for Open Media.\n"
        f"{AOM_URL}\n\n"
        f"See the accompanying license and patent texts. The two unmodified upstream archives,\n"
        f"verifier adapter and build script are in Verifier-rebuild with their SHA-256 checksums.\n"
        f"The libaom digest is the independently verified digest supplied to the builder.\n"
        f"Both dependencies are statically linked inside the replaceable {INSTALL_NAME}.\n\n"
        f"From Verifier-rebuild on macOS 14 or later with Apple command-line tools, Python\n"
        f"3.12+, CMake and pkg-config, verify the inputs and rebuild offline:\n\n"
        f"shasum -a 256 -c SHA256SUMS\n"
        f"{shlex.join(command + ['--check-sources'])}\n"
        f"{shlex.join(recipe)}\n")


def build(args, pins, arches):
    output = args.output.resolve()
    if os.path.lexists(args.output):
        raise ValueError("Use a new output directory")
    if not output.parent.is_dir() or any(char.isspace() for char in str(output.parent)):
        raise ValueError("Use an existing output parent directory without whitespace")
    if sys.platform != "darwin" or int(os.uname().release.split(".")[0]) < 23:
        raise ValueError("Build on macOS 14 or later")
    cmake = shutil.which("cmake")
    pkg_config = shutil.which("pkg-config")
    if not cmake or not pkg_config:
        raise ValueError("CMake and pkg-config are required")
    sdk = sp.check_output(
        ["/usr/bin/xcrun", "--sdk", "macosx", "--show-sdk-path"], text=True).strip()
    script = Path(__file__).resolve()
    adapter = script.parent
    if not (adapter / "inspect.h").is_file():
        adapter = (script.parent / "../../../tools/libav-b").resolve()

    with tempfile.TemporaryDirectory(prefix=".vbcheck-", dir=output.parent) as temporary:
        root = Path(temporary)
        work = root / "work"
        work.mkdir()
        stage = root / "output"
        notices = stage / "Notices"
        rebuild = notices / "Verifier-rebuild"
        sources = rebuild / "sources"
        sources.mkdir(parents=True)
        shutil.copyfile(script, rebuild / "build-verifier.py")
        for filename in ADAPTER_FILES:
            shutil.copyfile(adapter / filename, rebuild / filename)
        for filename in pins:
            shutil.copyfile(args.sources / filename, sources / filename)
        check_sources(sources, pins)

        ffmpeg, aom = unpack(work, sources)
        slices = [build_slice(work, arch, args.jobs, ffmpeg, aom, rebuild, cmake, pkg_config, sdk)
                  for arch in arches]
        library = stage / NAME
        if len(slices) == 1:
            shutil.copyfile(slices[0], library)
        else:
            sp.run(["/usr/bin/lipo", "-create", *slices, "-output", library], check=True)
        verify_library(library, arches)
        write_notices(notices, ffmpeg, aom, pins, args.arch, args.jobs, library)
        if os.path.lexists(output):
            raise ValueError("Output directory appeared during the build")
        stage.rename(output)
    print(f"{output / NAME} SHA-256 {digest(output / NAME)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sources", type=Path, help="Directory containing the two archives")
    parser.add_argument("--output", type=Path, help="New directory for the library and rebuild bundle")
    parser.add_argument("--arch", choices=(*ARCHES, "universal"), default="universal")
    parser.add_argument("--jobs", type=int, default=5)
    parser.add_argument("--aom-sha256", help=f"Independently verified SHA-256 for {AOM_ARCHIVE}")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--list-sources", action="store_true", help="Print the required source inputs")
    mode.add_argument("--check-sources", action="store_true", help="Check the archive hashes without building")
    args = parser.parse_args()
    if args.list_sources:
        print(f"{FF_ARCHIVE}  SHA-256 {FF_SHA256}\n{FF_URL}")
        print(f"{AOM_ARCHIVE}  SHA-256 required via --aom-sha256\n{AOM_URL}")
        print("The local adapter uses tools/libav-b/inspect.c and inspect.h.")
        return
    if sys.version_info < (3, 12):
        parser.error("Use Python 3.12 or later")
    if not args.sources or not args.aom_sha256 or not re.fullmatch(r"[0-9a-fA-F]{64}", args.aom_sha256):
        parser.error("Supply --sources and a verified --aom-sha256. See --list-sources.")
    if not 1 <= args.jobs <= 32:
        parser.error("Choose 1 to 32 jobs")
    pins = {FF_ARCHIVE: FF_SHA256, AOM_ARCHIVE: args.aom_sha256.lower()}
    try:
        if args.check_sources:
            check_sources(args.sources, pins)
            print("Both source archive hashes match.")
        else:
            if not args.output:
                parser.error("Supply --output for a build")
            arches = ARCHES if args.arch == "universal" else (args.arch,)
            build(args, pins, arches)
    except (OSError, ValueError, sp.CalledProcessError, tarfile.TarError) as error:
        parser.exit(1, f"{parser.prog}: {error}\n")


if __name__ == "__main__":
    main()
