# Which pictures did we score?

A 1080i broadcast and a 720p stream can show the same event. First identify the same moment in both. Then decide how a viewer would see it. A thumbnail can answer the first question. A quality score needs the second decision recorded as well.

## Compare different picture sizes

Load the **Alpine Light** 360p reference in A and the 180p encode in B. Choose **Analyze** if automatic analysis is off. Check the wipe, then open **Analysis → VMAF**. Choose **VMAF options** if shown, then **Run VMAF**. Both original files have 192 frames. By default, the player fits B to A’s 640 × 360 display grid using bicubic scaling. The report shows the working size, model scores, matched frames and unpaired counts on each deck.

### Offline VMAF in the browser and Mac app

Scoring reads complete local files on request. The player matches reduced pictures, then rereads the original files to score only the ordered pairs. Unpaired pictures stay visible in the coverage report. Deck starts and analysis length do not trim VMAF inputs. Live sources are excluded.

Use progressive H.264 MP4 with even dimensions from 320 × 180 to 1920 × 1080, at most 30 fps, 8-bit 4:2:0 limited-range BT.709 SDR. The public Alpine downloads lack color tags. The player recognizes their exact file digests and labels the assumed range and color space. For other untagged files confirm those settings only when you know the source.

Each file must fit within 2,048 frames and 134,217,728 pixels across its frames at both source and working sizes. For example, a 640 × 360 working grid allows up to 582 frames per file if neither source is larger. At 1080p the limit is 64. The [scoring guide](NATIVE-VMAF.md) describes the supported profiles. Compare results at the same target size, model and viewing distance. Different sets of matched pictures can produce different averages.

### Mac picture controls

1. Use **Choose file** on both decks. Open **Cadence → Size & luma** and enable **Fit pictures for comparison**. This option needs Homebrew FFmpeg, FFprobe and Python 3.
2. Leave **Reference A** selected to use the cropped reference's display size, or enter an even width and height. Choose Bicubic, Bilinear or Lanczos. For interlaced sources select the field order first.
3. Leave **Read tags** selected for each deck unless you know the source range. If the tag is missing, choose **Full** or **Limited** explicitly. For example, a 10-bit source can use either range.
4. Enter any crop in source pixels, left, top, right, bottom. Choose **Compare clips**. Cadence shows each preparation, including the borders added to keep the shape. The pair CSV includes the same settings. Changing them invalidates affected results. Each B slot remembers its own crop and range for this session.

The Mac matches reduced previews. **Play** uses the original files. The browser has no native picture controls. The picture controls leave the original media unchanged. VMAF can fit different sizes but still requires progressive originals.

### Command line

Use a new directory for each run. For example, to fit an anamorphic master and a square-pixel encode to the same display grid, run this from the project root.

```sh
tools/framealign-lab --compare --picture reference --kernel lanczos --out run-02 master.mp4 delivery.mp4
```

To specify a target instead, use `--picture 1280x720`. Each deck has independent `--crop-a` or `--crop-b` margins such as `8,0,8,0` and `--range-a` or `--range-b` set to `auto`, `limited` or `full`. Combine with `--scan-a` or `--scan-b` if needed. Use `--dry-run` to inspect the plan without rendering or measuring levels.

The CLI counts the original Y samples before cropping, field processing or scaling. Look in `results.json` under `scan.a.working` and `scan.b.working` for the settings, warnings, rounding, filter and `source_luma` extrema and counts above or below the declared range. The CLI uses temporary lossless FFV1 pictures, checks their dimensions, depth and timestamps and retains the source map. With `--picture`, it also measures full-resolution differences on accepted pairs.

### Measure precision before conversion

Beta 12 adds [per-plane evidence](tools/precision_evidence.py) to the `--compare --picture` command above. In `results.json`, check these fields.

* `scan.a.working.source_precision` and `scan.b.working.source_precision` describe Y, Cb and Cr before cropping, scaling or range conversion. For 10-bit inputs they count each of the four possible low-bit patterns and estimate how many samples would change in a 10→8→10 conversion. The simulation rounds to nearest with ties up, clamps to storage limits and uses the declared range.
* `source_precision_comparison` flags possible 10→8 or 10→8→10 loss across the full sources. A flat plane can be inconclusive. Compression or dithering can hide a previous conversion. Expanding 8-bit codes cannot recover discarded detail.
* `picture_metrics` uses the ordered `alignment.pairs` map to replay only accepted pictures at the prepared resolution. It keeps the greater bit depth and denser chroma sampling. In mixed-depth pairs it shifts limited 8-bit codes left two bits. Where chroma layouts differ, it expands the coarser planes with nearest-neighbor sampling. Replay adds no rounding or dithering. Each plane reports squared error, mean squared error and PSNR at a peak of 255 or 1023. An exact plane has `exact: true` and null PSNR. No accepted pairs means no plane scores. These CLI measurements are independent of the 8-bit player VMAF profile.

The [precision checks](tests/broadcast/precision_cli.py) cover 8/8, 10/10, 8/10 and 10/8 in 4:2:0, 4:2:2 and 4:4:4. They also check a change in chroma sampling, omitted pictures, exact source clocks and uncertainty about prior conversion. To reproduce them, run the first command below. The second command checks the Mac player with both original public Alpine Light downloads.

```sh
python3 -IB tests/broadcast/precision_cli.py
python3 -IB desktop/macos/tests/picture/score.py --app desktop/macos/build/VideoBench.app --reference deck-360.mp4 --encode deck-180.mp4
```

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

## Locate picture defects

Start with **Picture → Preview measurements → Intervals**. Select a near-black or still run to visit the corresponding moment. Check whether the same symptom appears on both decks, only on the reference (A) or only on the encode (B). An unpaired picture has no counterpart to check. A B-only mark is a reason to inspect the encode. Different edits or decoding can cause it too.

* Near black means at least 98% of the preview pixels have all three RGB channels at 16 or lower. Stillness needs half a second of adjacent samples with mean absolute change at most one code per channel. A gap restarts the clock. Static content can trigger this test.
* The signal CSV preserves each deck in capture order. Use `pair` and the `near_black_` and `still_` run, scope and deck columns to locate each interval. A short history stays separate from a clean interval. FFmpeg can mark the start of a freeze retrospectively, while the preview marks when it meets the threshold.
* For source detail, run `tools/framealign-lab --compare --picture reference --out check-01 master.mov encode.mp4`. Read `results.json`. In `scan.a` and `scan.b`, `working.source_precision.timeline` follows the original decoded pictures, including unmatched heads and tails. Join each prepared picture by its `source` index. Two fields can share the same original measurement.
* Inspect `planes.y`, `cb` and `cr` for range excursions and precision clues. `blockiness` samples 32 × 32 luma tiles for stronger edges at eight-pixel seams. Divide each affected count by `sampled_tiles` for the fraction of tiles flagged. Zero sampled tiles means unavailable. Content edges and unsampled regions limit this estimate. FFmpeg’s `blockdetect` reports a separate measurement.
* `picture_metrics.source_events` follows the accepted pair list. In the level and blockiness traces, `A`, `B`, `=` and `.` mean A only, B only, both and neither. Precision flags `D` and `G` indicate possible 10→8 and 10→8→10 changes. A grid alone cannot prove a conversion.
* `picture_metrics.motion.trace` examines three neighboring aligned pictures at a time. `D` marks reduced moving-edge contrast, `T` a trailing residual and `*` both. Consult the legend for gaps, endpoints, timing problems, widespread changes and weak evidence. Sparse luma probes can miss a defect. They have no effect on pairing or PSNR.

**Banding** · Choose **Run VMAF** on supported completed clips and inspect source, encode and added CAMBI together. The [generated ramp check](tests/ui/cambi.cjs) used 15 matched pictures and left one gap. All four newly stepped ramps showed added banding. The eleven remaining pairs, including banding inherited from the source, showed zero added banding. All 45 readings agreed with native replay to within 0.000001. This is one controlled example.

Reproduce the checks with generated data from the repository root. The CAMBI check needs Playwright, an H.264-capable Chromium and the [native scorer](NATIVE-VMAF.md).

```sh
node tests/quality/preview-intervals.mjs
node tests/ui/cambi.cjs
python3 -IB tests/broadcast/precision_cli.py
python3 -IB tests/broadcast/motion_evidence.py
```

## Review frame rate changes and gaps

Compare a short excerpt on both decks. Open **Cadence** and choose **Review repeats**. Expand **Reused samples** to see which pictures appear more than once. Sample numbers start at 1 in the selected excerpt. If A has 48 samples and the review links them to 60 on B, the 12 extra uses can explain why a conversion has more pictures on B. Check the pictures around any remaining gaps.

The optional pass compares the retained previews locally. It requires at least one matched pair and two steady clocks with a faster-to-slower rate ratio of 1.04 to 4.01. Use 4 to 300 samples within 60 seconds on each deck. For 24 and 30 fps, try two seconds. Missed callbacks, field processing and uneven sample timing can prevent review. The map describes the selected samples. It cannot prove that the original file lost pictures.

A repeated picture would get more weight if each use counted toward the average. Review links stay out of scores, including VMAF. Playback, gap navigation and the exported cadence CSV continue to use one-to-one matches.

### Review a file conversion from the command line

Use the [comparison CLI](tools/framealign-lab) when you need to tell a picture match from a timestamp coincidence. For example, a recording at 30 fps has six more display positions per second than one at 24 fps. An extra position can be consistent with the rate change even when both files are intact.

```sh
tools/framealign-lab --compare --timing exact --out exact-run reference.mp4 encode.mp4
tools/framealign-lab --compare --timing nearest --tolerance 1/60 --out near-run reference.mp4 encode.mp4
```

**Exact** compares presentation times as rational seconds. **Nearest** selects the closest B timestamp within your tolerance for each A picture. A tie goes to the earlier timestamp. If B starts 120 ms late, add `--b-offset 0.120`. This subtracts the delay from B for the timing review only. For a negative value use `--b-offset=-0.120`. Both original clocks are preserved. Add `--picture reference` for matched plane measurements when the inputs meet the picture requirements.

In `results.json`, read `timeline_review` alongside `alignment.pairs`.

* `positions` lists each A picture, the accepted B index and the time-based B selection. It reports their offsets from A separately. Selecting one B position again increases `reuse_count`. Only the verified alignment list contributes to PSNR. Timestamp proximity alone cannot establish picture identity.
* `a` and `b` each include rate runs, decoder repeat flags, unpaired ranges and clock gaps. A clock gap means a declared duration ends before the next picture starts. The report keeps residuals up to one tick and 1% of the interval separate because timestamp rounding can cause them. Longer overlaps are clipped at the next picture. Clock evidence cannot identify the cause of a gap.
* `expected_rate_omission` identifies extra positions between two accepted anchors at stable, different rates. The label requires adjacent anchors on the slower deck, known durations, consistent timing and no decoder repeat flags. The picture remains unpaired. Unpaired ranges exclude their end index. Rate runs include both endpoints.
* `elapsed` counts the display time of accepted pictures once. `shared_elapsed` reports how long both members of accepted pairs were on screen together over the common span. Missing durations leave elapsed coverage unknown. `measurement` records the PSNR peak where applicable. Model and enhancement gain are null because these commands run no VMAF model.

The clock fixtures cover 24 and 30 fps in both directions, changing rates, repeated positions, gaps, missing durations and 90 kHz timestamp rounding. The generated CLI checks preserve eight matched plane measurements with positive and negative offsets and all 16 field moments of a 60000/1001 fps output.

```sh
python3 -IB tests/broadcast/test_timeline_review.py
python3 -IB tests/broadcast/test_timeline_cli.py
```

### Count repeated pictures without changing scores

With a local FrameAlign build that lists `--rate-map` in its help, add an optional second pass. FrameAlign 0.8.0 includes this option. The default comparison is unchanged.

```sh
tools/framealign-lab --compare --rate-map --out rate-run reference.mp4 encode.mp4
```

In `rate-run/results.json`, keep **alignment** for the original one-to-one matches. **rate_review** contains the separate picture map from file recovery. Each link lists the zero-based A and B picture IDs and their hash distance. Read **left** for A and **right** for B.

- **covered** counts distinct pictures. **reused** lists each reused ID and the number of times it appears. **extra_uses** counts the appearances after the first.
- **gaps** keeps unmapped IDs and the reason given by the matcher. Coverage alone cannot verify that a conversion is correct.
- For example, 48 source pictures may produce 60 links after conversion from 24 to 30 fps. Averaging over all 60 links would give some source pictures extra weight. The review is excluded from scoring, so the original PSNR, timing review and paired coverage remain comparable. No VMAF job runs here.

### Check the Mac pair list from the CLI

The default CLI comparison uses the installed FrameAlign defaults with SADD. On the two public Alpine Light files it accepted zero pairs even though all 192 timestamps agreed. For the same options used by native **scaled** VMAF, select `--match-profile scaled-vmaf`. This reuses the existing mean64, file recovery, regional recovery and SADD settings. It does not start VMAF. Use the same source files and picture preparation for the comparison.

```sh
tools/framealign-lab --compare --picture reference --range-a limited --range-b limited \
  --match-profile scaled-vmaf --timing nearest --tolerance 1/60 \
  --out alpine-timing deck-360.mp4 deck-180.mp4
```

This run reproduced all 138 Mac pair IDs and distances. The accepted pictures covered 5.75 of the eight seconds. All 192 timestamps still lined up. The 54 unpaired pictures remained excluded from PSNR. The separate browser matcher can select a different list. See [replaying that list on the same source files](NATIVE-VMAF.md#compare-the-same-frames).

## Compare interlaced and progressive video

On **Mac 11.3 and later** load the recordings with **Choose file**, then open **Cadence → Deinterlace**. On an interlaced deck choose **Top first** or **Bottom first** according to capture order. **One per frame** keeps the first field's moment at the input frame rate. **One per field** shows consecutive moments, for example 25 to 50 or 30000/1001 to 60000/1001 pictures per second. Leave a progressive deck on **Off**. Select **Compare clips** or **Inspect**. **Play** still plays the original files. The hosted browser player has no native field reader.

Step a pair and read the retained field and presentation timestamp (PTS) in Cadence. Multiply source PTS by the time base to get the source frame time in seconds. Both fields of a frame share that PTS. Their output times differ. On the Mac the source clock belongs to the selected movie, including a temporary TS stream copy. In the pair CSV, source indices start at zero. With both field controls and picture fitting off the original CSV columns stay unchanged.

For a full-resolution comparison of two local files use Python 3, FrameAlign, FFprobe and stock FFmpeg with BWDIF and FFV1. This example compares a top-first TS with an existing progressive MP4. Use a new output folder.

```sh
tools/framealign-lab --compare --scan-a tff-field --scan-b off --out run-01 master.ts delivery.mp4
```

Each deck accepts `off`, `tff-frame`, `bff-frame`, `tff-field` or `bff-field`. Add `--dry-run` to check the plan first. Use self-contained local MP4, MOV, NUT, MXF starting with a header partition pack or 188-byte TS with one video stream. For a multiplex, select a program on the Mac or extract it first. The CLI makes temporary lossless pictures only for active inputs. The matcher still uses signatures. In `run-01/results.json`, each pair in `alignment.pairs` indexes `scan.a.pictures` and `scan.b.pictures` from zero. These tables include rejected pictures, exact presentation times, the input PTS and which field supplied the retained lines. A mismatch between declared and requested order sets `override`.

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

## Historical checks with Beta 8.1

The table records the earlier native builds. See the [broadcast matrix](tests/broadcast/BROADCAST.md) for more recent format checks.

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
