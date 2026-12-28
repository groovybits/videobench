# Ensomnia Labs Perception Studio 1.8.16

VideoBench 1.8.16 · Camera framing and pixel shape

- Camera preview shows the reported dimensions and aspect ratio. Tape thumbnails show the whole picture.
- When the source dimensions are known, **ENC** tells you where to expect black bars. A 4:3 capture stays centered inside a widescreen output.
- The direct H.264 reader checks for conflicting pixel shapes before converting eligible anamorphic movies. Use the original if a previous export looks stretched.
- The local FFmpeg queue records how it scales and pads a picture for an explicit target size.
- The current limits on source length and file size stay the same.

**Apple availability.** TestFlight 1.8.12 (63) remains available to internal testers on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. Apple app updates are distributed separately.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.16.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.16/VideoBench-1.8.16.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.16/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.16/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.16`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.16/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.15 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.15) remains available for rollback.
