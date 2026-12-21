# Read the instruments

Open [VideoBench](https://ensomnia.net/lab/videobench/) and choose **Metrics**. Press **Sample with CAMBI** under **Quality tests**. The three CAMBI plots separate source banding, encode banding and the full-reference added-banding measurement. Lower values indicate less banding. Select **Worst** to jump to the largest added-banding value. For individual stream clocks and defects choose **Sample signals**. Both examples are real FFmpeg outputs from a synthetic 24 fps test pattern. They are independent of the picture on the monitor.

## Independent decks

Choose **Inspect separately** for unrelated footage. A comparison that finds no pairs also opens this view. Select **A** or **B** to change the picture, clock, waveform, vectorscope and four preview traces. Mean RGB, near-black percentage, still duration and sample intervals describe the active deck. **Save signals** writes one row per captured sample of each loaded deck. Filter by `deck` and use `time_us` for the position in that source. Sample numbers restart at 1 per deck. Equal sample numbers on different decks imply no correspondence.

**Start A** and **Start B** select local browser excerpts only. Imported FFmpeg reports have their own time bases and do not follow those controls. A saved preview CSV is separate from the native `signals.json` import.

## Perceptual activity

Compare successive pictures **within each deck**. Try the demo, scrub to a peak, then switch off **Whole** to isolate **Peak 3×3**. The latter shows the largest change among usable regions. A ticker can move in one region while most of the picture stays still. Each trace counts changed bits in a 64-bit mean hash. Four changed bits give 6.25% regardless of the clip. This percentage measures hash distance. It cannot tell you what percentage of pixels moved.

**Detail ×8** expands the first eight bits on the graph. Readouts and exports retain the actual measurement. The first sample, an unusable hash, a reported missing presentation or a clock discontinuity can leave a gap. An isolated interval over 1.5 times the largest adjacent positive interval is treated conservatively. A real rate transition can also produce unusual spacing. Use the original clock and check the native decode.

Browser quiet runs require at least 250 ms of unchanged valid hashes across the whole picture and all nine tiles with little RGB change. Small motions can still escape detection. Review quiet passages alongside stills, cadence and native freeze detection before calling a fault.

Export the activity panel to keep the individual sample clocks, counts, percentages and gap indicators, including unpaired samples. The usual pair report still describes accepted pairs. The [offline motion test](tests/matcher/ACTIVITY.md) shows what the regional measurement can pick up.

Native `signals.json` v2 adds two traces to each deck, for 18 per source. Open an older v1 report to see the original metrics without invented activity values. A native decode uses scaled luma from the original file. The browser uses RGB previews and the pictures actually presented. Sampling, scaling and color conversion can change the measurements. Compare events by timestamp, allowing for the selected excerpt.

## Three timelines

| Instrument | Time base | What to do |
|---|---|---|
| Preview signals | Browser samples, starting at 1 | Scrub a paired column to move the monitor. Shaded columns preserve unpaired samples. A is solid and B is dashed. |
| Quality tests | Verified FFmpeg pairs in report order, starting at 0 | Open `quality.json`. Compare VMAF, Y/Cb/Cr PSNR, float SSIM and CAMBI where present. Use `alignment.log` to recover the original frame numbers. |
| Individual streams | Each file’s own decoded frames, starting at 0 | Open `signals.json`. Scrub A and B independently. Inspect the original presentation timestamp and elapsed milliseconds. |

Preview RGB PSNR and mean RGB changes use scaled pictures. Near-black and still-run plots highlight candidates. The cadence plot measures browser presentation intervals and can reflect a missed callback. A seek preview uses approximate times. Check the full decode before classifying a fault. Neither the imported file name nor a matching row count proves that a report belongs to the loaded clips.

## Inspect original pictures

Use the [offline container](HOME.md#offline-analysis) to produce both reports, or run from the source folder with Python 3.11 or later, FFmpeg and ffprobe. Use two trusted, local, self-contained MP4 or MOV files. Run in a clean directory or choose a new output file.

```sh
python3 tools/inspect_video.py reference.mp4 encode.mp4 > signals.json
```

The script reads the first video track of each file independently. It accepts planar YUV, up to 256 MiB per file and 8,294,400 pixels per picture, with no dimension over 3,840. It reads one additional picture to flag truncation after 2,048 rows. The report is capped at 4 MiB. The separate quality command in the player uses the Rust-backed FFmpeg build and has a smaller total pixel budget.

* **Black and frozen video.** `blackdetect` uses a 98% picture threshold and 0.1 pixel threshold. `blackframe` separately counts pixels below code 32 in the 8-bit copy. `freezedetect` uses a 0.001 noise threshold for at least half a second. A freeze is marked retroactively from its start. Program stills and fades can look intentional or accidental.
* **Blockiness.** FFmpeg `blockdetect` measures visible block artifacts on an 8-bit 4:2:0 copy. It does not expose the codec’s partition decisions or count encoded macroblocks. Missing measurements leave gaps.
* **Color and precision.** `signalstats` runs before the 8-bit conversion. Y, U and V levels and frame differences can reveal changes in brightness, color or motion. Check pixel format, range, transfer and primaries. Active bits describe the code values in a picture. A low count in a flat field does not prove a conversion. A 10-bit reference and 8-bit delivery establish a difference in decoded formats, but cannot identify the step where it occurred.
* **Frame timing.** The instrument plots PTS spacing, the reciprocal rate in fps for positive intervals and signed deviation from nominal spacing. The readout estimates fps from median positive spacing and counts intervals differing by over 20%. A rate switch, a large gap and variable-rate capture can all trigger it. Use the alignment map to distinguish missing content from a timing change.

## Reproduce the examples

With a full FFmpeg and `ffmpeg-phalign` on PATH, run `node tools/example-reports.mjs`. It generates 48 H.264 pictures, removes zero-based position 15, then checks the exact 47-pair map and both native reports. Add `--write` only to refresh the bundled numeric sample. The trace tests are [preview](tests/quality/preview.mjs), [report parsing](tests/quality/graphs.mjs), [FFmpeg signals](tests/quality/inspect_video.py), [quality switches](tests/quality/check.mjs) and [browser interaction](tests/ui/meters.cjs).
