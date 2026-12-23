# Local VMAF scorer for GroovyVideoBench

This component accepts 1–64 ordered, already matched pairs of tightly packed I420 pictures. The reference comes first. Use progressive limited-range BT.709 SDR, 1920×1080, 8-bit, up to 30 fps. The caller must verify the input profile, mapping and all picture counts. This module does no decoding, resampling, matching, metadata checks or file access. Use a dedicated worker, discard it on cancellation or error, and avoid queuing many full-resolution pictures. The module caps its linear memory at 384 MiB. Browser decoders and pending frames consume additional memory.

## Rebuild or replace

Use Python 3.12+ and the official [WASI SDK 27](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-27) for your build host. Set WASI_SDK_PATH to the absolute path of the unpacked SDK. The Apple silicon reference build used wasi-sdk-27.0-arm64-macos.tar.gz with SHA-256 055c3dc2766772c38e71a05d353e35c322c7b2c6458a36a26a836f9808a550f8. No SDK installation or browser runtime is needed.

The source ZIP includes the library source used by this build in vendor/. For a source checkout without vendor/, save the [Netflix v3.2.1 archive](https://github.com/Netflix/vmaf/archive/refs/tags/v3.2.1.tar.gz) as vmaf.tar.gz beside build.py or set VMAF_ARCHIVE to its absolute path. The script checks the archive and three embedded model digests. It uses a fresh isolated build directory and requires no network. For a repository build, copy the distributed vmaf-wasm.js and VMAF-NOTICE.txt here from the player directory before building the ZIP.

```sh
python3 -B build.py
node check.mjs
FULL_BOUNDARY=1 node check.mjs
```

Use Node 22.12 or later for the checks. Copy the matching vmaf.wasm and vmaf-wasm.js into the local player asset directory, next to VMAF-NOTICE.txt and vmaf-source.zip. Update any integrity pins on the local copy if modifying the module. The reference binary is 537,605 bytes with SHA-256 07aeb1ac6502d69c5c987e2bff83d40a248798271c2faedd0dc9a43a6870b920. The published 3.2.1 source identifies its API as 3.2.0.

## Interface and comparison

```js
import {createScorer} from './vmaf-wasm.js';
const scorer = await createScorer(wasmBytes, 1920, 1080);
for (const [refI420, encI420] of orderedPairs) scorer.add(refI420, encI420);
const frames = scorer.finish();
```

For the generated 16/15-picture missing-frame control in the VideoBench suite, produce the native quality.json, decode both MP4s to planar yuv420p with passthrough frame timing and run the following. An optional fourth argument is a replay JSON containing pairs as [reference, candidate] arrays.

```sh
node check.mjs quality.json reference.yuv encode.yuv
```

The test checks the mapping and 150 scores against the same decoded planes. Compare all three models and the seven auxiliary measurements independently. NEG supplies the vmaf alias. Verification on this control covers scoring only. Decode and mapping equivalence need independent checks.

## Build details

The adapter uses libvmaf's n_threads=0 path and n_subsample=1. It compiles the portable C features including floating-point SSIM, with native assembly and optional floating-point models disabled. Three pinned model JSON files are compiled directly into the module. Parsing an invalid embedded SVM model traps instead of throwing a C++ exception. Unused WASI calls have no access to the host. The script rewrites a compiler-generated assertion label to eliminate its upstream build path. No WebAssembly imports, shared memory or special cross-origin headers are needed for the scorer. See VMAF-NOTICE.txt for the component licenses.
