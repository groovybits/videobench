# Ensomnia Labs Perception Studio 1.8.11

VideoBench 1.8.11 · Try HEVC MP4 in a compatible browser

- Open **ENC → Advanced settings → Delivery preset** and choose **MP4 · HEVC · 8-bit · Source**. Start with a progressive, upright H.264 MP4 tagged limited-range BT.709. Check your bitrate and choose compatible AAC or no audio. H.264 remains the default.
- The browser checks the HEVC encoder using a generated gray picture. If it cannot confirm the requested color settings, **Switch to H.264** changes the codec and keeps the size, bitrate and audio choice. You decide when to encode.
- The player checks the saved HEVC headers and the first playable picture before loading B. Use **Save MP4** for the file. Codec support varies by browser and device.

**Apple availability.** Existing internal testers have **1.8.10 (62)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. This browser change leaves those builds unchanged.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.11.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.11/VideoBench-1.8.11.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.11/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.11/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.11`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.11/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.10 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.10) remains available for rollback.
