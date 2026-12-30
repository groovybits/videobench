# Inspect matched picture quality

VMAF is an on-demand check for completed files only. Live playback, monitoring and feed switching stay independent of scoring.

## Try it

1. Open **Analysis → VMAF**. Use **Choose VMAF clips** to put the original in A and the copy in B. If both decks are loaded, choose **VMAF options** to check the files and color settings. The 1.1.0 apps can also open this window with the VMAF shortcut under the decks.
2. Choose **Run VMAF**. Check how many pictures matched before interpreting the scores. Scrub the graph or choose **Worst pair**. A dark orange stripe marks an unmatched reference frame. A break in the line marks a jump in either input.
3. Choose **Save CSV** for the per-pair data or **Save JSON** to reopen the report later. Under **Open a saved report**, choose **Choose report…**. With both files loaded, the player checks both SHA-256 digests in order. Clear both decks to read the report without file verification.

If a run stops, look beside **Retry VMAF** for the reason. Check the deck named in the message, then replace that file or retry. A copy that plays successfully can still exceed the scoring limits. Encoding a MOV into B leaves the original MOV in A. A temporary converted TS preview cannot stand in for a scoring input. If a previous score is still displayed, the player labels it explicitly.

## Phone recordings

Choose the original MOV in A and the encode in B. A phone can store a portrait picture sideways and tell the player how to turn it. The browser and Mac apply standard 90°, 180° and 270° display rotations before matching and scoring. Reflections, arbitrary angles and changing transforms need an upright export.

The report shows each stored size, clockwise rotation where present, and the grid actually measured. A 3840 × 2160 recording turned 90° normally scores at 1080 × 1920. A longer portrait run may score at 360 × 640. Use the same grid when comparing results. An HLG signal check does not predict HDR viewing quality.

After [encoding a phone recording](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser), choose **Run VMAF** to compare the original with the new file in B. The browser also accepts correctly tagged 8-bit H.264 HLG copies for the HLG signal diagnostic. Both files must carry limited-range BT.2020 HLG. The report lists each input depth and the 8-bit working format. Native HLG scoring still requires two 10-bit sources.

**Browser AV1 input.** Try a short AV1 Main MP4 saved by this player's browser encoder on either deck. The browser must expose a compatible WebCodecs decoder that can return the original 8-bit 4:2:0 planes. The reader checks square pixels, upright progressive pictures and explicit limited-range BT.709 in the file and sequence. It accepts one visible picture per sample, up to 3,600 pictures, 120 seconds and 60 fps within HD dimensions. Keep the original files. A playable preview alone cannot establish whether the quality worker can read them. Other AV1 encoders can produce unsupported layouts. The standalone Mac app uses a separate native decoder.

**AV1 MP4 encoded from A to B.** In 1.8.34 the browser can use [verified encoder order](PLAYER.md#browser-av1) for a complete take created in this session. Preview and VMAF use one output per retained source picture. The report distinguishes repeats and skips. A saved file keeps the entire frame.

**AV1 MP4 input in browser player 1.8.34.** A sample may contain up to seven hidden inter pictures before the displayed picture. A separate sample can display a picture the decoder already holds. Each sample still has one presentation time. Hidden pictures count toward the 3,600-picture limit. The MP4 and in-band sequence headers must agree. Keep the original if the player reports inconsistent headers. No preview is substituted.

**AV1 MP4 in browser source builds.** The input reader also accepts key pictures with screen content tools when the sequence lets each picture choose both screen tools and integer motion. The configuration must agree with the encoded sequence. Screen tools on inter pictures and changes to the picture size are still unsupported. This does not change how the encoder writes or verifies a new review movie. See the [generated controls](CONTRIBUTING.md).

**AV1 in WebM.** Browser VMAF cannot currently decode this combination. A video playing in the monitor may still fail the quality check. Keep the WebM and the master. A new H.264 MP4 encode can answer a different comparison question. To measure the AV1 video itself, use the original with a compatible local decoder and verify which file the report describes. The standalone Mac scoring tools have a separate decoder path.

**Checking a new AV1 MP4.** On [source builds with the Mac review option](PLAYER.md), the writer takes the MP4 sequence configuration from the first encoded key picture. A conflicting sequence, unexpected frame times or an unverified soundtrack stops that replacement. The optional H.264 playback copy never supplies the AV1 comparison pictures. The [generated editor test](tests/ui/av1-review.cjs) simulates the Mac bridge, changes a configuration byte and checks that the old deck survives. The [WebM test](tests/ui/webm-quality.cjs) checks the message on either deck.

**Saved AV1 MP4 on Mac.** With **AV1 review for B** on, **Save to file & load B…** checks the staged MP4 against the requested picture size, frame times and audio settings before B changes. The check inspects sample headers and track metadata. It cannot establish audibility or guarantee that a decoder can display every picture. In the standalone Mac source build, close the encoder to score a checked review MP4 or complete AV1 WebM on B. Keep a local reference on A and both automatic analysis options enabled. You can also choose **Run VMAF** directly. The Mac reads the current saved original independently to check the report digest, including when opening a saved report. Each recalled version gets a fresh file grant. **Open picture** is optional. The reference and original must still meet the scoring requirements. The [Mac delivery tests](desktop/macos/tests/delivery/check.sh) cover a failed audio check, changed headers and successful saves.

Selecting the same recording twice is a useful pipeline check. The browser can share decoding after verifying both file digests. It still runs matching and measures each accepted pair. A matching filename alone is insufficient. To reproduce the [generated browser cases](tests/ui/phone-vmaf.cjs), run `VIDEOBENCH_LONG_PHONE=1 node tests/ui/phone-vmaf.cjs` with FFmpeg, Playwright and Chrome.

The generated 24-second browser self-comparison scored 576 of 576 pictures at 24 fps. A separate native run compared a rotated 25 fps MOV with an upright encode and scored 600 of 600 matching positions. Both used a 360 × 640 grid. The [native phone check](desktop/macos/tests/scaled/check.sh) also exercises the boundary between the regional and long-file paths. Run it with `--phone`. The duration and pixel limits can switch off the extra regional pass. Check the actual coverage on each recording.

## Saved transport streams on Mac

In the standalone Mac source build, **Save to file & load B…** can check the original TS against a local reference without first playing it. Choose a progressive H.264, HEVC or MPEG-2 video output with one program and at most one audio track. The saved TS must fit within 256 MiB. The usual decoder, picture, timing and color limits still apply.

For this route, the app checks the requested program number, map PID, video PID and codec, and any audio PID and codec against the saved file. It compares FFprobe’s program and stream lists and reads the program association and map tables throughout the recording. The local writer uses one packet per table. A split, damaged or changing table prevents direct review. A saved file with statistics remains available for inspection.

Use **MPEG-TS** to examine a separate recording or a file with several programs. VMAF measures picture quality. Check audio, captions and delivery timing separately.

## Which clips work?

Try **Alpine light 360p** in A and **Alpine light 180p** in B. Choose **Run VMAF**. Both the browser and Mac app fit B to A’s display size, 640 × 360 in this example. The default bicubic resize preserves the picture shape and adds black borders if needed. Keep the reference in A across runs. Swapping decks changes the scoring size and the meaning of the score.

Use one progressive video track per deck. For [local transport recordings](ANALYZERS.md#choose-a-transport-program), the web player selects a single service automatically when it finds one video. For a multiplex, choose the program and video PID on each deck. The browser measures the selected video from the first retained access point and hashes its decoder copy. The packet monitor reads the unchanged recording. On Mac use the native deck pickers and a compatible stream copy. Preview start times and analysis length do not trim the files. Changing a filename cannot change the video codec. If a clip plays but cannot be scored, read the deck-specific reason beside **Retry VMAF**.

* **MOV and MP4** can contain AVC, HEVC or a production codec such as ProRes. WebM, Matroska, MXF, AVI and single-video MPEG transport streams can also work. Actual support depends on the decoder, pixel layout, presentation times and color tags. Preview playback and the quick encoder have separate requirements.
* **ProRes in MXF on Mac** · When the average rate is missing (0/0), the standalone reader checks at least two pictures, equal frame durations, uninterrupted timestamps and the full track duration. It keeps the original timestamps. A gap or a conflicting duration stops the check.
* **Size and duration** · Up to 256 MiB and 4,096 pictures per file. Use even dimensions from 320 × 180 to 3840 × 2160 in either orientation with aspect ratio at most 4:1. The default target fits within 1920 × 1080 or 1080 × 1920. If the target times the larger picture count exceeds 943,718,400 pixels, the default changes to 640 × 360 or 360 × 640. The report shows the scoring size. All frame positions go through matching. Only accepted pairs enter the measurements.
* **Color** · Use two BT.709 SDR sources or a pair of explicitly tagged limited-range BT.2020 nonconstant-luminance HLG sources. For HLG the Mac requires 10-bit video on both sides. The browser can also check a compatible 8-bit H.264 HLG copy. For missing SDR tags, use **Size limits & missing color tags** only if you know the source. The player recognizes the published demo files by their exact hashes. An assumption cannot override conflicting tags.
* **HLG diagnostic** · The measurement uses HLG code values from the base layer. It ignores dynamic display metadata. It does not predict HDR viewing quality. Mixed SDR and HLG, PQ, interlaced pictures and unsupported color signals require separate preparation. Review the working format and coverage before comparing results.

**Browser** · Use HTTPS or localhost with WebAssembly. The player uses WebCodecs for compatible AVC and loads a [local FFmpeg decoder](decoder-wasm/README.md) on demand for other supported inputs. No clip is uploaded. The worker reopens each file for matched YUV pictures, using an 8-bit 4:2:0 working representation. When reducing a long 1080p input it can average 3 × 3 blocks directly. Bicubic fitting handles any remaining size difference. The worker allows up to 20 minutes, and **Cancel** stops it. The [generated browser test](tests/ui/multiformat.cjs) exercises MOV, MP4 and WebM.

**Mac app** · The [Mac app](desktop/macos/README.md#matched-vmaf) uses native FFmpeg and FrameAlign. It keeps higher precision for supported planar YUV. The matcher uses small 8-bit signatures. Read the working format in each report before comparing it with a browser score. **Cadence → Size & luma** can change the target, crop and scaling kernel. Leave deinterlacing off and supply progressive files. See [picture preparation](PICTURE-QUALITY.md).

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

Install [FrameAlign](https://github.com/groovybits/framealign/tree/5500db7295924969867943cf361ec06108675d61) with Cargo. Use the [paired FFmpeg](https://github.com/groovybits/ffmpeg-phalign/tree/6a1047ff8f4dceaec238842520d7b53013d13b79) with the Rust-backed framealign filter, libvmaf and the 3H model, plus FFprobe and Python 3. See the [CLI requirements](https://github.com/groovybits/framealign/blob/5500db7295924969867943cf361ec06108675d61/README.md). Use a fresh output path.

```sh
framealign --vmaf -o quality.json reference.mp4 encode.mp4
```

Use the report only on success. The CLI validates the last FFmpeg progress block, actual output counts, metrics and input identities before publishing the file. A shell redirect can retain partial output after a failure.

## What the numbers mean

| Reading | Interpretation |
| --- | --- |
| VMAF NEG, v1 3H and legacy | Three model estimates over matched pairs. NEG limits credit for enhancement. 3H assumes a viewing distance of three picture heights. Compare like models. |
| PSNR Y, Cb and Cr | Pixel error in each plane, expressed as a ratio in dB. Higher is closer. |
| Float SSIM | Structural similarity. Higher is closer. |
| CAMBI source, encode and added | Compare banding in the two pictures and the full-reference estimate of added banding. Lower is better. |
| ADM, AIM, VIF and motion | Model inputs when available. Inspect these alongside the picture and the quality trace. |

Missing frames get no quality score. A high score can coexist with missing content. Neither a quality mean nor coverage alone establishes alignment accuracy. A digest identifies the file bytes and cannot certify the truth of a third-party report.

## Second-pass scoring experiment

The [replay test](tests/quality/REPLAY.md) takes the ordered pair IDs and source hashes from a completed report. It rereads both originals in display order. The decoders still read the pictures needed for prediction, but only the selected full-resolution pairs reach libvmaf. The test keeps two I420 picture buffers. A gap stays in the source map and contributes no score.

On the generated 16 against 15 control this recovered all 735 per-pair values and the pooled metrics at the precision written by native libvmaf. Offline Chrome then [replayed the same IDs](tests/quality/REPLAY.md#check-browser-decoding-with-the-same-picture-ids) and reproduced the 30 full-resolution picture hashes. The direct browser scorer independently chose the same 15 pairs. Across 10 measurements per pair, its largest absolute difference from the native scores was below 0.000013 on this one control. Preview thumbnails cannot stand in for the originals.

The [offline browser MP4 check](tests/browser-encode/README.md) separately tests a one-second generated H.264 and AAC file. It uses a writer tailored to that fixture. The browser’s **Encode to B** control currently makes a video-only H.264 copy.

## Reproduce the checks

Run from this checkout with the matching FrameAlign CLI on PATH. The generated test also needs stock FFmpeg with libx264. The browser test uses the Playwright setup from this repository and accepts the same three files as the app.

```sh
python3 -IB tests/quality/cli-vmaf.py
node tests/quality/native-vmaf.mjs
node tests/ui/vmaf.cjs reference.mp4 encode.mp4 quality.json
```

The CLI test generates a 16-frame master and removes frame 7, counting from zero. The expected result is 15 matching pairs, one reference gap and no candidate gaps. The negative tests also change just the H.264 transfer tag to PQ or HLG, keeping 8-bit pictures and the BT.709 matrix and primaries. Both deck orders must reject the tagged input without creating a report or changing the earlier one. These deliberately retagged SDR samples isolate the transfer check. The browser test exercises report identity, recall, layout, export and a simulated Mac message handler. Test the Swift job separately with the [Mac checks](desktop/macos/README.md).
