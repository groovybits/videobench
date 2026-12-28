# Ensomnia Labs Perception Studio 1.8.13

VideoBench 1.8.13 · AV1 MP4 on B in compatible browsers

- Load a short, upright H.264 MP4 with progressive, limited-range BT.709 video on A. Open **ENC → Advanced settings → Delivery preset → MP4 · AV1 · 8-bit · Source**. Review the bitrate, keyframe interval and audio, then choose **Encode A → B** or **Replace B**.
- The player checks the encoded AV1 Main pictures before replacing B. Keep the result with **Save AV1 MP4**. Support depends on the browser's encoder and decoder. An unavailable route keeps the decks intact and offers H.264 where supported.
- AV1 and HEVC copies can keep one compatible mono or stereo AAC-LC track. Incompatible tracks require a decision before encoding. A video-only copy omits all sound. Keep the master for captions, additional tracks and metadata.
- **Advanced settings** stays in place while the browser checks local recording support.

**Apple availability.** TestFlight 1.8.12 (63) remains available to internal testers on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. Neither includes this browser AV1 preset.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.13.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.13/VideoBench-1.8.13.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.13/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.13/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.13`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.13/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.12 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.12) remains available for rollback.
