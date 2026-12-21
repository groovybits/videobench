# FrameAlign in VideoBench

Christi Kennedy · Ensomnia Labs · LGPL-2.1-or-later

This archive contains the browser adapter, the FrameAlign 0.3.0-alpha.9-bridge.12
Rust sources, a native reference runner and a local parity test. The library
matches decoded picture samples. It receives no audio or media files.

## Build or replace the matcher

Use Rust 1.100.1 with its standard wasm32-unknown-unknown target. The release
build used rustc 20ddd01716a87c0fcf06ae4752d85a4abc15bcdf. A POSIX shell,
sed and mktemp are required. Node.js 24 runs the tests. The build and tests
work offline after you have installed the toolchain.

From the extracted directory, run the following commands.

```sh
# One-time setup if you use rustup and the target is missing
rustup target add wasm32-unknown-unknown

sh build.sh
sh verify.sh
```

To change the matcher, edit or replace the supplied framealign directory's
Rust files and keep the align_frames interface and Pair layout compatible.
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

## Limits and evidence

The wrapper accepts up to 300 samples per side at relative times from 0 through
60,000,000 microseconds. The website applies tighter limits before the matcher.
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
native build of the published Rust library, including a cut, an insertion,
quantization, repeated images, unrelated pictures, flat pictures and the
300-sample bound. It also checks cancellation and invalid inputs. The web
conversion uses full-range gray and limited-range Cb/Cr approximated from
RGB. Browser frame delivery, scale and color conversion can differ from
FFmpeg. Native parity tests cover identical input bytes and timestamps.

* Source commit [7d5d48b](https://github.com/groovybits/framealign/tree/7d5d48b832463943b547c349255408aec2ddcd09)
* Published [FrameAlign package](https://crates.io/crates/framealign/0.3.0-alpha.9-bridge.12)
* Matching source package SHA-256 `d449f2d2eaa15693cdab698482e5e960ca67766e85143f1a8b418bf8fa5ef9ec`
* The license and standard library notices are in NOTICE.txt and rust-notices/.
