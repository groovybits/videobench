# Ensomnia Labs Perception Studio 1.8.22

VideoBench 1.8.22 · Change the frame rate of an HEVC or AV1 MP4 copy

- Start with a short progressive H.264 MP4 tagged limited-range BT.709. Open **ENC** on either deck and choose an 8-bit HEVC or AV1 MP4 preset. Set **Output fps** to an available rate from 23.976 to 60. The destination stays selected.
- The browser checks the encoder and the 3,600-picture budget. If the selected rate becomes unavailable, both decks stay intact. Pick another rate or codec to retry.
- Check **Output details** for the picture count and measured rate. Save the MP4, reopen it on an empty deck and use **Graphs → Range & limits → Analysis range** to inspect a scene.

**Browser requirements.** HEVC and AV1 require compatible encoding and playback. A higher rate repeats pictures. A lower rate drops pictures. The duration stays the same. One compatible AAC track can be copied. Keep the original for captions and other tracks.

**Full file limits.** The hosted writer needs local browser storage and compatible H.264 support. It keeps the original frame rate. Leave the box unchecked to download without changing either deck. Larger TS results and HLS ZIPs remain downloads. Save a copy before leaving the working tape. Standard source and container builds omit the optional writer.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Internal TestFlight is at 1.8.19 (65) for iPhone, iPad and Mac Catalyst. The signed and notarized standalone Mac 1.8.19 (34.0) installer is in stability testing. The public Mac disk image remains 1.1.0. The browser controls described above require a newer player than those Apple builds include.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.22.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.22/VideoBench-1.8.22.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.22/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.22/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.22`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.22/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
