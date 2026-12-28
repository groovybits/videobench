# Ensomnia Labs Perception Studio 1.8.15

VideoBench 1.8.15 · Keep the whole picture in MPEG-TS

- The 1080p MPEG-TS preset now centers portrait video with black bars at the sides. Wider pictures get bars above and below. The preview on B, saved TS and HLS download use the same framing.
- To correct a stretched copy, encode again from the original. Existing files stay unchanged.
- The current limits on source length and file size stay the same.

**Apple availability.** TestFlight 1.8.12 (63) remains available to internal testers on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. This web fix does not update either app.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.15.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.15/VideoBench-1.8.15.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.15/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.15/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.15`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.15/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.12 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.12) remains available for rollback.
