# Ensomnia Labs Perception Studio 2.1.0

VideoBench 2.1.0 · Play MPEG-2 transport streams and keep the original recording

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/) · [Full-file comparison guide](https://github.com/groovybits/videobench/blob/suite-v2.1.0/PLAYER.md#full-file) · [Mac setup](https://github.com/groovybits/videobench/blob/suite-v2.1.0/desktop/macos/README.md)

## Try a broadcast recording

1. Load an MPEG-2 transport stream on A or B. Open **MPEG-TS** and scan the original recording.
2. For a multiplex, choose the program and inspect the video and audio PIDs. Play the deck, pause and step through motion. Check the field order and displayed aspect ratio on interlaced material.
3. Select the deck’s speaker to listen. For a comparison, load the other tape and choose **A/B**. A score requires verified matching frames.
4. Open the stream information on the deck to download the original when available. A labeled review copy can differ from the delivery file.

## What changed

- Review supported progressive and interlaced MPEG-2 video, including reordered pictures and anamorphic displays. Tests include 480i, 576i, 720p and 1080i material.
- Monitor selected AAC, MP2 and AC-3 tracks on eligible recordings. A stalled audio clock now leaves picture playback available and explains the loss of monitoring.
- Keep loaded takes when an empty file is selected. Preserve the intended original when exporting an AV1 take. Clear stale scores after replacing a take.
- Read the correct frame rate and duration from eligible reordered AVC MP4 files when the header overstates the length by one frame. The sample clock and edit must corroborate the duration.
- Distinguish preview sampling and scored pictures. A partial match alone cannot establish a dropped frame.

## Limits

Picture, audio monitoring and VMAF have separate requirements. Some damaged or unsupported streams can only be inspected. A deinterlaced preview does not make an interlaced original eligible for progressive VMAF. Audio monitoring depends on the track layout and playback environment. Use the version in your player and the [download listings](https://ensomnia.net/lab/downloads/) to check which build is available on each platform.

## Install or upgrade

Download [VideoBench-2.1.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v2.1.0/VideoBench-2.1.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v2.1.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v2.1.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:2.1.0`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v2.1.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. For rollback, keep a copy of the [2.0.0 suite](https://github.com/groovybits/videobench/releases/tag/suite-v2.0.0).
