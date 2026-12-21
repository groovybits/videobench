# FrameAlign

Christi Kennedy · [Ensomnia Labs](https://ensomnia.net/lab/)

Preliminary Rust library and command-line tool for locating corresponding pictures across video edits. The matcher can withhold ambiguous pictures. A skipped picture alone cannot establish a deletion or a blend. Check coverage before comparing quality scores.

## Command line

Install FFmpeg and ffprobe on PATH for file decoding. The library operates on decoded data without an FFmpeg runtime dependency.

```sh
cargo install framealign --version '=0.3.0-alpha.9-bridge.12' --locked
framealign --phash mean64 --temporal --sadd --check-mixes --recover-overlays \
  --relock --texture --blend-guard --context --guard-replays --guard-chroma \
  reference.mkv candidate.mp4 -o matches.json
```

## Optional audio and A/V timing

```sh
framealign --audio-align reference.mkv candidate.mp4
framealign --av-align reference.mkv candidate.mp4
framealign --audio-fingerprints reference.mkv
framealign --audio-fingerprints reference.mkv candidate.mp4
```

Audio is optional. These commands use the first audio stream in local files and analyze up to 12 seconds per input as 48 kHz mono. A positive lag means later sound in the candidate. A/V timing measures a change relative to a reference. A changing video delay can leave this value unknown. Acoustic anchors are timing proposals only. The CLI reports alignment and diagnostics. Use the [matched FFmpeg filters](https://github.com/groovybits/ffmpeg-phalign/blob/0c3cae55c67f82d3e70e29184126ca17e893f970/AUDIO.md) for downstream picture quality scores.

## Rust library

```toml
[dependencies]
framealign = "=0.3.0-alpha.9-bridge.12"
```

Call `framealign::align_frames` with each input’s packed thumbnails and presentation timestamps in microseconds. Each thumbnail contains 32 × 32 bytes of full-range gray followed by separate 32 × 32 Cb and Cr planes. Provide one timestamp per thumbnail. The limit is 2,048 pictures per side. This is a bounded batch API. The optional enhanced settings correspond to the command above.

[Audio API and limits](https://github.com/groovybits/framealign/blob/43bd22f5d0003c923c0f7919eaceef6b473cfd98/AUDIO.md) · [CLI and examples](https://github.com/groovybits/framealign/blob/43bd22f5d0003c923c0f7919eaceef6b473cfd98/README.md#run-the-five-second-demo) · [FFmpeg integration](https://github.com/groovybits/ffmpeg-phalign/blob/0c3cae55c67f82d3e70e29184126ca17e893f970/BRIDGE.md) · [Research limits](https://github.com/groovybits/ffmpeg-phalign/blob/0c3cae55c67f82d3e70e29184126ca17e893f970/BLEND-METRICS.md)

Copyright (c) 2026 Christi Kennedy. LGPL-2.1-or-later.
