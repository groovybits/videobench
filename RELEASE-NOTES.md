# Ensomnia Labs Perception Studio 1.8.7

VideoBench 1.8.7 · Test Tapes and clearer reports

- Open **Test Tapes** above the decks and choose a sample. Start with the **Quick test card**, or pick a broadcast tape to inspect programs and captions.
- Find **Multiplex bitrate** under **MPEG-TS**. In **Tools**, open **Media reports** to view full-resolution measurements.
- Bookmarks still open the tape shelf and saved report viewer. Existing tapes and report files keep their formats.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. The updated labels are in the web player.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.7.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.7/VideoBench-1.8.7.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.7/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.7/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.7`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.7/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.5 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.5) remains available for rollback.
