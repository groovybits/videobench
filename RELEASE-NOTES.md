# Ensomnia Labs Perception Studio 1.8.25

VideoBench 1.8.25 · Compare an H.264 copy after a frame rate change

- **Play both pictures together.** In the Browser editor, change the frame rate of a short H.264 MP4 from A to B. When the player verifies the encoder’s picture order against both clips, A/B playback and the step keys use that order.
- **See what counted.** The preview and VMAF use the first copy of each retained picture. The report lists repeated outputs and skipped inputs separately. Use Gaps to inspect them.
- **Return to a take.** Switch B to an earlier take and back on the same working tape. Keep the original on A. A fresh file selection requires a fresh check.

**Scope.** Use full clips, zero starts and a supported browser decoder. This session keeps the encoder order. A separately opened copy or a saved tape has no such record. Save VMAF JSON to inspect the report later.

**AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The hosted writer needs local browser storage and compatible H.264 support. It keeps the original frame rate. Leave the box unchecked to download without changing either deck. Larger TS results and HLS ZIPs remain downloads. Save a copy before leaving the working tape. Standard source and container builds omit the optional writer.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Internal TestFlight is at 1.8.19 (65) for iPhone, iPad and Mac Catalyst. The signed and notarized standalone Mac 1.8.19 (34.0) installer is in stability testing. The public Mac disk image remains 1.1.0. The browser controls described above require a newer player than those Apple builds include.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.25.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.25/VideoBench-1.8.25.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.25/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.25/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.25`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.25/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
