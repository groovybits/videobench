# Ensomnia Labs Perception Studio 1.8.3

VideoBench 1.8.3 · Follow stream bitrates and audio levels

- **Open Streams** with one or two supported MP4 or MOV files. Follow how much data each track uses over time. Compare the payload with the file average, including container overhead.
- **Listen and measure.** See individual waveforms, sample peaks and RMS levels in dBFS for supported mono and stereo tracks. A dash means no reading. Silence reads −∞.
- **Keep your place.** Select a time, switch to Audio or Picture and follow the same deck. Each deck has its own clock. Longer files show a moving 30-second window.

Independent channel readings depend on the decoder and file size. See [measurement limits](https://github.com/groovybits/videobench/blob/suite-v1.8.2/ANALYZERS.md#compare-bitrates). Live transport monitoring remains separate.

**Apple availability.** Internal TestFlight remains at **1.8.0 (60)** on iPhone, iPad and Mac Catalyst. The direct Mac download remains **1.1.0 (27.0)**. Only development builds include the new optional Apple encoder. The browser continues to record H.264 MP4.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.3.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.3/VideoBench-1.8.3.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.3/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.3/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.3`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.3/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.1 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.1) remains available for rollback.
