# Ensomnia Labs Perception Studio 1.4.4

VideoBench 1.4.4 · Check graph exports and open measurements from the report

- **Graph exports.** In **Graphs → Range & limits**, choose **Set in** and **Set out**. Zoom changes the visible **Window**. The times under **Selected** stay fixed. Check the deck, measurement, unit and row count before choosing **Save range CSV**. The file includes both endpoints and leaves missing values blank.
- **Report links.** In **Report → Results at a glance**, use **Check against measurements** to open a VMAF score or inspect a packet error. The links work with **Auto-summary** off and stay available if you stop the writer. A new report replaces the old links.

[Open the player](https://ensomnia.net/lab/videobench/) or see [Downloads](https://ensomnia.net/lab/downloads/) for each platform. This update covers the web player, source and container. Apple apps follow their own release schedule.

## Install or upgrade

Download [VideoBench-1.4.4.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.4.4/VideoBench-1.4.4.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.4.4/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.4.4/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.4.4`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.4.4/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep your previous download ([1.4.3 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.3), [1.4.2 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.2) or [1.4.1 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.1)) until you can reopen saved work.
