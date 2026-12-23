# GroovyVideoBench · Encoding experiments

**Beta 7 development preview.** Try a controlled change on a short clip. Keep the output folder and reuse its settings for the next question. The Mac menu and the companion command run the same local experiment. The shared player handles review and scoring. The public Beta 6 website does not launch FFmpeg.

## First run on a Mac

1. Load a trusted, self-contained SDR MP4 or MOV with **Choose file** on reference A. Keep the master where it is. For a batch, start with A empty and select up to 12 sources from the experiment menu.
2. Choose **File → New Encoding Experiment…** and name a new local folder. Start with the two checked rows. Both use x264 medium with a maximum GOP of 48. Only the CRF changes, from 18 to 26.
3. Choose **Run Experiment**. The batch starts at the beginning of each master and processes up to the selected number of seconds. Deck cue positions apply to player review only. Use **Open Report** for charts or **Show in Finder** for the files.
4. For review, load that source’s generated MP4s together in B. Set the analysis length to match the run. Each B slot keeps its start time. Choose a slot, then compare. A clean, unchanged reference preview can be reused. B and every pair map are measured again.
5. Under **Report → Your ratings**, choose a test and rate the current pair 1–5. Save the ratings CSV in the corresponding source folder before Clear or closing the window. Start a fresh session per source and run. A label such as VB01 only identifies an encode within that folder. These individual observations do not establish a mean opinion score. The experiment encodes are silent. Use the separate [sound controls](tests/ui/PLAYBACK-LAB.md) to review audio.
6. Run another experiment in a new folder. Select **Reuse Settings…** and choose the earlier `settings.json`. Change one variable. Compare reports only on the same source, interval and frame population.

## Command line

Install Python 3.11 or later, FFmpeg with libx264, FFprobe and the standalone FrameAlign CLI. Use a trusted local installation. The Mac comparison player works without these tools. The experiment menu needs them. The helper runs the installed Rust command and keeps all FFmpeg options in the local encoder. No new filter options are needed.

```sh
python3 -IB tools/playback-fixtures.py controls --preset smoke
tools/framealign-lab --config tools/framealign-lab.example.json --out run-01 --dry-run controls/master.mp4
tools/framealign-lab --config tools/framealign-lab.example.json --out run-01 controls/master.mp4
tools/framealign-lab --config run-01/settings.json --out reproduction controls/master.mp4
```

Use multiple local paths after the options for batch comparisons. Set `--framealign /path/to/framealign` to choose an installed build explicitly. Inspect `results.json` to verify the version. For encoding alone, use `python3 -IB tools/encode-variants.py master.mp4 new-folder --seconds 8 --variant 18:medium:48 --variant 26:medium:48`.

The [settings example](tools/framealign-lab.example.json) accepts 1–30 whole seconds and up to six AVC variants per source. Each has a CRF between 0 and 51, an x264 preset from ultrafast through veryslow and optionally a maximum GOP between 1 and 600. Outputs use 8-bit 4:2:0 without audio or HDR tone mapping. No URL or shell options are accepted in the configuration. Jobs run sequentially. The batch runner checks free space, bounds output growth and declines existing folders. Keep incomplete runs separate. A successful run ends with a new results.json.

## How to read a run

* **results.html** compares encoded bytes, encoder time, reference coverage and luma change. The CSV and JSON carry per-deck coverage, color differences, clocks, warnings and content digests. Coverages in those files are fractions from 0 to 1.
* **S01/manifest.json** identifies the first input in the selected order, its SHA-256 digest, measured clocks and encoder settings. S02 is the second input. Paths and master media stay out of reports. Each folder still contains the actual generated clips. Treat it as private.
* **S01/VB01-pairs.json** is the standalone FrameAlign report for the first variant. Inspect the coordinates before comparing quality. The batch uses `--sadd --duration N` with default tracking. This differs from the regional research benchmark.
* **Δ Y, Cb, Cr** average absolute differences over the 64 cells of each matched thumbnail. Smaller values indicate less change at that scale. They do not measure subjective quality. Unpaired pictures are absent from these averages. Zero matches produce blanks. This experiment makes no VMAF claim.

### A repeatable test

The 32-picture moving control and flat control have different jobs. In one local run the moving example gave 32/32 at both settings. The flat example yielded zero accepted pairs and blank signal scores. Inspect both. An automatic ranker must never reward an empty or incomplete comparison. Sizes and timing depend on the encoder and machine.

```sh
python3 -IB tests/quality/test_encode_variants.py
FRAMEALIGN_BIN=framealign python3 -IB tests/quality/test_framealign_lab.py
python3 -IB tests/ui/test-playback-fixtures.py
node tests/ui/reference-cache.cjs
node tests/ui/ratings.cjs
node tests/ui/space-resume.cjs
```

See the [release plan](RELEASE.md#beta-3-to-stable) for quality metrics, blind review and future constrained searches.
