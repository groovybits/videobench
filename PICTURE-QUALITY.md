# Which pictures did we score?

A 1080i broadcast and a 720p stream can show the same event. First identify the same moment in both. Then decide how a viewer would see it. A thumbnail can answer the first question. A quality score needs the second decision recorded as well.

## Compare different picture sizes

For the 640 × 360 and 320 × 180 demo pair, choose **Compare clips** to find matching moments. **Run VMAF** checks both complete original files. The current [scoring profile](NATIVE-VMAF.md) requires two progressive 1920 × 1080 inputs with up to 64 frames each. Changing the deck interval or fitting the previews leaves that requirement in place.

### Mac development build 11.4

1. Use **Choose file** on both decks. Open **Cadence → Size & luma** and enable **Fit pictures for comparison**. This option needs Homebrew FFmpeg, FFprobe and Python 3.
2. Leave **Reference A** selected to use the cropped reference's display size, or enter an even width and height. Choose Bicubic, Bilinear or Lanczos. For interlaced sources select the field order first.
3. Leave **Read tags** selected for each deck unless you know the source range. If the tag is missing, choose **Full** or **Limited** explicitly. For example, a 10-bit source can use either range.
4. Enter any crop in source pixels, left, top, right, bottom. Choose **Compare clips**. Cadence shows each preparation, including the borders added to keep the shape. The pair CSV includes the same settings. Changing them invalidates affected results. Each B slot remembers its own crop and range for this session.

The Mac matches reduced previews. **Play** uses the original files. The browser has no native picture controls. The picture controls leave the original media unchanged. They do not enable VMAF on resized or deinterlaced files.

### Command line

Use a new directory for each run. For example, to fit an anamorphic master and a square-pixel encode to the same display grid, run this from the project root.

```sh
tools/framealign-lab --compare --picture reference --kernel lanczos --out run-02 master.mp4 delivery.mp4
```

To specify a target instead, use `--picture 1280x720`. Each deck has independent `--crop-a` or `--crop-b` margins such as `8,0,8,0` and `--range-a` or `--range-b` set to `auto`, `limited` or `full`. Combine with `--scan-a` or `--scan-b` if needed. Use `--dry-run` to inspect the plan without rendering or measuring levels.

The CLI counts the original Y samples before cropping, field processing or scaling. Look in `results.json` under `scan.a.working` and `scan.b.working` for the settings, warnings, rounding, filter and `source_luma` extrema and counts above or below the declared range. The CLI uses temporary lossless FFV1 pictures, checks their dimensions, depth and timestamps and retains the source map. It reports alignment only.

### How the picture is prepared

* Apply any field processing first. Crop with even margins in coded pixels. Multiply the remaining width by the sample aspect ratio to obtain the reference display width. Missing aspect information is flagged and treated as square pixels. Fit each image inside the target, rounding to the nearest even size with ties up. Center with even offsets for chroma. Put any extra border on the right or bottom. Target sides must be even and between 32 and 4096 pixels, with at most 8,294,400 pixels and a maximum aspect ratio of 4:1 in either direction.
* Map full-range Y once from 0–255 to 16–235 or from 0–1023 to 64–940, rounding to the nearest code. Keep limited-range codes unchanged before scaling. Resampling can change individual values. Never stretch a picture according to its observed minimum or maximum.
* Keep the source depth and chroma layout in the working file. Read matrix, primaries and transfer separately. Unknown tags carry warnings. Decline known non-BT.709 values, including PQ and HLG, until a suitable conversion has been specified. A range change alone cannot convert HDR to SDR.

The generated [pixel checks](tests/broadcast/picture_pixels.py) cover 12 combinations of bit depth, range and 4:2:0, 4:2:2 or 4:4:4. They check every Y code before and after a pass without resizing. An 8-bit full-range H.264 decoder can return a legacy `yuvj` format. Converting that format after mapping range can compress levels twice. The planner removes the legacy format first while keeping full-range values.

```sh
python3 -IB tests/broadcast/luma_evidence.py
python3 -IB tests/broadcast/picture_pixels.py
python3 -IB tests/broadcast/picture_cli.py
(cd desktop/macos && sh tests/picture/check.sh)
# After building the Mac app
python3 -IB desktop/macos/tests/picture/compare.py
```

## Compare interlaced and progressive video

On **Mac 11.3 and later** load the recordings with **Choose file**, then open **Cadence → Deinterlace**. On an interlaced deck choose **Top first** or **Bottom first** according to capture order. **One per frame** keeps the first field's moment at the input frame rate. **One per field** shows consecutive moments, for example 25 to 50 or 30000/1001 to 60000/1001 pictures per second. Leave a progressive deck on **Off**. Select **Compare clips** or **Inspect**. **Play** still plays the original files. The hosted browser player has no native field reader.

Step a pair and read the retained field and presentation timestamp (PTS) in Cadence. Multiply source PTS by the time base to get the source frame time in seconds. Both fields of a frame share that PTS. Their output times differ. On the Mac the source clock belongs to the selected movie, including a temporary TS stream copy. In the pair CSV, source indices start at zero. With both field controls and picture fitting off the original CSV columns stay unchanged.

For a full-resolution comparison of two local files use Python 3, FrameAlign, FFprobe and stock FFmpeg with BWDIF and FFV1. This example compares a top-first TS with an existing progressive MP4. Use a new output folder.

```sh
tools/framealign-lab --compare --scan-a tff-field --scan-b off --out run-01 master.ts delivery.mp4
```

Each deck accepts `off`, `tff-frame`, `bff-frame`, `tff-field` or `bff-field`. Add `--dry-run` to check the plan first. Use self-contained local MP4, MOV, NUT or 188-byte TS with one video stream. For a multiplex, select a program on the Mac or extract it first. The CLI makes temporary lossless pictures only for active inputs. The matcher still uses signatures. In `run-01/results.json`, each pair in `alignment.pairs` indexes `scan.a.pictures` and `scan.b.pictures` from zero. These tables include rejected pictures, exact presentation times, the input PTS and which field supplied the retained lines. A mismatch between declared and requested order sets `override`.

Progressive inputs bypass BWDIF. Separate mixed scan or mixed order material first. Repeated-field flags require a separate telecine check. There is no automatic inverse telecine or detection of burned-in cadence. A field-rate run stops if the source clock breaks. Frame-rate mode preserves the gap. Keep VMAF on original progressive files that meet the [scoring profile](NATIVE-VMAF.md). Derived field comparisons report no VMAF score.

For field comparisons the Mac uses one FFmpeg preview conversion on both inputs. In a generated comparison, mixing an FFmpeg field preview with a system-rendered progressive preview left all 40 pictures unpaired. Using the same renderer restored all 40 with the original matcher. The [WebKit check](desktop/macos/tests/fields/compare.py) accepted the 40 expected pairs at each rate in both deck orders. It verifies the progressive timestamps against FFprobe. At 60000/1001 fps a progressive MP4 using a 90 kHz clock alternates 1502 and 1501 ticks. A derived field can lie exactly between two ticks.

On the same 50p MP4 example the native CLI accepted 34 of the 40 expected pairs. The player builds signatures from rendered previews. The CLI reads decoded files with `--sadd`. Their coverage can differ even when the clocks agree. With both decks off and picture fitting disabled, the default decoder stays in use.

### Reproduce the field checks

```sh
python3 -IB tests/broadcast/field_cli.py
python3 -IB tests/broadcast/field_encode.py
(cd desktop/macos && sh tests/fields/check.sh)
```

The [generated moving edge](tests/broadcast/field_cli.py) checks 240 retained fields and exact timestamps at two rates, including deliberately reversed tags. The [Mac check](desktop/macos/tests/fields/main.swift) covers 216 output pictures, a cut beginning on the second field and an 80 ms interval. These are preparation checks.

The [encode comparison](tests/broadcast/field_encode.py) uses a short generated top-first H.264 transport stream. Each cell counts accepted pairs out of 60 expected after deinterlacing. Both orders gave the same counts on the tested build. Every accepted pair had the correct index. All streams delivered all 60 timestamps.

| Progressive rate | Lossless FFV1 | H.264 CRF 24 |
| --- | ---: | ---: |
| 50 | 60/60 | 58/60 |
| 60000/1001 | 60/60 | 39/60 |

The missing matches appeared with compression. Two short examples cannot establish the effect of frame rate or predict accuracy on other material.

## What Beta 8.1 does

The player update keeps the Beta 8 native tools. These are separate paths.

| Path | What works | Where to take care |
| --- | --- | --- |
| Standalone FrameAlign | With `--sadd`, the [decoder](https://github.com/groovybits/framealign/blob/1102fe8d54f566ca561d9726872af10450d6786f/decode.rs#L85-L102) makes small 8-bit signatures from different sizes and depths. Use `--left-range full --right-range limited` when those are the known input ranges. | Range overrides describe the samples. A wrong override changes the measurements. Regional recovery requires equal dimensions, limited 8-bit 4:2:0 and no range overrides. |
| Patched FFmpeg, `framealign` | The [adapter](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/vf_framealign.c#L460) calls Rust in process. Ordinary matching keeps separate output dimensions. | Both pads use 8-bit 4:2:0. Full range is rejected. FFmpeg can silently reduce depth upstream. Use `-noauto_conversion_filters` to expose that step. Match sizes explicitly before regional recovery or VMAF. |
| Patched FFmpeg, `phalign` | The [native C filter](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/vf_phalign.c#L94) supports more formats. Two compatible 10-bit sources can keep 10-bit outputs. | It uses the upper eight bits for its comparisons. `sadd=1` adds color evidence. It has its own matching rules. |
| [Native quality recipe](tools/native/run.sh) | The VMAF profile checks tagged 1920×1080 progressive SDR BT.709, limited-range 8-bit 4:2:0 up to 30 fps. Reports include NEG, v1 and legacy VMAF, Y/Cb/Cr PSNR, SSIM and source, encode and added CAMBI. | This preset checks its inputs. It does not automatically turn arbitrary media into that profile. The browser preview cannot establish source precision or replace the native measurements. |

## Reproduce the format checks

Use Python 3, stock FFmpeg and FFprobe with FFV1, and the [Beta 8 native pair](RELEASE.md#recover-pairs-in-completed-files) with libvmaf. Run from the repository root. Pass executable paths with `--ffmpeg`, `--ffprobe`, `--framealign` and `--patched` as needed.

```sh
python3 -IB tests/broadcast/working_picture.py
```

The [probe](tests/broadcast/working_picture.py) generates its own short clips in temporary storage. On the checked build the CLI matched 12 positions across 160×90 full-range 10-bit and 320×180 limited-range 8-bit sources. Correct range metadata and an explicit declaration agreed. An intentionally wrong range changed the luma differences.

In a strict FFmpeg graph the unsupported depth failed before scoring. An explicit scale, range conversion and 8-bit conversion let all 12 pairs reach libvmaf. Those rows describe the prepared 8-bit pictures. This is a format check, with no claim about viewing quality or field alignment accuracy.

Stock FFmpeg also turned ten 25 fps interlaced frames into twenty 50p pictures with the expected timestamps for each field order. This check can skip when stock filters are unavailable. The tested minimal patched binary lacks BWDIF. The separate [field review command](lab/videobench/filters.js) needs an FFmpeg build with that filter.

## Release checklist

These are planned checks. Retain the input samples, presentation timestamps and metadata alongside each derived picture. Keep the current regression set fixed.

| Milestone | Deliverable | How to check it |
| --- | --- | --- |
| 9.1 | Separate planned matches, progress and completed output. | Stop before and during delivery in either input order. Keep partial files out of completed results and cache entries. |
| 10 | Save both input descriptions, crop, sample aspect ratio, field order, transfer, range, working size, resampler, depth, model, gain settings and exact commands. | Round-trip a GUI run through a CLI manifest with per-stage progress, versioned outputs and an explicit unsupported state. Invalidate results if preparation changes. |
| 12.1 | Independent scan controls for each input. Keep progressive pictures unchanged. For genuine interlace offer top or bottom field first, off, one output per frame or one per field. Handle telecine separately. | Verify 25i to 50p and 30000/1001 interlaced frames/s to 60000/1001 progressive pictures/s, wrong flags, mixed scans and residual combing. Trace each field to its source PTS. Test a suitable high-rate scoring profile or decline the score. |
| 12.2 | Compare at reference display size or an explicit target. Record crop, borders, aspect ratio, kernel and rounding. Map full or limited luma correctly on each input. Handle matrix, primaries, transfer and HDR separately. | Check 8-bit limited Y 16–235, 10-bit 64–940, full 0–255 and 0–1023, ramps, clipping and missing tags. Preserve original out-of-range counts. Flag uncertain interpretation. Never adjust brightness to improve a score. |
| 12.3 | Use reduced copies for matching and apply the map to high-depth originals for grading. Declare a common supported working depth and chroma format, with any rounding or dithering explicit. | Test 8/8, 10/10 and both mixed orders in 4:2:0, 4:2:2 and 4:4:4. Verify low bits survive a no-op. Measure possible 10→8 and 10→8→10 loss per plane before processing. Flag inconclusive evidence. Expanded samples cannot restore lost information. |
| 12.4 | Offer exact timing and nearest-time review on a shared clock. Report rate changes, expected omissions, reuse and true gaps separately. | Check variable rates and repeated frames. Do not synthesize pictures or let repeats inflate coverage. Exclude unverified pairs from scores. Show elapsed coverage, metric model and gain settings. |
| 12.5 | Compare local blockiness and affected area, banding, smeared motion or trails, black and frozen runs, precision and level excursions. | Include unmatched heads and tails in per-stream checks. Distinguish source defects from newly introduced ones and localize them on the map. |
| 13 | Join independent cut evidence to existing scene signatures. Include recurring cadence, per-scene quality and added banding, thresholds and exclusions. | Make text, HTML, CSV and JSON agree on measured coverage and pass, review, fail or incomplete. Successful execution alone cannot certify quality. |
| 15 and RC1 | Check native, Homebrew and container tool lists and reproduce the same plans through the CLI, Mac and web-assisted workflow. | Exercise missing filters and models, denied conversions and incomplete runs. Retain original inputs and clear limitations with each export. |

[FFmpeg BWDIF](https://ffmpeg.org/ffmpeg-filters.html#bwdif) offers field or frame output. [Field matching](https://ffmpeg.org/ffmpeg-filters.html#fieldmatch) addresses telecine. [Netflix’s VMAF guidance](https://github.com/Netflix/vmaf/blob/master/resource/doc/faq.md) explains why display resolution and viewing distance matter.

[Roadmap](ROADMAP.md) · [Experiments](EXPERIMENTS.md)
