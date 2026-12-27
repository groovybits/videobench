# Ensomnia Labs Perception Studio 1.8.10

VideoBench 1.8.10 · Recover a missing picture and read quiet tracks

- When the browser reports no picture dimensions, the player explains what’s missing. With an eligible local MP4 or MOV and an empty second deck, open **ENC** to check whether you can make an H.264 copy there. Nothing converts automatically. A measured size limit still has its own message.
- In **Streams**, **Audio** and **Picture**, a held cursor identifies the deck and time. **Measured silence** means the measured samples were zero. **No audio here** marks a time outside the track. **Unavailable** means the player lacks a reliable reading.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. These web changes do not update either Apple build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.10.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.10/VideoBench-1.8.10.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.10/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.10/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.10`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.10/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.9 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.9) remains available for rollback.
