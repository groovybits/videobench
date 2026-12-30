# Ensomnia Labs Perception Studio 1.8.34

VideoBench 1.8.34 · Review an AV1 MP4 on B

- **See which pictures were kept.** For an eligible AV1 Main MP4 encoded from A to B, paired playback, stepping and VMAF use the first verified output for each retained source picture. **Encoder order** lists repeats and skips separately.
- **Check the fit.** When the encoder can verify where it put the picture, preview and scoring use that area. **Save AV1 MP4** keeps the whole frame, including the bars.

**Try it.** On A, open a short, complete H.264 MP4 with upright, progressive, limited-range BT.709 video and square pixels. Choose **ENC → Advanced settings → Delivery preset → MP4 · AV1 · 8-bit · Source**. Set **Output fps** to 50 for a 24 fps source. Leave both starts at zero and the length at **To end**. Encode to B, then look for **Encoder order** in the report. Two seconds of video give 48 distinct pairs and 52 repeats. Going from 50 to 24 fps skips 52 inputs over the same two seconds.

**Limits.** The browser must encode and decode AV1. Keep the original and the new take loaded in the same session. Reopening either file loses the verified link. Replacing B from B keeps A independent. The standalone Mac and Apple apps have separate release schedules.

**Browser AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.8.34/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** TestFlight lists [Perception Studio 1.8.33 (68)](desktop/ios/README.md#test-1833-68) as **Testing** in **Perception Studio Internal** for iPhone, iPad and Mac Catalyst. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) remains at 1.8.30 (35.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.34.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.34/VideoBench-1.8.34.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.34/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.34/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.34`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.34/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.32 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.32) remains available for rollback.
