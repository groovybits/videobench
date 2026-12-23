# Inspect matched picture quality

Beta 9 connects [FrameAlign](https://github.com/groovybits/framealign/tree/4e2121c8ce5e71eccfbe36e872fe5d29d77b09d6) to GroovyVideoBench. Beta 8.1 and the published Beta 8 CLI predate this feature.

VMAF is an on-demand check for completed files only. Live playback, monitoring and feed switching stay independent of scoring.

## Try it

1. Choose the reference in A and the compressed version in B. Use the file pickers in the [Mac build](desktop/macos/README.md). Open **VMAF** in the Analysis header and choose **Run VMAF**.
2. In the browser, use **Open quality.json** with a local CLI report instead. Both file hashes must match the selected files in order. With both decks empty you can read a report alone. The panel labels it unverified. The web player does not upload the clips or run native FFmpeg.
3. Check the counts above the three model scores. Move the cursor through the scored pairs. A dark orange stripe marks an unmatched reference frame. Breaks in the line mark jumps in either input. Use **Worst pair** on a quality metric to inspect an extreme, then save the per-pair CSV or the original JSON. Keep the JSON with the source files for later.

The native report covers both whole files, regardless of the preview starts or length. Use two trusted, self-contained local MP4s, each with 1–64 progressive 1920×1080 frames, at most 30 fps, 8-bit 4:2:0, tagged limited-range BT.709 SDR, up to 256 MiB. Prepare excerpts separately. A browser preview can play media outside that profile. A different size, interlaced material, HDR, high bit depth or missing tags need explicit preparation. See [picture preparation](PICTURE-QUALITY.md).

## Generate a report

Build the linked CLI with Cargo. Use the [paired FFmpeg](https://github.com/groovybits/ffmpeg-phalign/tree/b3ebbab47f0c412bb9d933e02752f2322a950082) with the Rust-backed framealign filter, libvmaf and the 3H model, plus FFprobe and Python 3. See the [CLI requirements](https://github.com/groovybits/framealign/blob/4e2121c8ce5e71eccfbe36e872fe5d29d77b09d6/README.md). Use a fresh output path.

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

On the generated 16 against 15 control this recovered all 735 per-pair values and the pooled metrics at the precision written by native libvmaf. Offline Chrome then [replayed the same IDs](tests/quality/REPLAY.md#check-browser-decoding-with-the-same-picture-ids) and reproduced the 30 full-resolution picture hashes. The browser scorer still needs a separate check against the native metrics. Preview thumbnails cannot stand in for the originals.

The [offline browser MP4 check](tests/browser-encode/README.md) separately tests a one-second generated H.264 and AAC file. It uses a writer tailored to that fixture. The released browser prepares encode recipes and reads reports.

## Reproduce the checks

Run from this checkout with the development CLI on PATH. The generated test also needs stock FFmpeg with libx264. The browser test uses the Playwright setup from this repository and accepts the same three files as the app.

```sh
python3 -IB tests/quality/cli-vmaf.py
node tests/quality/native-vmaf.mjs
node tests/ui/vmaf.cjs reference.mp4 encode.mp4 quality.json
```

The CLI test generates a 16-frame master and removes frame 7, counting from zero. The expected result is 15 matching pairs, one reference gap and no candidate gaps. The negative tests also change just the H.264 transfer tag to PQ or HLG, keeping 8-bit pictures and the BT.709 matrix and primaries. Both deck orders must reject the tagged input without creating a report or changing the earlier one. These deliberately retagged SDR samples isolate the transfer check. The browser test exercises report identity, recall, layout, export and a simulated Mac message handler. Test the Swift job separately with the [Mac checks](desktop/macos/README.md).
