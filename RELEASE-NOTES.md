# Ensomnia Labs Perception Studio 1.4.3

VideoBench 1.4.3 · Find recently saved tapes

Choose **Recent ↓** in TapeDeck or Test Signals to see tapes saved in this browser, newest first. Each new tape shows its save time. TapeDeck highlights the tape after confirming it appears in the list. If the save succeeds but the list cannot refresh, reopen TapeDeck before saving again. Choose **Load** to restore the clips, start times and analysis length. For a rated comparison, open **Report → Saved personal ratings**.

[Open the player](https://ensomnia.net/lab/videobench/) or see [Downloads](https://ensomnia.net/lab/downloads/) for each platform. This update covers the web player, source and container. Apple apps follow their own release schedule.

## Install or upgrade

Download [VideoBench-1.4.3.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.4.3/VideoBench-1.4.3.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.4.3/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.4.3/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.4.3`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.4.3/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep your previous download ([1.4.2 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.2) or [1.4.1 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.1)) until you can reopen saved work.
