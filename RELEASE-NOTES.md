# Ensomnia Labs Perception Studio 2.0.0

VideoBench 2.0.0 · Encode to B, verify the output and compare Test Tapes

[Open the player](https://ensomnia.net/lab/videobench/) · [Download for Mac](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532.dmg) · [Mac SHA-256](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532.dmg.sha256) · [Linux and source](https://github.com/groovybits/videobench/releases/tag/suite-v2.0.0) · [All downloads](https://ensomnia.net/lab/downloads/)

**Web** runs 2.0.0+b1b9da70. **Standalone Mac** 2.0.0 (40.0) supports Intel and Apple silicon on macOS 14 or later. Apple notarized both the app and disk image. [Mac source](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532-source.zip) · [Source checksum](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532-source.zip.sha256)

**Internal TestFlight** offers 2.0.0 (73) to invited iPhone, iPad and Mac Catalyst testers. [Apple availability](https://ensomnia.net/lab/downloads/#apple-store) lists the separate public store status.

**Try it** · Open Test Tapes and load Fine Grid. Step through the A/B view, then check the picture count beside VMAF. To export your own take, choose ENC and confirm the source and destination. Save the original from B before leaving the session.

## Encode and compare

- Choose AVC, HEVC or AV1 in MP4, AVC, HEVC or MPEG-2 in TS, or HLS with AVC/TS or HEVC/fMP4. Support depends on the input, browser, encoder and available storage. The player identifies a playback copy where one is needed. A result on one review file covers only that file.
- The standalone Mac delivery panel can produce H.264 High 4:2:2 and HEVC Main 4:2:2 10 MP4 with the 10-bit 4:2:2 pixel format when the installed encoder supports it. B plays an 8-bit H.264 review. Use Stream info to download the original. Native VMAF verifies the original and binds its report to the displayed copy. File-backed selection can handle originals above 256 MiB when storage and playback permit. Native VMAF remains limited to 256 MiB per input. High-precision TS and HLS delivery is folder output only. An 8-bit source cannot recover precision lost upstream.
- Fine Grid and other verified Test Tape pairs can use their recorded picture order after checking both file digests and timestamps. Unrelated inputs still require picture matching. Check the scored counts on each side for partial coverage.

## Web player checks

See the [player guide](https://github.com/groovybits/videobench/blob/suite-v2.0.0/PLAYER.md#full-file) for instructions.

On web build `b1b9da70`, all eight output choices reached B and returned VMAF scores for a 10-second, 24 fps **Test Tapes** master in desktop Chrome and WebKit. In separate Chrome download checks, each file or assembled HLS package decoded to 240 pictures with AAC audio.

- **AV1 MP4 and MPEG-2 TS** scored 240 of 240 pictures in both browsers. B can play a labeled copy. Keep the original output for delivery.
- **Check coverage alongside the score.** Eleven of the sixteen comparisons scored every picture. Five AVC results scored 234 to 239 pairs. We checked the timestamps against the media identified in the reports and found all 240 pictures in those outputs. An unmatched picture alone does not show frame loss.
- **Fine Grid** now supports A/B stepping and scored 120 of 120 pairs in both browsers. For the new SD field tests, use the square-pixel BT.709 review pairs for web scoring. Keep the original field clips for inspection.

The 30 paired comparison reels all produced scores in desktop Chrome and WebKit. Twenty-four had full coverage in both. Six had partial coverage. The eight output checks also returned scores in iPhone and iPad Safari simulators. Across all four browser targets, 25 of 32 comparisons covered every picture. The eight output tests used the 10-second master and do not establish support for every input.

## Standalone Mac

- **Save and recall outputs.** Use **Save to file & load B…** to write to disk and recall up to eight saved outputs on B in the same window. For MPEG-2 TS, check the review label before judging playback.
- **Record RTP to disk.** For longer recordings, use disk recording and monitor the rolling analysis. **Stop & keep sample** retains up to the latest 32 MiB in memory. Check free space before recording.
- **Score saved originals.** Keep the reference on A. Each completed file must fit the native 256 MiB limit and pass codec, picture and color checks. For eligible progressive H.264, HEVC or MPEG-2 transport streams, VMAF reads the saved TS. The 48 MiB temporary playback allowance is separate.
- **Check dependencies.** Native workflows still require external FFmpeg, FFprobe and Python 3. Matched VMAF also needs a compatible FrameAlign build, FFmpeg filters and libvmaf with the 3H model. See the [Mac guide](https://github.com/groovybits/videobench/blob/suite-v2.0.0/desktop/macos/README.md#matched-vmaf).

For MPEG-2 TS, the standalone Mac app can play a labeled H.264 copy of a supported encode on B. Direct import through the Mac transport preview is limited to H.264 and HEVC. A successful output check does not establish general MPEG-2 playback.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-2.0.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v2.0.0/VideoBench-2.0.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v2.0.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v2.0.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:2.0.0`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v2.0.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. For rollback, keep a copy of the [1.9.4 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.9.4).
