# FrameAlign in VideoBench

Christi Kennedy · Ensomnia Labs · LGPL-2.1-or-later

This archive contains the browser adapter, the FrameAlign 0.7.0
Rust sources at revision `1840793e57ef26b6dbeb0ed0215905e92d64d2da`, a native reference runner and a local parity test. The library
matches decoded picture samples. It receives no audio or media files.

## Completed sample matching

By default VideoBench uses `align_file_frames` with the enhanced settings and unconditional
relock disabled. The matcher tries local tracking first. On qualifying gaps,
it can retry once using the prepared thumbnails. Each call needs complete
sample arrays for both sides of its analysis window. A gap in browser capture still means
that some pictures may never have reached the matcher.

On finished clips, the matcher can verify a change in brightness using a run of
distinct color matches. It checks the brightness mapping on separate pictures.
Beside an established run of matches, it can also compare changes between
pictures in both directions. The original hash limit still applies. A repeated
or ambiguous picture can remain unpaired.

The browser uses three 32 × 32 planes per picture. The native regional
recovery pass needs additional decoded YUV pictures and runs separately in
the CLI and FFmpeg. The native three-anchor check uses this additional picture data.
The native benchmark score does not measure browser
capture or thumbnail-only accuracy.

## Review recordings at different rates

For an unscored review of two completed sample arrays, call
`await align(a, b, {signal, rateMap: true})`. This selects
`match_rate_frames` in WebAssembly and `align_rate_frames` in Rust.
Use the original presentation timestamps relative to the start of each
window. The matcher checks picture evidence and steady clocks roughly
4% apart through a 4× ratio. Unsupported clocks leave the ordinary map intact.

The result includes the full map. Consecutive rows can share the slower
picture's index. Each faster picture appears at most once. Count distinct
indices on each side to measure coverage. Keep these rows separate from
quality scoring because reused pictures would receive extra weight.
Omitting `rateMap` selects one-to-one matching even in a reused session.

## Build or replace the matcher

Use Rust 1.100.1 with its standard wasm32-unknown-unknown target. The release
build used rustc 20ddd01716a87c0fcf06ae4752d85a4abc15bcdf. A POSIX shell,
cp, sed and mktemp are required. Node.js 24 runs the tests. The build and tests
work offline after you have installed the toolchain.

From the extracted directory, run the following commands.

```sh
# One-time setup if you use rustup and the target is missing
rustup target add wasm32-unknown-unknown

sh build.sh
sh verify.sh
```

For a checkout of VideoBench, run these commands from the repository root.
The final command uses Python 3.11 or later to package the crate's declared
sources, browser adapters, licenses and tests in a fixed order. Check the
SHA-256 digest in `engine/NOTICE.txt` after rebuilding and update it if the
module has intentionally changed.

```sh
sh matcher/build.sh ../lab/videobench/engine/framealign.wasm
sh matcher/verify.sh ../lab/videobench/engine
python3 -IB matcher/source.py lab/videobench/engine
```

If your WebAssembly standard library is installed separately, set
`TARGET_SYSROOT` to the directory containing `lib/rustlib/wasm32-unknown-unknown`.

To change the matcher, edit or replace the supplied framealign directory's
Rust files and keep the `align_file_frames` and `align_rate_frames` interfaces
and `Pair` layout compatible.
Run the build again. The build omits native C symbol exports in a temporary
copy. It keeps the matching code intact. Replace framealign.wasm in the
engine directory of your own copy of VideoBench. The browser loads the
module separately, so you can relink or replace it without rebuilding the UI.

To test independently, serve the generated framealign.wasm and the accompanying
framealign.js and worker.js files from the same local HTTP origin. Import the ES
module and supply two arrays of objects. Each object contains timeUs, an integer
timestamp in microseconds, and thumbnail, a 3,072-byte Uint8Array. Use
thumbnail(imageData) on a 32 × 32 RGBA canvas image to make the array. Call
await align(a, b, {signal}) with an optional AbortSignal. A fresh module worker
is stopped on completion, cancellation or after a 12-second timeout.

## Perceptual activity

The synchronous display helper `activityHashes(image)` in framealign.js
accepts an opaque 8-bit RGBA preview (ImageData) with at most 57,600 pixels
and dimensions from 1 through 4,096. It returns ten entries. The full
picture comes first, then nine regions in row-major order, starting at the
upper left. Each entry is an unsigned 64-bit BigInt or null where the
preview lacks contrast. The helper keeps no pictures after a call.

For consecutive valid pictures in the same stream, count the set bits of
the XOR of corresponding hashes. The count divided by 64 is the fraction
of hash bits that changed. Skip invalid regions and mark the comparison
unavailable across missing pictures or breaks in the source clock. Low
activity alone does not establish that a picture is frozen.

The helper area-averages RGB-derived gray (0.299 R + 0.587 G + 0.114 B)
before rounding to 8 bits. It builds a 32 × 32 plane for the whole frame
and another for each region. These are derived from the browser preview.
The matcher continues to use its own packed thumbnails and runs only when
alignment is requested. This display port of mean64.rs has no influence
on alignment or quality scores.

The offline test computes exact box overlaps independently, runs the
bundled Rust mean64 on all planes and compares results with JavaScript.
The cases include flat and low-contrast inputs, odd sizes, portrait and
landscape pictures and a single textured corner.

## Limits and evidence

The wrapper accepts up to 300 samples per side at relative times from 0 through
60,000,000 microseconds per call. The player can compare longer selections
in overlapping windows using the same worker. It keeps the original source
timestamps for playback and CSV export.
WebAssembly linear memory is capped at 64 MiB. Browser decoding, preview
buffers and JavaScript memory are additional. The worker loads exactly one
same-origin module, without credentials or redirects. The WASM module has no
imports and no file or network interface.

The enhanced matcher returns zero-based reference and candidate positions,
a 64-bit perceptual hash Hamming distance and observed cadence fields. Inspect
the pictures before interpreting a gap as a dropped frame. Hash agreement
does not imply identical pictures. A cadence step of zero means the matcher
did not establish a step at that position.

The test uses generated thumbnails. It compares all six fields against a
native build of the included Rust library, including a cut, an insertion,
a long lead-in, a long interruption, quantization, repeated images,
unrelated pictures, flat pictures and the 300-sample bound. It checks rate
review in both directions, an insertion, irregular timestamps, cancellation
and invalid inputs. The web
conversion uses full-range gray and limited-range Cb/Cr approximated from
RGB. Browser frame delivery, scale and color conversion can differ from
FFmpeg. Native parity tests cover identical input bytes and timestamps.

* Source commit [1840793e](https://github.com/groovybits/framealign/tree/1840793e57ef26b6dbeb0ed0215905e92d64d2da)
* [FrameAlign sources included in this build](framealign-0.7.0/Cargo.toml)
* The license and standard library notices are in NOTICE.txt and rust-notices/.
