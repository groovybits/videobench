# Ensomnia Labs Perception Studio 1.4.2

VideoBench 1.4.2 · Keep camera audio in sync when video starts late

REC now accepts supported MOV and MP4 recordings with a verified delay of up to 250 ms before the first picture. The copy starts at that picture, preserves the original frame intervals and keeps compatible AAC audio in sync. If a timing check fails, REC leaves both decks unchanged and explains what to try next.

[Open the player](https://ensomnia.net/lab/videobench/) or see [Downloads](https://ensomnia.net/lab/downloads/) for each platform. This update covers the web player, source and container. Apple apps follow their own release schedule.

## Install or upgrade

Download [VideoBench-1.4.2.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.4.2/VideoBench-1.4.2.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.4.2/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.4.2/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.4.2`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.4.2/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the [1.4.1 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.1) until you can reopen saved work.
