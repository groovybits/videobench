# Ensomnia Labs Perception Studio 1.8.17

VideoBench 1.8.17 · Controls on each tape

- Choose **ENC** on A or B. The encoder starts with that tape as **From** and the other tape as **To**. Check both before replacing anything. An empty tape asks you for a source.
- Choose **Analyze** on a tape to inspect it alone. **Compare A/B** checks the two clips together.
- The monitor sits between the tapes on wide screens and under both tapes on smaller ones. Use the playback keys under the picture to step, return to the start, play or pause, and loop.
- Standalone Mac source builds include **Save to file & load B** for supported single files. Inspect the saved file on B before requesting a still or playback. The 48 MiB temporary transfer limit still applies to inline copies.

**Apple availability.** Invited testers have 1.8.16 (64) on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. Both use earlier controls. The new standalone save option requires an updated Mac build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.17.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.17/VideoBench-1.8.17.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.17/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.17/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.17`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.17/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.16 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.16) remains available for rollback.
