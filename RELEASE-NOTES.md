# Ensomnia Labs Perception Studio 1.8.21

VideoBench 1.8.21 · Inspect a finished recording on B

- Choose **ENC** on either deck, set **To** to **B**, then open **Full file**. Check **Add the TS to this tape and select it on B**. After verification, a compatible MPEG-TS file up to 96 MiB becomes the selected B version without a download. Use the tape menu to return to an earlier version.
- For a fresh H.264 movie, choose **Advanced settings → Rate control → Constant bitrate** when your browser supports it. Compare the target with the measured video average under **Output details**. The transport stream has its own overhead and rate.
- Open **Graphs** after the picture scan. Numbered sections mark likely scenes. The current scene follows the cursor. A flash stays in its scene. Use **Range & limits → Analysis range** to inspect one section.

**Full file limits.** The hosted writer needs local browser storage and compatible H.264 support. It keeps the original frame rate. Leave the box unchecked to download without changing either deck. Larger TS results and HLS ZIPs remain downloads. Save a copy before leaving the working tape. Standard source and container builds omit the optional writer.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Internal TestFlight is at 1.8.19 (65) for iPhone, iPad and Mac Catalyst. The signed and notarized standalone Mac 1.8.19 (34.0) installer is in stability testing. The public Mac disk image remains 1.1.0. The browser controls described above require a newer player than those Apple builds include.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.21.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.21/VideoBench-1.8.21.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.21/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.21/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.21`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.21/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
