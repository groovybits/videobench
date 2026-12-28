# SPDX-License-Identifier: LGPL-2.1-or-later
# Modified 2026-12-28 for larger local transport exports.
"""Compile a transport-only, single-use FFmpeg reactor for local testing."""
import argparse
import hashlib
import os
from pathlib import Path
import runpy
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
DECODER = HERE.parents[1] / "decoder-wasm"
BASE = runpy.run_path(str(DECODER / "build.py"))
FLAGS = [x for x in BASE["FLAGS"] if not x.startswith(
    ("--enable-demuxer=", "--enable-parser=", "--enable-decoder="))]
FLAGS += ["--enable-demuxer=mov", "--enable-muxer=mpegts,adts",
          "--enable-parser=h264,hevc", "--enable-bsf=h264_mp4toannexb,hevc_mp4toannexb"]


def build(source, sdk, out, jobs):
    with tempfile.TemporaryDirectory(prefix="transport-") as tmp:
        work = Path(tmp)
        work.joinpath("sdk").symlink_to(sdk, target_is_directory=True)
        ff = work / BASE["RELEASE"]
        env = dict(PATH=str(sdk / "bin") + os.pathsep + os.environ["PATH"],
                   LC_ALL="C", TMPDIR=tmp)
        subprocess.run(["tar", "-xf", str(source)], cwd=work, check=True)
        def run(*args):
            subprocess.run(args, cwd=ff, env=env, check=True)
        run("./configure", *FLAGS)
        run("make", "-j", str(jobs), *BASE["LIBS"])
        run("clang", "--sysroot=../sdk/share/wasi-sysroot", "-Os", "-ffunction-sections",
            "-fdata-sections", "-mexec-model=reactor", "-I.", "-Icompat/stdbit",
            "-Wl,--strip-all,-z,stack-size=4194304,--max-memory=268435456",
            HERE / "reactor.c", HERE / "remux.c", DECODER / "no-host.c", *BASE["LIBS"],
            "-lwasi-emulated-signal", "-lwasi-emulated-process-clocks", "-lm",
            "-o", "../transport.wasm")
        wasm = work / "transport.wasm"
        run("node", "-e", """
const mod=new WebAssembly.Module(require('node:fs').readFileSync('../transport.wasm'));
require('node:assert/strict').deepEqual(WebAssembly.Module.imports(mod),[]);
const e=new WebAssembly.Instance(mod).exports;
e._initialize();
if(e.result() || e.reserve(67108865) || e.reserve(0) || !e.reserve(16) ||
   e.reserve(16) || e.convert()>=0 || e.result()) throw Error('Reactor bounds');
""")
        data = wasm.read_bytes()
        for path in (work, HERE, Path.home(), sdk):
            if len(str(path)) > 1 and os.fsencode(path) in data:
                raise RuntimeError("Build path found in transport module")
        out.write_bytes(data)
        print(hashlib.sha256(data).hexdigest(), out.name, len(data))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("-j", type=int, default=min(6, os.cpu_count() or 1))
    args = parser.parse_args()
    sdk = Path(os.environ.get("WASI_SDK_PATH", ".")).resolve()
    if not (sdk / "VERSION").is_file() or (sdk / "VERSION").read_text().splitlines()[0] != "27.0":
        parser.error("Set WASI_SDK_PATH to WASI SDK 27.0")
    if args.j < 1 or hashlib.sha256(args.archive.read_bytes()).hexdigest() != BASE["SHA256"]:
        parser.error("Use a positive job count and the pinned FFmpeg source from decoder-source.zip")
    build(args.archive.resolve(), sdk, args.out.resolve(), args.j)
