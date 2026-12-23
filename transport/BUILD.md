# Build the offline MPEG transport reader

Run commands from this crate’s root. The experiment reads packet-aligned, 188-byte MPEG transport streams. Its checks create synthetic recordings locally, compare them with FFprobe and discard the recordings. It does not open network streams.

## Prerequisites

Use Bash, Git, tar, a native C/C++ toolchain, GNU Make, Autoconf, Automake, GNU Libtool, pkg-config, Rust and Cargo, libclang, libpcap development files, Python 3, FFmpeg and FFprobe. The fixture generator needs the testsrc2 and sine sources, MPEG-2 video, MP2 audio and the MPEG-TS muxer. The AVC and HEVC examples use libx264, libx265 and the filter_units bitstream filter.

Make the tools available on PATH or point TOOLS_PREFIX to a local Autotools installation containing bin and share/aclocal. The launcher accepts LIBTOOLIZE and detects glibtoolize. On macOS it uses xcrun to locate the active SDK and libclang. A configured SDKROOT, LIBCLANG_PATH or BINDGEN_EXTRA_CLANG_ARGS takes precedence. If library headers or pkg-config files live elsewhere, set the usual compiler and PKG_CONFIG_PATH variables before running the build. An unspaced build path is recommended for the upstream Autotools flags.

## Stage the two source revisions

The wrapper uses the generated libltntstools-sys crate from [libltntstools](https://github.com/LTNGlobal-opensource/libltntstools/tree/c0dbb901915c175ed24d37019e729dbde360cacd) with [libdvbpsi](https://github.com/heftig/libdvbpsi/tree/74cbf1e9c946cc7fbe08cf8708c2c28c8e4d8880) at its pinned submodule revision.

**With local source checkouts**, set LIBLTNTSTOOLS to the absolute path to the library’s Git checkout. Its libdvbpsi submodule must be initialized, or set LIBDVBPSI to a separate Git checkout containing the pinned commit. Run `./prepare.sh` and skip the download commands. With a populated Cargo cache, `./run.sh` alone is sufficient.

**With a clean checkout and network access**, provision the public dependencies once.

```sh
mkdir -p vendor/sources
src=vendor/sources/libltntstools
git clone --no-checkout https://github.com/LTNGlobal-opensource/libltntstools.git "$src"
git -C "$src" checkout --detach c0dbb901915c175ed24d37019e729dbde360cacd
git -C "$src" submodule update --init -- rust/libltntstools-sys/libdvbpsi
./prepare.sh
cargo fetch --locked --target "$(rustc -vV | sed -n 's/^host: //p')"
```

Preparation verifies the library commit, the submodule reference and the presence of both Git objects. It exports tracked files at those revisions into an ignored build copy under vendor/libltntstools. Autotools writes generated files there, keeping source checkouts unchanged. Later runs reuse the copy when its pin marker agrees. To restage after changing the upstream revision or toolchain, move that generated directory and target aside and repeat preparation.

## Build and check offline

```sh
./run.sh
```

The script uses the locked Cargo dependencies, builds the native debug binary under target, runs the library tests and executes prove.py. No separate installation is needed. The reference checks exercise single-service remuxes at 1,200,000 bits/s, program changes, continuity and indicator errors, and two simultaneous programs in a 2,400,000 bits/s transport.

For a trusted recording, run `target/debug/bench-transport recording.ts`. It prints tab-separated events followed by PID totals. Only consume output after a successful exit. Clock rates are withheld when continuity is unknown. Use `--known-continuous` only on generated or independently verified continuous input. A file cannot supply packet arrival times or network jitter.

The offline workflow was exercised on Apple silicon with Rust 1.100.1, Autoconf 2.71, Automake 1.16.5, GNU Libtool 2.4.7 and FFmpeg 9.0.1. Other platforms remain unverified.
