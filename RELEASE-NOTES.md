# Ensomnia Labs Perception Studio 1.8.8

VideoBench 1.8.8 · Choose the soundtrack and inspect receiver rates

- Monitor a compatible AAC track in a local MPEG-TS program. Under **ENC → Audio to keep**, choose the track to save separately. Check the PID when two tracks have the same language.
- See which tracks a terminal command omits even after closing Advanced settings. If a program advertised sound and its final map no longer lists it, the browser holds the destination until you resolve the audio choice.
- Open a timed receiver report under **MPEG-TS → Network timing · IAT**. Reports captured with `--pid` show multiplex, PID packet and payload rates for each complete 250 ms window. A partial window has no measured rate.
- The offline HLS test checks caption timing and AAC packet spacing through TS and fragmented MP4 segments. Continuous playlist playback and automatic language switching remain outside this test.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. These web changes do not update either Apple build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.8.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.8/VideoBench-1.8.8.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.8/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.8/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.8`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.8/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.7 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.7) remains available for rollback.
