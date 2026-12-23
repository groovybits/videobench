# Beta 7 local capture preview

**Development only.** The production site and normal browser path do not enable the experiment. Use the generated phone kit. This is a narrow test of unfragmented local AVC, with no support claim for arbitrary input. No test sends footage to a server.

## Try it

1. Start `python3 -B tools/serve.py --port 0` from a checkout. Append `#avc-preview` to the printed loopback address before opening it. On a phone use an approved HTTPS build of the same revision. A Mac loopback address cannot be opened on a different device.
2. Check **Decode trusted AVC test clips directly**. The option starts off on each page load. Choose the [test files and starts](IPHONE.md). Choose **Compare clips**. Check the capture method under Streams and the note above the report. Without the checkbox, the ordinary path runs.
3. Try Cancel while reading. Save CSV should be unavailable until a new comparison has accepted pairs. Retry without reopening the files. Save the two Reports and four A/V graph exports as described in the phone procedure.

The Mac app uses its own native reader for supported local clips. The web and Mac bundles contain identical player files. The Mac, the ordinary browser and the experimental worker have distinct capture paths.

## What we measured on December 22

These tests ran the unmodified player on a real loopback origin. No adapter supplied decoded frames or timestamps. The two 4-second windows start late in 24- and 25-second 59.94 fps clips. Results are for the generated controls only. They do not count toward the [fixed native replay](../suite/BETA7.md).

| Desktop engine | Shared picture clocks | 12-picture edit | Unrelated accepted | Dual-video fallback compared with ordinary playback |
| --- | ---: | ---: | ---: | --- |
| Chrome | 240/240 | 228/228 | 0 | 32/32, identical CSV |
| Firefox | 240/240 | 228/228 | 0 | 32/32, identical CSV |
| WebKit | 240/240 | 228/228 | 0 | 32/32 after restart, warning mismatch open |

All three runs cancelled and restarted successfully. The four independent A/V downloads per engine showed a 1,001 ms picture offset and an 80 ms sound change within 15 ms away from the transition. Missing estimates are reported separately. Physical Safari remains untested.

**Why the fallback check stays strict.** WebKit initially returned only 26/32 pictures after a refused second track. The new code discards the paused element and starts playback on a fresh one. In the repeat both reports had all 32 clock pairs, but the ordinary run counted 33 presentations and flagged a gap while fallback counted 32. The strict CSV assertion still failed. Starting quarter-speed playback immediately instead of waiting for the first paint gave one different and one identical report across two trials. We did not adopt that timing change or discard the warning. The [missing-final-callback control](CAPTURE.md#what-the-browser-counted) explains the risk.

## Follow-up on the WebKit fallback

The player now requests data early for local files up to 256 MiB starting at zero, once ordinary playback is selected. After an opening picture it allows up to 64 ms to settle within the existing 150 ms startup limit. The [strict comparison](preview-fallback.cjs) passed three consecutive desktop WebKit 26.5 launches and one Firefox 153 launch. Each ordinary and fallback capture returned all 32 original clocks, no warning and identical CSV. Changing the initial playback rate alone gave unequal reports on the second trial.

An earlier run with the longer settling time exposed a separate failure. WebKit reported a total of zero after we deliberately withheld the last callback. For full local playback, if the total is at or below the retained count and the last four intervals are steady within 1 ms, an ending at least 1.75 intervals after the last sample now raises a warning. An intentional hold or a longer audio track can also cause this. The check never changes sample times, removes a warning or inserts a picture.

The [independent controls](counter.cjs) on this revision retained 32/32 pictures and all 31 in the real cut on desktop WebKit. Both deliberate omissions warned, including the last one with a reported total of zero. Firefox stopped on a clock jump during the first final-loss control. Two subsequent launches passed all four controls. The [20 deterministic captures](capture-clock.cjs) and [42 presentation sequences](presentation-race.cjs) passed. No physical iPhone result is implied.

## Repeat

Use the existing Playwright setup and FFmpeg with libx264, AAC and FFprobe. Leave all fixture adapter variables unset. For Firefox use VIDEOBENCH_FIREFOX=1. For desktop WebKit use VIDEOBENCH_WEBKIT=1. Run the commands separately so an unexpected warning cannot skip the other checks.

```sh
node tests/ui/preview.cjs
VIDEOBENCH_AVC_PREVIEW=1 VIDEOBENCH_PORTRAIT=1 node tests/ui/graph-clock.cjs
node tests/ui/preview-fallback.cjs
node tests/ui/counter.cjs
node tests/ui/capture-clock.cjs
node tests/ui/presentation-race.cjs
```

The [reader](https://github.com/groovybits/ffmpeg-phalign/tree/615fc14046c5c814f4c2a35e843af53261c5f80f/benchmark/experiments/beta7) is pinned separately from the native filter build. Verify its generated copies with `python3 -IB tools/import-capture.py --check /path/to/reader-checkout`. The importer verifies both SHA-256 digests before writing. Local modules use the same-origin script policy.

## Limits and remaining work

Each opted-in local MP4 gets one worker with a 15-second deadline. The planned window is limited to 4,096 pictures, 64 MiB of previews, 32 MiB compressed and 8 MiB of outstanding compressed packets. At most 24 pictures are outstanding. The input ceiling for this experiment is 256 MiB. A complete decoder batch must match the index, geometry and byte plan before the player accepts it. Otherwise it discards that attempt. No URL enters this worker. Cancellation terminates the worker without starting playback.

The caps do not bound browser codec internals. Keep the preview off by default pending further input review, independent controls and physical iPhone Safari. Check real display color separately from decoding HDR-tagged motion.

### GroovyVideoBench preview 7.3 · desktop retest

The dual-track fallback control kept all 32 timestamp pairs on desktop Firefox with identical CSVs. On WebKit both paths kept the same 32 timestamps, but the first comparison disagreed on the capture-warning columns. Three further strict checks passed. One had no warnings in either path and two warned in both paths. Agreement within one run does not establish consistent warnings across runs. Keep the full CSV comparison and the independent callback-loss and real-cut tests. Verify physical iPhone playback separately.
