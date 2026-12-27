# Ensomnia Labs Perception Studio 1.8.9

VideoBench 1.8.9 · Inspect a moment while playback continues

- In **Streams**, **Audio** or **Picture**, choose **Hold cursor** on A or B. Inspect a bitrate spike or sound level with the chart or arrow keys while the video keeps playing. Switch panels to see the same instant. **Follow playback** returns to the playhead.
- Choosing or dropping a local HLS playlist or media fragment on a deck leaves the current tapes, program selection and B variants in place. Open one standalone TS recording or a complete MP4 instead.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. These web changes do not update either Apple build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.9.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.9/VideoBench-1.8.9.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.9/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.9/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.9`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.9/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.8 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.8) remains available for rollback.
