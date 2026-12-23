# Inspect matched picture quality

VMAF is an on-demand check for completed files only. Live playback, monitoring and feed switching stay independent of scoring.

## Try it

1. Choose **VMAF** above the decks on a narrow screen or beside **Analysis** on desktop. Choose the original in A and the compressed copy in B. If you just used **Encode to B**, both are already selected.
2. Choose **Run VMAF**. Check how many pictures matched before interpreting the scores. Scrub the graph or choose **Worst pair**. A dark orange stripe marks an unmatched reference frame. A break in the line marks a jump in either input.
3. Choose **Save CSV** for the per-pair data or **Save JSON** to reopen the report later. Under **Open a saved report**, choose **Choose report…**. With both files loaded, the player checks both SHA-256 digests in order. Clear both decks to read the report without file verification.

If a run stops, look beside **Retry VMAF** for the reason. Check the deck named in the message, then replace that file or retry. A copy that plays successfully can still exceed the scoring limits. Encoding a MOV into B leaves the original MOV in A. A temporary converted TS preview cannot stand in for a scoring input. If a previous score is still displayed, the player labels it explicitly.

## Which clips work?

In Beta 12.3 development, try **Alpine light 360p** in A and **Alpine light 180p** in B. Choose **Run VMAF**. Both the browser and Mac build 11.5 fit B to A’s display size, 640 × 360 in this example. The default bicubic resize preserves the picture shape and adds black borders if needed. Keep the reference in A across runs. Swapping decks changes the scoring size and the meaning of the score.

Use two complete local MP4s, each self-contained with one progressive video track. Preview start times and analysis length do not trim the files. Prepare excerpts separately.

* For both players, choose 8-bit 4:2:0 limited-range BT.709 SDR at up to 30 fps. Use even dimensions from 320 × 180 to 1920 × 1080 with neither side more than four times the other.
* Each file can contain at most 256 MiB and 2,048 frames. Each deck also has a 134,217,728-pixel budget checked separately at its original size and at the scoring size. For example, at 640 × 360 the limit is 582 frames, at 1280 × 720 it is 145 and at 1920 × 1080 it is 64. Scaling B up to 1080p also limits B to 64 frames.
* For missing color tags, open **Size limits & missing color tags**. Select **Treat missing tags as limited-range BT.709 SDR for this pair** only if you know the source. The player applies that assumption automatically when both files match the public demo hashes. The report records the assumption. It cannot override conflicting source tags or convert HDR to SDR.

**Browser.** Use HTTPS or localhost with WebCodecs and WebAssembly. Choose unrotated H.264 with square pixels. Presentation times must start at zero, be distinct and end before five minutes. The decoder must return I420 or NV12. The first pass matches picture fingerprints. A second pass reads the decoded YUV planes and fits the selected pictures for [libvmaf in WebAssembly](quality-wasm/README.md). The local worker has a three-minute timeout.

**Mac.** The [Mac app](desktop/macos/README.md#matched-vmaf) accepts H.264 or HEVC. It uses native FrameAlign and FFmpeg. **Cadence → Size & luma** can change the target, crop and scaling kernel. The Mac can map tagged full range to limited range. Leave deinterlacing off and supply progressive files for scoring. See [picture preparation](PICTURE-QUALITY.md).

**Standalone.** The `framealign --vmaf` command below retains its narrower profile. Use two tagged 1920 × 1080 originals, each with 1–64 progressive frames, 8-bit 4:2:0 limited-range BT.709 SDR, up to 30 fps and 256 MiB. The Mac app can use this path directly when no preparation is needed.

### Compare the same frames

Only ordered, matched pairs contribute to a score. With no matches there is no score. Each player report includes both file digests and the pair map. Native alignment also examines regional detail and can select different pairs. Check coverage, working size and model before comparing results. Use **Tools & setup** for raw FFmpeg quality logs.

On the eight-second Alpine light example, each file had 192 pictures at 24 fps. The two independent runs scored different subsets.

| Development run | Pairs scored / reference frames | Mean VMAF NEG |
| --- | ---: | ---: |
| Browser | 147 / 192 | 67.218654 |
| Mac, independent alignment | 138 / 192 | 67.254487 |
| Native replay of the browser pairs | 147 / 192 | 67.222227 |

The counts measure coverage. They do not establish matching accuracy. Replaying the same pairs isolates the scoring comparison from pair selection. Scaling and rounding can still differ.

To reproduce the replay, save the browser JSON and run this from the repository root with the native tools installed. The helper checks the original file hashes and ordered indices. This example uses the known untagged demo files.

```sh
python3 -IB tests/quality/scaled_replay.py --assume709 browser.json deck-360.mp4 deck-180.mp4 > replay.json
```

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

## Second-pass scoring experiment

The [replay test](tests/quality/REPLAY.md) takes the ordered pair IDs and source hashes from a completed report. It rereads both originals in display order. The decoders still read the pictures needed for prediction, but only the selected full-resolution pairs reach libvmaf. The test keeps two I420 picture buffers. A gap stays in the source map and contributes no score.

On the generated 16 against 15 control this recovered all 735 per-pair values and the pooled metrics at the precision written by native libvmaf. Offline Chrome then [replayed the same IDs](tests/quality/REPLAY.md#check-browser-decoding-with-the-same-picture-ids) and reproduced the 30 full-resolution picture hashes. The direct browser scorer independently chose the same 15 pairs. Across 10 measurements per pair, its largest absolute difference from the native scores was below 0.000013 on this one control. Preview thumbnails cannot stand in for the originals.

The [offline browser MP4 check](tests/browser-encode/README.md) separately tests a one-second generated H.264 and AAC file. It uses a writer tailored to that fixture. The browser’s **Encode to B** control currently makes a video-only H.264 copy.

## Reproduce the checks

Run from this checkout with the development CLI on PATH. The generated test also needs stock FFmpeg with libx264. The browser test uses the Playwright setup from this repository and accepts the same three files as the app.

```sh
python3 -IB tests/quality/cli-vmaf.py
node tests/quality/native-vmaf.mjs
node tests/ui/vmaf.cjs reference.mp4 encode.mp4 quality.json
```

The CLI test generates a 16-frame master and removes frame 7, counting from zero. The expected result is 15 matching pairs, one reference gap and no candidate gaps. The negative tests also change just the H.264 transfer tag to PQ or HLG, keeping 8-bit pictures and the BT.709 matrix and primaries. Both deck orders must reject the tagged input without creating a report or changing the earlier one. These deliberately retagged SDR samples isolate the transfer check. The browser test exercises report identity, recall, layout, export and a simulated Mac message handler. Test the Swift job separately with the [Mac checks](desktop/macos/README.md).
