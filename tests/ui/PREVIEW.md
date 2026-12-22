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
