# Local VMAF scorer for GroovyVideoBench

This component scores ordered pairs of tightly packed 8-bit I420 pictures. Use progressive limited-range BT.709 SDR, up to 30 fps. Supply the reference first and prepare both pictures on the same even grid, with a long side of 320–1920 pixels and a short side of 180–1080. Portrait, landscape and square grids preserve their supplied orientation. The V1 model's CAMBI settings use that working grid. Compare results only with the same scale, model and picture preparation.

One scoring session keeps the motion history across all selected pairs. Its limit is the smaller of 4,096 pairs or 943,718,400 pixels per deck divided by the working area, rounded down. For example, 640×360 allows 4,096 pairs, 1280×720 allows 1,024 and both 1920×1080 and 1080×1920 allow 455. Decoder and file limits can reduce the usable duration. The caller must reject oversized jobs before starting, never discard the tail.

The caller must verify the input profile, mapping and all picture counts. This module does no decoding, resampling, matching, metadata checks or file access. Use a dedicated worker, discard it on cancellation or error, and avoid queuing many full-resolution pictures. The module caps its linear memory at 384 MiB. Browser decoders and pending frames consume additional memory.

## Rebuild or replace

Use Python 3.12+ and the official [WASI SDK 27](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-27) for your build host. Set WASI_SDK_PATH to the absolute path of the unpacked SDK. The Apple silicon reference build used wasi-sdk-27.0-arm64-macos.tar.gz with SHA-256 055c3dc2766772c38e71a05d353e35c322c7b2c6458a36a26a836f9808a550f8. No SDK installation or browser runtime is needed.

The source ZIP includes the library source used by this build in vendor/. For a source checkout without vendor/, save the [Netflix v3.2.1 archive](https://github.com/Netflix/vmaf/archive/refs/tags/v3.2.1.tar.gz) as vmaf.tar.gz beside build.py or set VMAF_ARCHIVE to its absolute path. The script checks the archive and three embedded model digests. It uses a fresh isolated build directory and requires no network. For a repository build, copy the distributed vmaf-wasm.js and VMAF-NOTICE.txt here from the player directory before building the ZIP.

```sh
python3 -B build.py
node check.mjs
LONG_RUN=1 node check.mjs
FULL_BOUNDARY=1 node check.mjs
```

Use Node 22.12 or later for the checks. The optional long run scores 3,261 successive 640×360 pairs using two reusable input buffers. The boundary run submits one extra pair at 1080p and 180p and checks that both jobs reject it. Copy the matching vmaf.wasm and vmaf-wasm.js into the local player asset directory, next to VMAF-NOTICE.txt and vmaf-source.zip. Update any integrity pins on the local copy if modifying the module. The reference binary is 537,727 bytes with SHA-256 81af0770a0f9e526354249b21a239f6566cef29e141dd153996f19ce02604071. The published 3.2.1 source identifies its API as 3.2.0.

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

### Eight-second scaling control

Generate an original at 640×360, reduce it to 320×180 and fit the result back to the reference size. The two scorers read the same prepared planes. Use a clean test directory with the built module, JS adapter and check script. Set MODEL to the pinned vmaf_v1.0.16_3d0h.json file. The raw clips need about 127 MiB.

```sh
ffmpeg -nostdin -n -v error -f lavfi -i testsrc2=s=640x360:r=24 -pix_fmt yuv420p -frames:v 192 -c:v rawvideo -threads 1 ref.yuv
ffmpeg -nostdin -n -v error -s 640x360 -pix_fmt yuv420p -f rawvideo -i ref.yuv -vf 'scale=320:180:flags=bicubic,scale=640:360:flags=bicubic' -pix_fmt yuv420p -frames:v 192 -c:v rawvideo -threads 1 dist.yuv
vmaf -q -r ref.yuv -d dist.yuv -w 640 -h 360 -p 420 -b 8 --threads 1 -m 'version=vmaf_v0.6.1neg:name=neg' -m "path=$MODEL:name=v1:cambi.enc_width=640:cambi.enc_height=360:cambi.enc_bitdepth=8" -m 'version=vmaf_v0.6.1:name=legacy' --feature psnr --feature float_ssim --feature cambi=full_ref=true --json -o native.json
node check.mjs --scaled native.json ref.yuv dist.yuv
```

The 192-pair control compares 1,920 readings in order. On the reference build the largest absolute differences from native scores were below 0.000009 for NEG and legacy, 0.000209 for V1 and 0.00000056 for other metrics. This control allows a V1 difference up to 0.00025. The original 1080p control retains its 0.00002 limit for all models.

### Portrait controls

Run these commands from a fresh test directory with the built module, wrapper and check script. Set MODEL to the same V1 model as above. Each control compares four matching frames against native libvmaf on the same planes. Mask native CPU extensions for the portable C comparison. Keep the prepared pictures upright.

```sh
for grid in 360x640 1080x1920; do
    w=$(echo "$grid" | cut -dx -f1)
    h=$(echo "$grid" | cut -dx -f2)
    ffmpeg -nostdin -n -v error -f lavfi -i "testsrc2=s=${grid}:r=24" -pix_fmt yuv420p -frames:v 4 -c:v rawvideo -threads 1 "$grid-ref.yuv"
    ffmpeg -nostdin -n -v error -s "$grid" -pix_fmt yuv420p -f rawvideo -i "$grid-ref.yuv" -vf "scale=iw/2:ih/2:flags=bicubic,scale=${w}:${h}:flags=bicubic" -pix_fmt yuv420p -frames:v 4 -c:v rawvideo -threads 1 "$grid-dist.yuv"
    vmaf -q -r "$grid-ref.yuv" -d "$grid-dist.yuv" -w "$w" -h "$h" -p 420 -b 8 --threads 1 --cpumask 255 -m 'version=vmaf_v0.6.1neg:name=neg' -m "path=${MODEL}:name=v1:cambi.enc_width=${w}:cambi.enc_height=${h}:cambi.enc_bitdepth=8" -m 'version=vmaf_v0.6.1:name=legacy' --feature psnr --feature float_ssim --feature cambi=full_ref=true --json -o "$grid.json"
    node check.mjs --portrait "$grid" "$grid.json" "$grid-ref.yuv" "$grid-dist.yuv"
done
```

The 360×640 control uses the same tolerances as the 640×360 control above. The 1080×1920 control uses the 1080p tolerances. On Apple silicon, native CPU acceleration changed the 360×640 results by up to 0.023 VMAF points versus this portable scorer. The seven auxiliary measurements still agreed to within 0.000002. These comparisons exercise only the scorer, with no container rotation or decoding step.

## Build details

The adapter uses libvmaf's n_threads=0 path and n_subsample=1. It compiles the portable C features including floating-point SSIM, with native assembly and optional floating-point models disabled. Three pinned model JSON files are compiled directly into the module. Parsing an invalid embedded SVM model traps instead of throwing a C++ exception. Unused WASI calls have no access to the host. The script rewrites a compiler-generated assertion label to eliminate its upstream build path. No WebAssembly imports, shared memory or special cross-origin headers are needed for the scorer. See VMAF-NOTICE.txt for the component licenses.
