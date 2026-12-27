# Read the instruments

Open [VideoBench](https://ensomnia.net/lab/videobench/). Choose **Quality** to import `quality.json`. The three CAMBI plots separate source banding, encode banding and the full-reference added-banding measurement. Select **Worst** to inspect the largest added-banding value. Open **Media analysis** for individual stream clocks, macroblocking and other defects from `signals.json`. Imported reports have their own timelines.

## Frame rates and gaps

**Cadence** gives each paired picture a shared column. A short horizontal line marks the missing partner of an unpaired sample. Choose **Gap ›** to stop playback and inspect that picture between its neighbors on the same deck. Select **Before** or **After** to see a verified pair. Scrub inside a multi-picture gap to inspect the other unpaired samples. The CSV uses one-based sample numbers, original timestamps in microseconds and blank fields for missing partners.

A conversion is a candidate when the clocks are regular, enough pictures match across similar durations and their sample counts change. Timing warnings suppress the verdict. The browser can miss presentations, and a matching failure can also leave a gap. Neither proves a source frame was lost. Full-resolution **Media analysis** compares decoded rates without assigning partners.

In the [24 to 30 fps test](tests/ui/conversion.cjs), 48 input pictures became 60. The browser accepted 36 pairs in either direction. All 36 agreed with hashes of the decoded frames before the second encode. There were 12 gap ranges, each containing one unpaired picture on the 24 fps side and two on the 30 fps side. The test demonstrates 75% coverage of the 48 distinct original pictures. It is a generated two-second example. The missing pairs remain open for alignment research.

## Relative audio timing

**Test Tapes → Quick test card → Run reel** generates two mono test tones at 400 Hz and 600 Hz with the same changing level pattern. The speaker and the meter use the same samples. **Audio** graphs both channels automatically and **A/V sync** shows the measured change. B skips a picture at 8 fps and keeps its sound continuous, so its sound falls 125 ms behind its pictures. Gaps in the graph identify windows where the timing test abstains.

For your own videos, inspect or compare clips and select **Measure A** or **Measure B** under **Audio**. The browser renders the selected interval silently in real time. Leave **Analysis length** empty to scan each local file from its start point to the end. Read the first two rendered channels, sample peak, RMS, quiet time, full-scale sample count and normalized L/R correlation. The render rate can differ from the encoded rate. Peak and RMS have different meanings from true peak and integrated loudness. Use the FFmpeg loudness command for those measures.

**A/V sync** plots video time B minus A on accepted pairs. For relative audio drift, compare the 5 ms RMS envelopes in 400 ms windows spaced 250 ms apart. Search within 300 ms of the local picture offset. Reject weak or competing peaks, discontinuities and unstable picture timing. Subtract the first accepted audio-minus-picture difference. A rise of 80 ms means B sound moved 80 ms later relative to its pictures compared with the baseline. A fixed delay cancels. Above 1,048,576 envelope values per deck (about 87 minutes), the meter keeps level summaries and omits the drift graph. Use the AVAlign command for a constant differential estimate. Neither graph establishes lip sync from a single feed.

The [meter](tests/quality/audio-meter.mjs) and [drift](tests/quality/sync.mjs) tests check a final-second tone and an 80 ms step after two minutes in generated 125-second signals. The [browser test](tests/ui/console.cjs) inserts 80 ms of silence at two seconds in one AAC track. Chrome, Firefox and mobile-emulated WebKit recovered the step on the test system. Browser timing and sound content limit resolution. Silence, repeating tones, unrelated clips, partial captures and time-sampled fallbacks can leave the graph empty.

## FFmpeg outputs

Select **Filters** to search by name or function. Choose A or B for a single-input command. Two-input chains select both automatically. Run the displayed command in a fresh local folder with trusted MP4 files using the displayed filenames. The page never executes a shell command. Some outputs require the custom FFmpeg build. Expand **Inspect an installed FFmpeg build** and import the text from `ffmpeg -hide_banner -filters` to search all filters available in that build.

The [34 presets](lab/videobench/filters.js) cover matched-picture quality, gap logs, perceptual hashes, A/V offsets, black and frozen runs, cadence, field order, color range, macroblocking, blur, audio timing, levels, silence, phase, scope movies and conversion outputs. The codec block overlay needs decoder support. The blockiness graph measures visible artifacts.

From the repository with FFmpeg, the patched build and Playwright installed, run these local checks.

```sh
node tests/quality/filters.mjs --smoke
node tests/quality/cadence.mjs
node tests/quality/audio-meter.mjs
node tests/quality/sync.mjs
node tests/ui/conversion.cjs
node tests/ui/console.cjs
```

## Independent decks

Choose **Inspect separately** for unrelated footage. A comparison that finds no pairs also opens this view. Select **A** or **B** to change the picture, clock, waveform, vectorscope and preview traces. Choose **Picture** to switch to mean luma, RMS contrast, luma change, RGB spread, near-white and limit percentages. Mean RGB, near-black percentage, still duration and sample intervals describe the active deck. **Save readings** writes one row per captured sample of each loaded deck. Filter by `deck` and use `time_us` for the position in that source. Sample numbers restart at 1 per deck. Equal sample numbers on different decks imply no correspondence.

**Start A**, **Start B** and **Analysis length** select the local browser interval. In **Overview**, sampled pictures can skip brief events. Imported FFmpeg reports have their own time bases and do not follow those controls. A saved preview CSV is separate from the native `signals.json` import.

## Perceptual activity

Compare successive pictures **within each deck**. Try the quick test card, scrub to a peak, then switch off **Whole** to isolate **Peak 3×3**. The latter shows the largest change among usable regions. A ticker can move in one region while most of the picture stays still. Each trace counts changed bits in a 64-bit mean hash. Four changed bits give 6.25% regardless of the clip. This percentage measures hash distance. It cannot tell you what percentage of pixels moved.

**Detail ×8** expands the first eight bits on the graph. Readouts and exports retain the actual measurement. The first sample, an unusable hash, a reported missing presentation or a clock discontinuity can leave a gap. An isolated interval over 1.5 times the largest adjacent positive interval is treated conservatively. A real rate transition can also produce unusual spacing. Use the original clock and check the native decode.

Browser quiet runs require at least 250 ms of unchanged valid hashes across the whole picture and all nine tiles with little RGB change. Small motions can still escape detection. Review quiet passages alongside stills, cadence and native freeze detection before calling a fault.

Export the activity panel to keep the individual sample clocks, counts, percentages and gap indicators, including unpaired samples. The usual pair report still describes accepted pairs. The [offline motion test](tests/matcher/ACTIVITY.md) shows what the regional measurement can pick up.

Native `signals.json` v2 adds two traces to each deck, for 18 per source. Open an older v1 report to see the original metrics without invented activity values. A native decode uses scaled luma from the original file. The browser uses RGB previews and the pictures actually presented. Sampling, scaling and color conversion can change the measurements. Compare events by timestamp, allowing for the selected excerpt.

## Three timelines

| Instrument | Time base | What to do |
|---|---|---|
| Preview measurements | Browser samples, starting at 1 | Scrub a paired column to move the monitor. Shaded columns preserve unpaired samples. A is solid and B is dashed. |
| Quality tests | Verified FFmpeg pairs in report order, starting at 0 | Open `quality.json`. Compare VMAF, Y/Cb/Cr PSNR, float SSIM and CAMBI where present. Use `alignment.log` to recover the original frame numbers. |
| Individual streams | Each file’s own decoded frames, starting at 0 | Open `signals.json`. Scrub A and B independently. Inspect the original presentation timestamp and elapsed milliseconds. |

Preview RGB PSNR and mean RGB changes use scaled pictures. Near-black and still-run plots highlight candidates. The cadence plot measures browser presentation intervals and can reflect a missed callback. A seek preview uses approximate times. Check the full decode before classifying a fault. Neither the imported file name nor a matching row count proves that a report belongs to the loaded clips.

## Inspect original pictures

Use the [offline container](HOME.md#offline-analysis) to produce both reports, or run from the source folder with Python 3.11 or later, FFmpeg and ffprobe. Use two trusted, local, self-contained MP4 or MOV files. Run in a clean directory or choose a new output file.

```sh
python3 tools/inspect_video.py reference.mp4 encode.mp4 > signals.json
```

The offline inspection script reads the first video track of each file independently. It accepts planar YUV, up to 256 MiB per file and 8,294,400 pixels per picture, with no dimension over 3,840. It reads one additional picture to flag truncation after 2,048 rows. The report is capped at 4 MiB. The separate quality command in the player uses the Rust-backed FFmpeg build and has a smaller total pixel budget.

* **Black and frozen video.** `blackdetect` uses a 98% picture threshold and 0.1 pixel threshold. `blackframe` separately counts pixels below code 32 in the 8-bit copy. `freezedetect` uses a 0.001 noise threshold for at least half a second. A freeze is marked retroactively from its start. Program stills and fades can look intentional or accidental.
* **Blockiness.** FFmpeg `blockdetect` measures visible block artifacts on an 8-bit 4:2:0 copy. It does not expose the codec’s partition decisions or count encoded macroblocks. Missing measurements leave gaps.
* **Color and precision.** `signalstats` runs before the 8-bit conversion. Y, U and V levels and frame differences can reveal changes in brightness, color or motion. Check pixel format, range, transfer and primaries. Active bits describe the code values in a picture. A low count in a flat field does not prove a conversion. A 10-bit reference and 8-bit delivery establish a difference in decoded formats, but cannot identify the step where it occurred.
* **Frame timing.** The instrument plots PTS spacing, the reciprocal rate in fps for positive intervals and signed deviation from nominal spacing. The readout estimates fps from median positive spacing and counts intervals differing by over 20%. A rate switch, a large gap and variable-rate capture can all trigger it. Use the alignment map to distinguish missing content from a timing change.

## Reproduce the examples

With a full FFmpeg and `ffmpeg-phalign` on PATH, run `node tools/example-reports.mjs`. It generates 48 H.264 pictures, removes zero-based position 15, then checks the exact 47-pair map and both native reports. Add `--write` only to refresh the bundled numeric sample. The trace tests are [preview](tests/quality/preview.mjs), [report parsing](tests/quality/graphs.mjs), [FFmpeg signals](tests/quality/inspect_video.py), [quality switches](tests/quality/check.mjs) and [browser interaction](tests/ui/meters.cjs).
