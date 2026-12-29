# Ensomnia Labs Perception Studio 1.8.18

VideoBench 1.8.18 · Compact tape decks and full-file exports

- Light Silver is the new default. Brushed gray panels and silver keys frame light dials with dark readings. Saved finish choices take precedence. Macroblock uses a new arrangement of colored tiles each time the player opens.
- Choose videos from the cassette itself. The web player can preload up to six local videos on either deck. The URL bar opens in place, with link requirements under **i**.
- Play, encode or analyze directly on A or B. On wide desktops the tapes stack to the left of the picture with analysis on the right. Phones keep both tapes above the picture. The scrub bar and shared playback keys sit together below it.
- Keep both decks loaded while saving a full H.264 transport stream or a local HLS ZIP. On a compatible build, load an eligible 1080p MP4 or MOV, choose **ENC** on that tape and select **Full file**.
- Review storage, picture framing, AAC track and omissions before encoding. Scan a saved TS up to 256 MiB on B or inspect a larger file up to 8 GiB as a packet summary.
- Standalone Mac source builds can now stop a supported H.264 job early, check the partial MP4 and load the result on B. Cancel still discards unfinished work.

The full-file option needs the separate writer, local browser storage and compatible H.264 support. The standard source server and container omit the writer by default. If a browser reports an unsupported picture range, keep the original and try Chrome. The shorter **Encode MPEG-TS → B** route has separate limits.

**Apple availability.** Invited testers have 1.8.16 (64) on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. Both use earlier controls. The new standalone save option requires an updated Mac build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.18.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.18/VideoBench-1.8.18.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.18/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.18/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.18`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.18/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.17 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.17) remains available for rollback.
