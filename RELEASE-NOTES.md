# Ensomnia Labs Perception Studio 1.8.14

VideoBench 1.8.14 · Larger MPEG-TS and HLS exports in the browser

- The [browser MPEG-TS writer](https://github.com/groovybits/videobench/blob/suite-v1.8.14/PLAYER.md#transport-delivery) accepts temporary MP4 files up to 64 MiB and checks transport output up to 96 MiB. The same media budget applies to a local HLS ZIP.
- Check the estimated size before starting. If the output exceeds the limit, the player suggests a lower bitrate and keeps the previous deck intact. The selected bitrate stays under your control.
- Browser recording still starts at the beginning and stops at 120 seconds or 3,600 pictures, whichever comes first. Input is limited to 256 MiB.

**Apple availability.** TestFlight 1.8.12 (63) remains available to internal testers on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. Those builds retain their existing export limits.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.14.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.14/VideoBench-1.8.14.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.14/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.14/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.14`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.14/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.12 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.12) remains available for rollback.
