# Ensomnia Labs Perception Studio 1.8.4

VideoBench 1.8.4 · Encoding and the Analysis report

- Use **ENC** to encode a copy from either deck. Opening the picker gives immediate feedback. If a manual scan is underway, you can finish it or stop it to open the encoder.
- Supported H.264 High 10, High 4:2:2 and High 4:4:4 MP4 inputs now use the local decoder. Check the conversion notice before making an 8-bit 4:2:0 copy. Keep the source for its original bit depth and chroma.
- The **Analysis report** groups source details, preview coverage, full-file quality and timing. The print view uses the same organization.
- Replacing a deck with an encode keeps the speaker you selected. Explicit mute stays on. Playback waits until you press Play.
- Leaving fullscreen after rotation brings the monitor back into view and redraws paused previews.

**Apple availability.** The internal TestFlight build remains **1.8.3 (61)** on iPhone, iPad and Mac Catalyst and uses **REC**. The direct Mac download remains **1.1.0 (27.0)**. The iOS source now expands the monitor in place. Verification on a physical device remains open.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.4.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.4/VideoBench-1.8.4.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.4/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.4/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.4`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.4/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.3 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.3) remains available for rollback.
