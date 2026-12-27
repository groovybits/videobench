# Ensomnia Labs Perception Studio 1.8.3

VideoBench 1.8.3 · Choose a console finish

The new console artwork opens **About Perception Studio** from the player header. The same artwork appears on the web shortcut and in new Apple builds.

- Choose **Settings → Console finish** for Classic Dark, Light Silver or Macroblock. Your preference saves on this device when storage is available. The video and scopes keep their original colors.
- See current [desktop](https://github.com/groovybits/videobench/blob/suite-v1.8.3/docs/quick-card.png) and [phone browser](https://github.com/groovybits/videobench/blob/suite-v1.8.3/docs/quick-card-phone.png) views.
- Apple development builds handle all four standard camera rotations and explicit square pixels. The optional local encoder preserves continuous 48 kHz mono or stereo AAC that ends up to 250 ms before the video. Physical iPhone verification remains open.

**Apple availability.** Internal TestFlight remains at **1.8.0 (60)** on iPhone, iPad and Mac Catalyst. The direct Mac download remains **1.1.0 (27.0)**. Only development builds include the new optional Apple encoder. The browser continues to record H.264 MP4.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.3.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.3/VideoBench-1.8.3.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.3/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.3/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.3`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.3/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.2 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.2) remains available for rollback.
