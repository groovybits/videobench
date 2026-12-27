# Ensomnia Labs Perception Studio 1.8.1

VideoBench 1.8.1 · Record from a camera MOV

- **Record a phone clip.** Load a QuickTime MOV on A, choose **Record → Balanced** or **Smaller file** and save a copy to B. The web player now handles more portrait recordings, reordered frame times and compatible AAC audio. Check the recording status for any conversion before saving your copy.
- **Set the analysis length.** Enter seconds or a duration such as `00:01:30`. For frame precision, select the rate and enter timecode. Invalid entries leave the previous length in place.
- **Ask a question on the phone.** Open **LLM AI** on the web to ask about the measurements. Apple Writing Tools stays available as a separate choice.

**Apple availability.** This patch updates the web player, source and container. Internal TestFlight remains at **1.8.0 (60)** on iPhone, iPad and Mac Catalyst. The direct Mac download remains **1.1.0 (27.0)**. To use the camera fix today, open the web player.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.1.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.1/VideoBench-1.8.1.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.1/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.1/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.1`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.1/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.0) remains available for rollback.
