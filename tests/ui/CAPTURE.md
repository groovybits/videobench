# Browser capture checks

Run `node tests/ui/card-rows.cjs` to check the repeated-card diagnostics. Then run `VIDEOBENCH_FIREFOX=1 node tests/ui/firefox-control.cjs` with the Firefox test setup. Keep the first result even if a repeat passes. Use `VIDEOBENCH_TRACE_CLOCK=1` only for a separate timing trace.

The strict test compares every captured card and clock, then every CSV field in the five-column control. A missing capture can renumber later samples. A separate diagnostic uses both card identities, presentation times and the signed offset to distinguish those index shifts from wrong-picture pairs. A shifted row still fails the strict comparison. Missing cards, incomplete runs, extra rows and unrelated sources remain separate checks.

## Lose one callback on a separate file

Run each browser separately with FFmpeg and FFprobe installed. These switches affect the generated test page only.

```sh
node tests/ui/presentation-race.cjs
VIDEOBENCH_FIREFOX=1 VIDEOBENCH_LOSE_CALLBACK=1 VIDEOBENCH_TRACE_CLOCK=1 node tests/ui/firefox-control.cjs
VIDEOBENCH_WEBKIT=1 VIDEOBENCH_LOSE_CALLBACK=1 VIDEOBENCH_TRACE_CLOCK=1 node tests/ui/firefox-control.cjs
```

In both input orders the test withholds delivery of the 1.750 s picture on the first read of the 32-picture source. The browser still advances its presentation counter. It must take one slower read of that deck, keep every card at its original time, export exactly 27 eligible pairs with the correct offsets and reject unrelated clips. The edited source contains a deliberate hold and cut. The repeated card is ambiguous and excluded from the expected pairs.

The trace records the deck, speed, presentation number, callback time, playback clock, sample count and pending time, then the retained times and counters for each pass. Times are in microseconds. The trace can change scheduling. Keep the separate ordinary run to check behavior without injection.

The deterministic test also repeats the loss on both passes, changes a pixel on the retry and checks a genuine source gap. It requires a warning when the read remains incomplete or the retry changes a retained picture. It leaves a genuine timestamp gap intact and requires no slower read in that case.

### Observed on December 23, 2026

The control used generated 16 fps AVC files with FFmpeg and FFprobe 9.0.1, Node 24.24.0 and Playwright 1.62.1 on macOS. The player was unchanged from [the development build](https://github.com/groovybits/videobench/blob/4d0d73497e52db23be827860796645d027e8c8f4/lab/videobench/bench.js).

| Desktop engine | Browser frame total on both reads | Pictures retained on the affected deck | Eligible pairs A/B and B/A | Unrelated pairs A/B and B/A |
| --- | --- | --- | --- | --- |
| Firefox 153 | 32 | 31 then 32 | 27/27 and 27/27 | 0 and 0 |
| WebKit 26.5 | 0 | 31 then 32 | 27/27 and 27/27 | 0 and 0 |

The presentation counter jumped by one missing delivery in both engines. The total from `getVideoPlaybackQuality()` alone could not identify that loss in WebKit. All four affected captures recovered their original image IDs and presentation times on the slower read. This reproduces a specific lost delivery. It does not establish why an earlier ordinary Firefox capture missed that picture, how often interruptions occur, or how an iPhone would behave.

## Earlier capture work

These checks run against generated files on the research branch. They do not measure the accuracy of automatic alignment. The source pictures, presentation callbacks, retained samples and accepted pairs count different things.

## Reuse a local reference when changing B

Choose a short local A and B, compare, then change only B and compare again. **Reused local A preview** means the first decode supplied A's original pictures and timestamps. VideoBench reads both headers again, checks for byte equality when eligible, and recomputes the comparison. Any resize for B works on separate sample records. Changing A, clearing the decks, starting the demo or leaving the page releases the selection.

The page retains one clean A capture in memory, limited to 64 MiB of pixel buffers and 16,000 samples. The limit affects reuse only. A new selection, different A start, analysis length, inspection mode or capture method requires a new decode. A selected excerpt can qualify. URL jobs, experimental AVC, overview, seek, partial and suspect A captures bypass reuse. A failed or cancelled comparison cannot populate the slot. The Mac native reader also has to confirm the same picker grant is still current before every hit. No pictures go to persistent storage.

Run `node tests/ui/reference-cache.cjs` for deterministic checks including a simulated Mac grant and cancellation. Run `VIDEOBENCH_WEBKIT=1 node tests/ui/identical.cjs` for real desktop WebKit playback. The second B differs only in the last byte of a padding box. Expect one new decode for B, all 32 pairs and no byte-equality shortcut. The longer phone-shaped MOV controls start with fresh A selections so both cold decode counts remain independently tested.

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

[Graph test](graph-clock.cjs) · [Isolated adapter](fixture-reader.cjs) · [Experimental reader](https://github.com/groovybits/ffmpeg-phalign/blob/615fc14046c5c814f4c2a35e843af53261c5f80f/benchmark/experiments/beta7/clock.mjs) · [Cancellation checks](https://github.com/groovybits/ffmpeg-phalign/blob/bcfed9acb06e1686548ce9f3f5740bd788117046/benchmark/experiments/beta7/README.md#cancel-and-retry-a-seek)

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

## Exercise fallback after an unsupported track or partial decode

This test installs a fixture reader and fallback in one isolated Playwright page. It uses the local VideoBench browser harness, generated H.264 files and no uploaded media. Leave the fixture reader outside the web root.

From the VideoBench checkout, run [fallback.cjs](fallback.cjs). Use Node and Playwright from that checkout, FFmpeg with libx264 and ffprobe, plus local browsers that support H.264 playback and WebCodecs.

```sh
export VIDEOBENCH_FIXTURE_CLOCK=/path/to/ffmpeg-phalign/benchmark/experiments/beta7/clock.mjs
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tests/ui/fallback.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/fallback.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/fallback.cjs
```

- Both decks receive the same generated file. VideoBench takes its existing identical-file shortcut. This tests a single capture per job. It does not measure alignment accuracy between different files.
- The ordinary controls are the exact same MP4 bytes passed through the ordinary player first. ffprobe supplies independent PTS for all 32 pictures. Save CSV must agree on timestamps, row count, both capture warning flags and the other report fields.
- A two-video-track MP4 exercises a real unsupported layout. A second fixture injects a one-byte short read into only the 31st packet handed to the direct decoder. The ordinary path still receives the original file. Timing checks use display order with B frames.
- On failure the adapter releases the first video, then uses a fresh media element for ordinary playback. Reusing the first element can miss frame zero while direct decoding runs. A per-signal, per-deck marker keeps the player’s automatic retry on playback and preserves the visible fallback notice without contaminating a later comparison. Browser skipped-picture warnings remain separate.
- For cancellation the test holds the same packet pending, presses the real Cancel button and confirms no playback fallback and no visible comparison output. A new comparison using the same decks must decode directly with no stale warning. Decoder and frame close counts must balance, with no lingering videos or Blob URLs after cleanup.
- This is desktop browser automation. A mobile viewport in WebKit does not establish physical iPhone behavior. The test injects a short packet read. No capture paths, credentials or media are exposed publicly.

[Captured results](fallback-results.json) include the checksums of the player, test and reader at the time of the run, before the instrument layout update. Decoder scheduling can change individual counts. A run exits unsuccessfully if the final CSV or timestamps differ, even if both paths returned the same number of pairs.

### Observations from the three desktop engines

| Desktop browser | Two-track control → fallback | Single-track control → fallback | Cancel then retry | Gate |
| --- | --- | --- | --- | --- |
| Chrome 159 | 32 → 32, identical CSV | 32 → 32, identical CSV | 27 discarded, retry 32/32 | Pass |
| WebKit 26.5, 390×844 | 32 → 32, identical CSV | 32 → 32, identical CSV | 28 discarded, retry 32/32 | Pass |
| Firefox 153 | Backward timestamps → 32 | 26 → 26, different rows | 25 discarded, retry 32/32 | Fail |

The short packet arrived after 27 projected pictures in Chrome and WebKit and after 7 in Firefox. All were discarded before ordinary capture. Cancel never entered fallback. The comparison-specific warning appeared on successful fallbacks and cleared on direct retry. All tracked decoders, output frames, Blob URLs and video elements were released.

In Firefox the single-track ordinary control and fallback each kept all 32 source timestamps. Each had three pairs of adjacent byte-identical preview images at different positions. The six excluded timestamps on each run were precisely those belonging to its three repeated image pairs. FFmpeg decoded 32 distinct source pictures. This demonstrates that verifying timestamps alone misses a failure in sampled picture content. It does not isolate the responsible browser subsystem. These small fixtures measure the capture path. The published alignment score stays unchanged.

## Read an MP4 packet table in a browser worker

[demux.cjs](demux.cjs) is a separate test for a possible Beta 7 capture path. It uses the official [MP4Box.js 2.6.0 npm distribution](https://registry.npmjs.org/mp4box/2.6.0). The package declares BSD-3-Clause and includes the GPAC notice in `package/LICENSE`. The script checks the archive against the registry SHA-512 before reading three modules. The application and deployment contain none of these files.

Use the same Playwright setup as above, Node, tar, FFmpeg with libx264 and FFprobe. Download the pinned archive once outside the repository. The browser tests then run offline. A temporary server bound to 127.0.0.1 serves the test page, worker and modules. The generated files stay local.

```sh
export VIDEOBENCH_MP4BOX="$(mktemp -d)/mp4box-2.6.0.tgz"
curl -fsS https://registry.npmjs.org/mp4box/-/mp4box-2.6.0.tgz -o "$VIDEOBENCH_MP4BOX"
node tests/ui/demux.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/demux.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/demux.cjs
```

The 130-second, 60000/1001 fps AVC fixture has B-frames, a single edit shifting media time by 2,002 ticks at 60,000 ticks/s, and a 13-bit picture number encoded in the pixels. Test the same picture sequence with the index at the end and at the start of the file. After preflight the indexer reads metadata in chunks of at most 64 KiB. The byte counts below cover indexing alone. It subtracts the edit offset from composition and decode timestamps. The page seeks to the preceding sync sample, reads the necessary packets in decode order and closes each VideoFrame after reading its number. Only the test runner sees FFprobe results.

On December 22, Chrome 159, desktop WebKit 26.5 and Firefox 153 each matched all 7,793 FFprobe packet offsets, sizes, keyframe flags, DTS and PTS per layout. For each layout the decoded timestamps and picture numbers matched 240/240 opening pictures (0–4 s), 180/180 after a late seek (125–128 s) and 149/149 after a backward seek (8.52–11 s). All three rejected a two-video-track file before decoding.

These counts cover generated AVC inputs. They do not change the fixed alignment score. A test metadata byte limit cannot bound a parser's internal allocations. The experiment leaves arbitrary files, multiple edits, rotation, audio timing, cancellation, production fallback and physical iPhone Safari for separate validation.

## Feed the worker index to the player

Set both archive and clock paths as above. The tests use the verified archive in a same-origin worker, with a loopback server for the player and audio worklet. The experiment imports only the sample decoder and renderer from the fixture clock. The worker supplies the MP4 index. The two inputs are generated independently. Keep the optional harness off public servers.

```sh
export VIDEOBENCH_FIXTURE_CLOCK=/path/to/ffmpeg-phalign/benchmark/experiments/beta7/clock.mjs
node tests/ui/graph-clock.cjs
VIDEOBENCH_PORTRAIT=1 node tests/ui/graph-clock.cjs
node tests/ui/fallback.cjs
```

Repeat with `VIDEOBENCH_WEBKIT=1` or `VIDEOBENCH_FIREFOX=1`. The [machine-readable observations](packet-results.json) record a separate run for each browser and test. Counts are per generated case. They stay outside the frozen comparison set.

The landscape run starts at 0.500 s and 1.501 s. The portrait run uses 270×480 AVC plus AAC clips lasting about 24 and 25 seconds, starting at 18.500 s and 19.501 s. Both use a four-second window at 60000/1001 fps. FFprobe provides independent picture timestamps. FFmpeg decodes audio for the separate reference measurement. The programmed sound delay changes from 1,001 to 1,081 ms, with 15 ms tolerance away from the transition. A blank at the transition is allowed. The test also checks the continuity of 160 audio bins per deck and the 15-window drift export.

| Desktop browser | Landscape exact pairs | Portrait exact pairs | Short read once | Persistent short read, ordinary playback | Two video tracks, ordinary playback |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chrome 159 | 240/240 | 240/240 | 32/32 | 32/32 | 32/32 |
| WebKit 26.5 | 240/240 | 240/240 | 32/32 | 32/32 | 32/32 |
| Firefox 153 | 240/240 | 240/240 | 32/32 | 30/32 | 22/32 |

### Restart once from a clean decoder

On an injected short read of packet 31, the test discards every projected image, closes the decoder, and tries once more with the same index. All three engines reproduced the complete 32-pair CSV byte for byte against a clean direct run. Cancel bypassed the retry and playback fallback. The next job used the same files and returned 32 pairs in each browser.

The persistent fault shortens the packet on both attempts. Unsupported tracks and persistent failures still require ordinary capture. Firefox failed that comparison. The 30-pair and 22-pair results each had all 32 source timestamps but contained one and five pairs of repeated neighboring images, respectively. Both ordinary controls returned 32 pairs on this run. The strict Firefox parity check deliberately exits with an error. An earlier WebKit run returned all 32 rows with a different skipped-picture flag. The final WebKit run passed. A single successful run cannot establish reliability.

These tests use upright, single-edit AVC and a small controlled index. They do not enable a new reader for visitors. Before promotion, validate input and allocation limits, rotation and other edit lists, reliable fallback and cancellation, range and HDR behavior, and physical iPhone Safari. On the phone, check independent starts, playback, the wipe, sound switching, scrubbing, all seven panels and exported timestamps against the source clock. Preserve any capture warnings and withhold quality scores when no pairs are accepted.

## Verify the picture behind each Firefox timestamp

The December 22 repeat on [the earlier player](https://github.com/groovybits/videobench/tree/773aa0daf9cc862d810d00af8050e30a2daac9ea) returned **28/32** pairs on both Firefox playback fallbacks. The earlier 22 and 30 are separate observations of the same two tests. A browser can report all 32 timestamps while the canvas still shows an earlier picture.

### What changed

* For short local clips starting at zero, give the paused opening picture time to paint. Start playback within 150 ms even if the browser needs playback to paint. Count a second opening notification just once only if the timestamp is still zero and the pixels agree.
* When a callback leads the playback clock during slow local capture, defer that canvas copy by at most 50 ms and at most a third of the last interval. Keep the original presentation timestamp. A newer callback cancels a pending read and leaves a warning.
* A jump in the browser counter can announce a picture well ahead of playback. In one trace the announced frame numbers were 11, 16, 12, 13, 14. Hold the suspect notification for one callback. Discard it only if the clock returns to the interval between the last committed picture and the suspect time. Keep the missed-callback warning. A genuinely backward timestamp relative to a committed picture still stops the comparison.
* A complete short deck can use one slower retry. A new pass has to include **every earlier timestamp with the same pixels**. It must add pictures or verify the same set without the earlier warning. Keep a complete first pass when a retry disagrees. If an interrupted first pass cannot be verified, stop. No frames are spliced, inferred from frame rate or manufactured by copying a neighbor.

### Reproduce the checks

Use the MP4Box.js archive from the [index check](#read-an-mp4-packet-table-in-a-browser-worker), the [pinned clock reader](https://github.com/groovybits/ffmpeg-phalign/blob/615fc14046c5c814f4c2a35e843af53261c5f80f/benchmark/experiments/beta7/clock.mjs), FFmpeg, FFprobe, Node and Playwright. Keep the same browser in front during a run. Include failures when repeating.

```sh
export VIDEOBENCH_FIXTURE_CLOCK=/path/to/ffmpeg-phalign/benchmark/experiments/beta7/clock.mjs
node tests/ui/presentation-race.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/fallback.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/firefox-control.cjs
VIDEOBENCH_FIREFOX=1 VIDEOBENCH_OBSERVE_EARLY=1 VIDEOBENCH_TRACE_CLOCK=1 node tests/ui/fallback.cjs
VIDEOBENCH_FIREFOX=1 VIDEOBENCH_INJECT_CLOCK=1 node tests/ui/fallback.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/fallback.cjs
node tests/ui/fallback.cjs
```

The [synthetic clock](presentation-race.cjs) drives the actual capture functions through 25 orderings. These include a valid pause, an extra notification, a repeated source frame, a delayed copy overtaken by the next frame, a jump on each pass, a conflicting retry, end of stream and cancellation. The injected browser test introduces a 250 ms lead and a counter jump after eight pictures of the persistent read failure case.

The [picture check](picture-oracle.cjs) compares pixels with 32 FFmpeg-decoded reference pictures in presentation order using 32 × 18 luma averages. It cannot see the expected time while choosing the closest picture. An error above six luma levels RMS or a lead under two over the runner-up is inconclusive. On macOS WebKit only, the video element and the direct decoder render the untagged SD fixture differently. The element reference models RGB clipping and conversion from SMPTE-C primaries with BT.709 transfer to sRGB. The harness fixes the transform from the path before checking pixels. The thresholds are the same throughout. This test does not establish general color fidelity.

For each of the two 32-picture fallbacks, both decks use the same bytes. Compare the accepted pairs, timestamps, pixels and exact CSV with the ordinary playback control. The optional early observer makes an extra canvas read inside the callback. Compare that read and the retained picture against the same independent reference. This observer can affect scheduling, so repeat without it.

The [separate-file control](firefox-control.cjs) encodes 32 numbered cards. Its second file repeats card 9 twice and omits cards 18–21. Keeping every occurrence of card 9 out of the score leaves **27** unambiguous pairs in each direction. Read every retained picture number from the pixels, including all three copies of the hold. Check that both orders of an unrelated program produce zero pairs, no quality score and no pair export.

These are desktop diagnostics on generated clips. They do not change the 386-comparison native benchmark. The [physical iPhone check](IPHONE.md) uses separate numbered media and includes a sound shift, a cut and unrelated footage. Device results are pending.

### Container preflight

The local research build used the pinned Dockerfile, the existing [container test](../queue/container.py), Podman, a read-only filesystem, one CPU, 160 MiB of memory, 96 processes, dropped capabilities and a loopback port. All four checks served 33 assets, queued the extra job, promoted it on release and returned to zero occupied slots. The figures below describe local container startup to first response and memory sampled after the checks. They exclude the browser and video decoder.

| Local platform | Job slots | Ready | Server memory |
|---|---:|---:|---:|
| Native ARM64 | 1 | 0.840 s | 21.36 MB |
| Native ARM64 | 3 | 0.612 s | 21.25 MB |
| Emulated AMD64 | 1 | 4.673 s | 59.94 MB |
| Emulated AMD64 | 3 | 5.591 s | 57.63 MB |

Research pushes that touch the player, queue or deterministic clock tests run the existing two-platform container workflow. Registry publication remains limited to main in that workflow. Repeat the [published image checks](../queue/PUBLISHED.md) for the coordinated candidate.

### Results on December 22

[Player and test code](https://github.com/groovybits/videobench/tree/6b1dfa35d95a047300de20d35e56bdad8a4636a8) · [Data and checksums](presentation-results.json) · [Native CPU container jobs](https://github.com/groovybits/videobench/actions/runs/51152541110)

| Firefox 153 runs | Two video tracks | Two short reads | Byte-identical exports vs ordinary controls |
|---|---:|---:|---:|
| Normal capture | 32/32 | 32/32 | 1/2 |
| Paired early reads | 32/32 | 32/32 | 2/2 |
| Injected clock jump | 32/32 | 32/32 | 0/2 |
| Isolated repeat | 32/32 | 32/32 | 1/2 |

All eight fallback comparisons returned all 32 pictures with the expected timestamps and identities. These runs reused the same generated sequence. They do not represent 256 different source pictures. The paired observer caught three stale early reads across the two fallback paths. All three were correct at the deferred read. No earlier correct read became wrong.

**The strict Firefox export check remains open.** Four of eight comparisons had different warning fields. Only one of the four runs passed both byte comparisons. Chrome 159 and desktop WebKit 26.5 each passed both on their recorded run. Across the six browser runs, every exported CSV matched one of two independently reconstructed 32-row reports. The only difference was the two capture-warning fields. The warnings remain visible. A known sequence lets us verify completeness here. An arbitrary clip may contain a real gap.

Three Firefox runs of the independent card test each found 27/27 eligible pairs in both directions, zero incorrect pairs, no losses and no accepted hold. All six unrelated comparisons returned zero pairs, blank quality and a disabled export. The separate Firefox portrait check with the experimental reader verified all 240 timestamp pairs, 160 audio bins per deck and the 80 ms change in delay. The late zoom, HLS duration and second-deck stall checks passed.

To reproduce the report hashes, use the header from a pairs export, CRLF line endings and a final CRLF. The two warnings are identical on both decks because this fixture uses identical files.

```python
import hashlib
from pathlib import Path

header = Path("videobench-pairs.csv").read_text().splitlines()[0]
for flag in (0, 1):
    rows = [header] + [
        f"{i+1},{i+1},{i*62500},{i*62500},0,0,0.000000,Inf,{flag},{flag},0,0,0,1,0,0"
        for i in range(32)
    ]
    print(flag, hashlib.sha256(("\r\n".join(rows)+"\r\n").encode()).hexdigest())
```

## Firefox capture warning checks

[Player fbc35ed](https://github.com/groovybits/videobench/commit/fbc35ede796d692975bd07a77d693dabff2024a6) · [Per-run data](correction-results.json) · December 22, 2026

On the same two 32-picture AVC controls, the previous build matched 4 of 8 pairs of CSV files byte for byte. The new build matched **8 of 8**. Each fallback retained all 32 pictures with exact timestamps. All six reports in each run shared the same SHA-256, including both capture-warning columns. Two additional runs forced an extra notification on one side of the comparison, giving 4 of 4 further matches. These are repeatability checks on generated media. They do not enlarge the 386 native comparisons.

An intermediate run produced seven equivalent reports out of eight comparisons. One ordinary playback control stopped on a clock jump. There was no callback trace for that failure. A separate deterministic test found that an interrupted pass could reject a clean replay of equal length. The replay now has to contain every earlier timestamp with identical pixels. Equal-length recovery also requires a clean pass. A disagreement still stops recovery. The test fails if both Firefox reports carry the same unexpected warning.

### Which warnings can clear

A future timestamp can arrive before the actual next picture. In one real run the browser went from 1.8125 s to 1.9375 s, then back to 1.875 s before finally reaching 1.9375 s. The future notification stayed provisional. A counter jump on an ordinary committed picture still causes a warning.

Only a full local pass from zero, up to four seconds and 240 samples, can reconcile a provisional event. Every announced time must return in a dense sequence through the clip duration, within one microsecond of the uniform grid. The browser must report exactly that many frames and zero drops. Any other interruption, partial result, excerpt or missing counter keeps the warning. This rule changes no pixels, timestamps or source gaps. The report shows the correction and Streams keeps the raw counter gaps. A clean packet clock cannot prove pixel identity, so the separate picture check still runs.

The generated VFR control contains a real hole at 500 ms. The CFR control holds the preceding image there. Both clocks survived intact, and all four simulated callback losses stayed flagged. A corrected jump on the uneven clock remains uncertain. The synthetic clock suite covers 42 cases including failures at the last picture.

### Reproduction

Use the environment for the Firefox checks above, including the pinned MP4Box.js archive. The first four Firefox runs below repeat the earlier measurement. The last two force an asymmetric correction. Every run still compares all exported bytes and checks against independently decoded luma signatures.

```sh
node tests/ui/presentation-race.cjs
node tests/ui/capture-clock.cjs
export VIDEOBENCH_FIREFOX=1
node tests/ui/fallback.cjs
VIDEOBENCH_TRACE_CLOCK=1 VIDEOBENCH_OBSERVE_EARLY=1 node tests/ui/fallback.cjs
VIDEOBENCH_TRACE_CLOCK=1 VIDEOBENCH_INJECT_CLOCK=1 node tests/ui/fallback.cjs
node tests/ui/fallback.cjs
VIDEOBENCH_TRACE_CLOCK=1 VIDEOBENCH_CORRECT_CLOCK=ordinary node tests/ui/fallback.cjs
VIDEOBENCH_TRACE_CLOCK=1 VIDEOBENCH_CORRECT_CLOCK=fallback node tests/ui/fallback.cjs
node tests/ui/firefox-control.cjs
node tests/ui/presentations.cjs
```

The repeated-card control preserved 27 of 27 eligible pairs in each direction, with no extras or accepted holds. The unrelated clips returned zero and no quality score in either order. At 60000/1001 fps the experimental reader returned 240 of 240 exact pairs in both layouts and the 80 ms sound-delay change. Only the test adapter loads that reader.

WebKit 26.5 still produced one unequal pair of reports in each of two runs. In a traced run its frame total varied from 23 to 33 on a known 32-picture sequence. On the offending path it reported 33 frames twice, zero drops and 32 retained samples. The picture oracle identified all 32. The counter disagreement stays flagged. Physical iPhone Safari remains a separate check.

The separate 122–124 s zoom check on the 126 s clip produced no sampling note twice in four attempts on this build. Four subsequent runs with callback logging all displayed the three-count warning and cleared it on the clean pass. Logging can affect scheduling. Keep this result open. The test now requires a nonempty report on both passes and prints the status and callback trace when a report is absent.

## What the browser counted

The Beta 7 development report lists samples retained, browser totals when they
exceed a full capture, missing presentation numbers and browser drops. A
warning means a capture might be incomplete. Check the actual source before
attributing a gap to the encoder. The Streams panel shows raw counters. A
counter gap is a jump between presentation numbers, not a source frame ID.

[Single-pass controls](counter-results.json) on December 22 used unnumbered,
16 fps AVC with reordered B pictures. All engines kept every expected picture
and timestamp in all four cases. Each cell gives **retained / browser total**.
An asterisk marks a capture warning.

| Control | Chrome 159 | Firefox 153 | WebKit 26.5 |
|---|---:|---:|---:|
| All 32 source pictures | 32 / 32 | 32 / 32 | 32 / 33* |
| One real cut at 500 ms, original times retained | 31 / 31 | 31 / 31 | 31 / 32* |
| Suppress the callback at 500 ms | 31 / 32* | 31 / 32* | 31 / 33* |
| Suppress the final callback at 1,937.5 ms | 31 / 32* | 31 / 32* | 31 / 33* |

In all three engines the internal omission left one callback gap. The final
omission left zero. Firefox and Chrome with a real final omission showed the
same 31 / 32 and zero counter gaps as WebKit with a complete 31-picture file.
Subtracting one or ignoring the warning on a continuous callback sequence
would hide a real loss. The two WebKit warnings on complete captures remain
open. These controls do not determine the underlying decoder cause.

[Run the check](counter.cjs) in the browser test environment with FFmpeg,
libx264 and FFprobe. This uses the real player before the automatic retry.
The adapter records native events and withholds one selected callback in the
last two cases. It does not supply source times or decoded images to the
player. The verifier sorts packet PTS, compares them with decoded PTS and
identifies the saved pictures against FFmpeg independently. See
[picture-oracle.cjs](picture-oracle.cjs) for the tile comparison.

```sh
node tests/ui/counter.cjs
VIDEOBENCH_FIREFOX=1 node tests/ui/counter.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/counter.cjs
node tests/ui/capture-clock.cjs
node tests/ui/check.cjs
node tests/ui/presentations.cjs
```

Use `0.5 --poll` after the script name to query quality counters on every
event. The recorded table leaves polling off. Event tuples contain PTS in
microseconds, presentation number, optional total, optional drops and pause
state. Null means unobserved. Browser timing can vary between runs.

The deterministic clock test includes two inflated totals and six omissions.
The UI test separately injects a total of 49 on A with 48 retained, then
checks the entire 47-pair map and warning columns. A separate drop on B must
warn only on B. The 122–124 second inspection checks that the next clean pass
removes the previous warning. These are generated browser tests, outside the
fixed native benchmark. No physical phone or complete-file guarantee follows.

## Limit tables before building an index

[Preflight](packet-budget.cjs) runs in the isolated test worker before it creates the MP4Box reader. It accepts a narrow generated layout with one unrotated AVC track, optionally one AAC track, and one unit-rate edit per track. Other layouts stay off this path. The worker caps the file at 256 MiB, movie metadata at 1 MiB, the walked structure at 512 boxes, each sample table at 65,536 samples and each packet at 1 MiB. It checks video and audio timing run totals, chunk coverage, media positions, dimensions, orientation and sample descriptions before indexing. A second video track returns the unsupported layout result. A subsequent indexer read still has its own 1 MiB budget.

```sh
node --test tests/ui/packet-budget.test.cjs
```

All 17 checks passed. The 130-second comparison above repeated on Chrome 159, Firefox 153 and desktop WebKit 26.5. Each confirmed 7,793 packet records in both layouts, all three seek windows and rejection of dual video. The [phone workflow](IPHONE.md) also repeated, with export checks on both downloads per engine, picture ID checks and zero pairs on unrelated material.

This is a table check for test media. Arbitrary codec data, ancillary metadata, decoder allocations, wider edit support, rotation and real iPhone Safari remain open. The shared player does not route user files through this experiment.

### Firefox retry after the index check

The first three runs passed. On the fourth, the recovery test projected 40 pictures and discarded seven before the restart. It committed 32 correct pictures. The difference was 33 instead of 32, so the run failed even though the final picture IDs matched. See the [two injected callback schedules and reader fix](https://github.com/groovybits/ffmpeg-phalign/blob/33311c83a05a63140611ca04c9b0b2d0ed64d7aa/benchmark/experiments/beta7/BOUNDED.md#discard-callbacks-from-an-abandoned-decoder). The abandoned attempt now releases subsequent frames without drawing them.

All six Firefox 153 runs in [Reproduction](#reproduction) passed on the new reader. All eight regular and four deliberately asymmetric CSV comparisons were byte-identical to their respective controls. All 36 completed captures retained 32/32 correct picture IDs with zero ambiguous identities and no lost pictures. Cancellation, discard counts and decoder cleanup were checked in every run. No threshold or warning was relaxed. The three desktop phone workflows were also rerun on the updated reader. The same 240, 228 and zero results held. These are repeated measurements of the same generated inputs.

### Pending reads and downloaded A/V evidence

The test pins now use [the bounded reader with cancellation during I/O](https://github.com/groovybits/ffmpeg-phalign/blob/615fc14046c5c814f4c2a35e843af53261c5f80f/benchmark/experiments/beta7/OUTPUT.md).
All six Firefox runs above repeated with 32/32 retained pictures per successful comparison, zero CSV differences and clean cancellation. With the generated portrait controls, Chrome, Firefox and desktop WebKit each returned 240/240 pairs, 228/228 across the cut and zero unrelated pairs. All three passed the [independent four-download check](IPHONE.md). The graph exports retain missing estimates at the transition. These results use the fixture adapter and do not establish physical Safari behavior or general codec support.
