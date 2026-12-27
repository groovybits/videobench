# Ensomnia Labs Perception Studio 1.4.1

VideoBench 1.4.1 · Automatic scoring after recording to B

With **Analyze on load** enabled, each eligible recording to B starts one new VMAF run against the current A. This works when recording from either deck. Replacing B clears its previous score. Declining the replacement keeps the existing results. Turn off **VMAF after analysis** in Analyzers to skip scoring.

[Open the player](https://ensomnia.net/lab/videobench/) or see [Downloads](https://ensomnia.net/lab/downloads/) for each platform. This update covers the web player, source and container. Apple apps follow their own release schedule.

## Install or upgrade

Download [VideoBench-1.4.1.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.4.1/VideoBench-1.4.1.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.4.1/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.4.1/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.4.1`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.4.1/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the [1.4.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.0) until you can reopen saved work.
