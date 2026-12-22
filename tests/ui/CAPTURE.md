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
