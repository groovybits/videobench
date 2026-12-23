# Inspect matched picture quality

## Try it

1. Choose **VMAF** above the decks on a narrow screen or beside **Analysis** on desktop. Choose the original in A and the compressed copy in B. If you just used **Encode to B**, both are already selected.
2. Choose **Run VMAF**. Check how many pictures matched before interpreting the scores. Scrub the graph or choose **Worst pair**. A dark orange stripe marks an unmatched reference frame. A break in the line marks a jump in either input.
3. Choose **Save CSV** for the per-pair data or **Save JSON** to reopen the report later. Under **Open a saved report**, choose **Choose report…**. With both files loaded, the player checks both SHA-256 digests in order. Clear both decks to read the report without file verification.

## Which clips work?

Use two complete, self-contained local MP4s up to 256 MiB each. Each file must have 1–64 progressive 1920×1080 pictures at up to 30 fps, 8-bit 4:2:0, tagged limited-range BT.709 SDR. Try two seconds at 30 fps. Preview cue points and analysis length do not trim the scoring inputs. Prepare excerpts separately. See [picture preparation](PICTURE-QUALITY.md).

**Browser.** Use HTTPS or localhost with WebCodecs, OffscreenCanvas and WebAssembly. Choose unrotated H.264 MP4s with one video track starting at zero, distinct presentation times and explicit color tags. The decoder must provide I420. The first pass matches picture fingerprints. A second pass sends the full-resolution YUV planes for each match to [libvmaf in WebAssembly](quality-wasm/README.md). The worker runs locally with a three-minute timeout. A browser that plays the clip may still lack the required decoder output.

**Mac and CLI.** The [Mac app](desktop/macos/README.md) calls FrameAlign and the paired FFmpeg build. Native alignment also examines full-resolution regions. Browser and native pair maps may differ. Compare scores on the same model and picture pairs. With no matched pictures there is no score.

For either platform, a complete player report includes the matched frame indices and both file digests. Use **Tools & setup** for raw FFmpeg quality logs.

## Generate a report

Install [FrameAlign](https://github.com/groovybits/framealign/tree/bfa78219eb820e68fef1f4b5ddecbab8479fb59f) with Cargo. Use the [paired FFmpeg](https://github.com/groovybits/ffmpeg-phalign/tree/719721a35173b426fb98b5aae87970b044f40fe0) with the Rust-backed framealign filter, libvmaf and the 3H model, plus FFprobe and Python 3. See the [CLI requirements](https://github.com/groovybits/framealign/blob/bfa78219eb820e68fef1f4b5ddecbab8479fb59f/README.md). Use a fresh output path.

```sh
framealign --vmaf -o quality.json reference.mp4 encode.mp4
```

Use the report only on success. The CLI validates the last FFmpeg progress block, actual output counts, metrics and input identities before publishing the file. A shell redirect can retain partial output after a failure.

## What the numbers mean

| Reading | Interpretation |
| --- | --- |
| VMAF NEG, v1 3H and legacy | Three model estimates over matched pairs. NEG limits credit for enhancement. 3H assumes a viewing distance of three picture heights. Compare like models. |
| PSNR Y, Cb and Cr | Signal error in each plane, expressed as a ratio in dB. Higher is closer. |
| Float SSIM | Structural similarity. Higher is closer. |
| CAMBI source, encode and added | Compare banding in the two pictures and the full-reference estimate of added banding. Lower is better. |
| ADM, AIM, VIF and motion | Model inputs when available. Inspect these alongside the picture and the quality trace. |

Missing frames get no quality score. A high score can coexist with missing content. Neither a quality mean nor coverage alone establishes alignment accuracy. A digest identifies the file bytes and cannot certify the truth of a third-party report.

## Reproduce the checks

Run from this checkout with the development CLI on PATH. The generated test also needs stock FFmpeg with libx264. The browser test uses the Playwright setup from this repository and accepts the same three files as the app.

```sh
python3 -IB tests/quality/cli-vmaf.py
node tests/quality/native-vmaf.mjs
node tests/ui/vmaf.cjs reference.mp4 encode.mp4 quality.json
```

The CLI test generates a 16-frame master and removes frame 7, counting from zero. The expected result is 15 matching pairs, one reference gap and no candidate gaps. The negative tests also change just the H.264 transfer tag to PQ or HLG, keeping 8-bit pictures and the BT.709 matrix and primaries. Both deck orders must reject the tagged input without creating a report or changing the earlier one. These deliberately retagged SDR samples isolate the transfer check. The browser test exercises report identity, recall, layout, export and a simulated Mac message handler. Test the Swift job separately with the [Mac checks](desktop/macos/README.md).
