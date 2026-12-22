# Beta 7 capture tests in progress

These checks run against generated files on the research branch. They do not measure the accuracy of automatic alignment. The source pictures, presentation callbacks, retained samples and accepted pairs count different things.

## Check a picture number against its timestamp

Use the same local FFmpeg, FFprobe and Playwright setup as the other browser checks. The generated AVC MOV has 720 numbered pictures at 30 fps. Ten bars in each picture encode its position. Compare the number read from the pixels with the timestamp of that picture, including at fractional times and across B-frame reordering. The independent packet list comes from FFprobe, for the fixture only.

```sh
node tests/ui/webcodecs-proof.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/webcodecs-proof.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/webcodecs-proof.cjs
node tests/ui/presentations.cjs
```

A local desktop run produced the following counts. They can change with load or browser version.

| Browser engine | Distinct callback times, first 4 s | Callback picture and time disagreements | Numbered pictures via VideoDecoder | First 4 s via VideoDecoder | 8.5 to 11 s via VideoDecoder |
|---|---:|---:|---:|---:|---:|
| Chrome | 120 | 0 | 720 | 120 | 75 |
| WebKit | 120 | 0 | 720 | 120 | 75 |
| Firefox | 93 | 10 | 720 | 120 | 75 |

All three direct decodes had zero number or ordering errors. The smaller windows were taken from a full decode. The normal player still uses browser presentation callbacks. A production direct decoder would need a browser demuxer, bounded buffers, keyframe seeks, timestamp and rotation handling, cancellation and a fallback. Replacing the callback path with a second presentation pass made recovery less reliable in preliminary testing.

The presentation counter test injects a jump of three on a late zoom into a 126-second clip. The sample count, decoder drops and missed callbacks remain distinct. Repeating without the injection must clear the warning.

## Handle a late duration without accepting unbounded input

```sh
node tests/ui/hls-duration.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/hls-duration.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/hls-duration.cjs
sh tests/feed/test-feed.sh
```

Some fragmented MP4 segments report infinite duration until the end of playback in Firefox. Only a validated, single-segment HLS file can provisionally use the remote time ceiling. Require a finite positive duration inside that limit before returning results. All three engines accepted the generated valid fragment and rejected an indefinitely unknown fragment, an unknown-duration direct file and a six-second fragment advertised as two seconds. The 133 offline feed checks passed.

The broader Firefox comparison sometimes yields 45 of 47 pairs on a 24 fps clip. Keep the exact assertion in controls.cjs. Desktop WebKit cannot establish physical iPhone behavior.

## Original playback after rewind

Run `node tests/ui/rewind.cjs` with the same browser options as above. Two generated 720 × 1280 H.264/AAC clips run to 23.4 seconds at normal speed twice. The test checks that each local deck starts near zero, both reach the end of the observation interval after rewind and no HTTP requests occur during playback. It prints cumulative browser frame counters where available and the 95th percentile and maximum absolute gap between media clocks. Subtract the initial frame counters for each pass. A gap measures clock skew. It cannot establish which pictures reached the display. Dropped-frame reporting varies by engine and device. The test does not assert a universal threshold for smoothness.


Observed December 22, 2026 on one Mac. Both players ran locally without HTTP requests on the original pass and replay. All four runs reached 23.4 seconds.

| Desktop engine | Pass | Deck clock gap, p95 | Largest gap | Reported drops A / B |
| --- | --- | ---: | ---: | ---: |
| Chrome | Original | 3.51 ms | 11.82 ms | 0 / 0 |
| Chrome | Rewind | 0.03 ms | 1.84 ms | 0 / 0 |
| WebKit | Original | 0.36 ms | 0.37 ms | 0 / 0 |
| WebKit | Rewind | 0.17 ms | 0.18 ms | 0 / 0 |

## Original playback of 10-bit HDR-tagged signals

[Reproduction script](hdr-playback.cjs) · [Input metadata and per-case results](hdr-results.json)

Generate two seconds of 192 × 112 test patterns at 15 fps. FFprobe checks all 30 pictures and the 10-bit 4:2:0 limited-range BT.2020 tags. The test opens each file on A, plays it in VideoBench, then compares pixels half a second apart. If the player rejects a file, a separate HTML video element must also reject the same bytes before the test can classify it as a browser limitation.

Use FFmpeg with libx265 and libvpx-vp9. The last command disables GPU acceleration through the existing Chromium test harness.

```sh
VIDEOBENCH_DEFAULT_GRAPHICS=1 node tests/ui/hdr-playback.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/hdr-playback.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/hdr-playback.cjs
node tests/ui/hdr-playback.cjs
```

| Desktop engine | HEVC MP4 PQ | HEVC MP4 HLG | VP9 WebM PQ | VP9 WebM HLG |
| --- | --- | --- | --- | --- |
| Chrome 159 | Motion | Motion | Motion | Motion |
| WebKit 26.5 | Motion | Motion | Motion | Motion |
| Firefox 153 | Motion | Motion | Motion | Motion |
| Chrome 159 with GPU disabled | Rejected | Rejected | Motion | Motion |

The two rejections also occurred in a plain video element with media error 4. Codec support varies by platform and browser configuration. These synthetic patterns have HDR transfer tags. Their motion tells us nothing about display brightness, tone mapping or the precision of the browser preview. Physical iPhone testing is still open.

## Check the 59.94 fps picture and sound graphs

[Graph test](graph-clock.cjs) · [Isolated adapter](fixture-reader.cjs) · [Experimental reader](https://github.com/groovybits/ffmpeg-phalign/blob/64e9a205e01c3f33632a58834147365d55edc6d1/benchmark/experiments/beta7/clock.mjs) · [Cancellation checks](https://github.com/groovybits/ffmpeg-phalign/blob/bcfed9acb06e1686548ce9f3f5740bd788117046/benchmark/experiments/beta7/README.md#cancel-and-retry-a-seek)

The test generates two H.264/AAC clips at 60000/1001 fps and 48 kHz. B has an extra 60 pictures at the start, exactly 1.001 seconds. The video stays at that offset. Halfway through the excerpt B gains another 80 ms of silence. FFmpeg decodes each soundtrack to PCM. A separate envelope comparison measures 1,001 ms of delay before the edit and 1,081 ms afterward.

Select four seconds from 0.500 s on A and 1.501 s on B. Compare every row of the picture graph export to FFprobe, check the 160 audio bins per deck and compare the relative drift export to the PCM change. Require at least three usable estimates on each side within 15 ms. Ignore the transition window for the delay check. A blank at the edit indicates uncertainty.

Run from the checkout with the [browser prerequisites](../../README.md). The ordinary route uses the research branch's presentation callbacks. Its strict 240-pair assertion exposes missing samples. The packet experiment requires a local copy of the linked, pinned reader. The adapter runs only in a loopback test tab with generated media. It leaves the deployed files unchanged.

```sh
# Ordinary capture
node tests/ui/graph-clock.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/graph-clock.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/graph-clock.cjs

# Same clips, direct decoding of the generated video tracks
export VIDEOBENCH_FIXTURE_CLOCK=/path/to/ffmpeg-phalign/benchmark/experiments/beta7/clock.mjs
node tests/ui/graph-clock.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/graph-clock.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/graph-clock.cjs
unset VIDEOBENCH_FIXTURE_CLOCK
```

[Run data](graph-results.json) from one Mac on December 22, 2026. The ordinary measurements use the research branch. This is a capture diagnostic outside the fixed alignment score. Each run starts fresh. Counts can vary with load. The packet path is a generated-file experiment, with no change to the site or to either native matcher.

| Desktop browser | Ordinary pairs, first run | Packet reader, first run | Change in sound delay after the edit |
| --- | ---: | ---: | ---: |
| Chrome 159 | 240/240 | 240/240 | 80 ms |
| WebKit 26.5 | 221/240 | 240/240 | 80–85 ms |
| Firefox 153 | 45/240 | 240/240 | 80–85 ms |

The three direct decodes repeated at 240/240 in each browser. The source timestamps matched FFprobe to the microsecond, the video offset stayed at 1,001 ms and the uncertain drift window straddling the audio edit remained blank. Both deck exports contained 160 consecutive audio bins. The ordinary WebKit and Firefox tests stopped at the strict video check, before measuring audio. On a second ordinary run WebKit returned 226 pairs with 225 exact timestamps and Firefox returned 79 with 68 exact timestamps. Both runs flagged skipped presentations.

### Would slower playback fix missing pictures?

The ordinary automatic retry only runs on complete clips up to 2.5 s with at most 60 samples. A selected excerpt has different boundaries. For an isolated speed check on this four-second selection, change only the initial `let clip = await read(.5)` to `let clip = await read(.25)` in a separate checkout of `lab/videobench/bench.js` and run the ordinary commands again.

At quarter speed, Firefox returned 63 pairs. Only 52 had the exact expected timestamps. The other 11 differed from the known offset by more than 1 ms. WebKit returned 229 pairs with 228 exact timestamp pairs and no offset error exceeding 1 ms. These are timing discrepancies. A timestamp error alone cannot tell us which pixels the matcher saw. A higher pair count alone is insufficient reason to enable slower capture.
