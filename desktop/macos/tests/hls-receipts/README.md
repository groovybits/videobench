# HLS receipt-backed capture

In the native tuner, choose **HLS → Timed → Start capture** with a direct HTTPS media playlist. After verification, **Review HLS capture** plays the whole committed TS interval. The sample controls use those same original packets. Timed HLS uses one explicit attempt, up to 30 seconds, 16 segments and 32 MiB.

For **Continuous**, move the slider toward **Earlier** and choose **Review HLS**. The tuner keeps receiving while it prepares and plays the selected interval. **Return live** closes playback and moves the slider back to **Latest**. The review window holds up to 30 seconds, 16 segments and 32 MiB, with eviction at segment boundaries. A selection already pinned during preparation remains available if normal eviction advances the window. An expired selection that has not been pinned must be chosen again. **Stop & keep sample** verifies the latest committed tail separately from review playback.

The native launcher runs the bundled `sample.py` worker with `--segment-fd` and sends the endpoint on stdin. Timed capture stages the payload on disk. Continuous capture pairs each receipt with the full payload in memory before publishing the segment. Gaps, discontinuities and invalid evidence fail closed.

Run from the checkout root on macOS with Xcode command-line tools:

```sh
python3 -IB desktop/macos/tests/hls-receipts/check.py
```

The check runs the real Python worker through the Swift launcher with generated packet bytes and mocked HTTP responses. It checks byte-exact boundaries, earlier and latest selections while the window advances, expiry, discontinuity, stop during an unreceipted tail, and existing timed capture rejections. It also generates local HLS video and audio with FFmpeg, retains a selected interval through eviction and worker exit, deletes the source segments, and checks exact bytes and independent FFmpeg video and non-silent audio decoding. FFmpeg and Swift with the macOS 14 deployment target are required.
