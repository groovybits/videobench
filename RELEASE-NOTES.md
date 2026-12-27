# Ensomnia Labs Perception Studio 1.8.6

VideoBench 1.8.6 · One tape for sources and encodes

- Choose **+ Source** to keep a local file. Finished camera takes and local encodes join the working tape automatically. Pick any earlier version on either deck to encode from it.
- Open **TapeDeck → My tapes** to remove inactive copies or save up to 64 entries, subject to available storage. Reopen the set and its active report in the same browser profile. Save before leaving the page. Keep your original files.
- A selected local MPEG-TS program keeps the full multiplex, including other services. Tapes saved with only the selected video keep that limitation.
- After a complete direct download, **Record clip** asks before keeping the file locally. This does not record a live stream or playlist.
- Developers can try a bounded libav remux prototype with generated MP4 and transport fixtures. It is separate from the web encoder.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. The new tape controls are in the web player.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.6.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.6/VideoBench-1.8.6.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.6/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.6/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.6`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.6/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.5 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.5) remains available for rollback.
