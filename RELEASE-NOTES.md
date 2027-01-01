# Ensomnia Labs Perception Studio 2.0.0

VideoBench 2.0.0 · Encode to B, verify the output and compare Test Tapes

These notes describe the 2.0.0 source. The last recorded shipped suite is 1.9.4. Check [Downloads](https://ensomnia.net/lab/downloads/) for each channel’s current version and availability.

## Encode and compare

- Choose AVC, HEVC or AV1 in MP4, AVC, HEVC or MPEG-2 in TS, or HLS with AVC/TS or HEVC/fMP4. Support depends on the input, browser, encoder and available storage. The player identifies a playback copy where one is needed. A result on one review file covers only that file.
- The standalone Mac delivery panel can produce H.264 High 4:2:2 and HEVC Main 4:2:2 10 MP4 with the 10-bit 4:2:2 pixel format when the installed encoder supports it. B plays an 8-bit H.264 review. Use Stream info to download the original. Native VMAF verifies the original and binds its report to the displayed copy. File-backed selection can handle originals above 256 MiB when storage and playback permit; native VMAF remains limited to 256 MiB per input. High-precision TS and HLS delivery is folder output only. An 8-bit source cannot recover precision lost upstream.
- Fine Grid and other verified Test Tape pairs can use their recorded picture order after checking both file digests and timestamps. Unrelated inputs still require picture matching. Check the scored counts on each side for partial coverage.

## Web player checks

See the [player guide](https://github.com/groovybits/videobench/blob/suite-v2.0.0/PLAYER.md#full-file) for instructions.

The following 1.9.4 checks used the **Test Tapes** master. They do not establish the status of a 2.0.0 build. Use the decoder reports to check how each file was decoded.

- **AV1 MP4.** B identified the H.264 copy it used for playback. Preview measurements describe that copy. Keep the AV1 original.
- **MPEG-2 TS.** The VMAF check compared the completed transport stream with the master. Scoring requires compatible inputs. A packet scan alone cannot establish picture quality.

## Standalone Mac source

- **Save and recall outputs.** Use **Save to file & load B…** to write to disk and recall up to eight saved outputs on B in the same window. For MPEG-2 TS, check the review label before judging playback.
- **Record RTP to disk.** For longer recordings, use disk recording and monitor the rolling analysis. **Stop & keep sample** retains up to the latest 32 MiB in memory. Check free space before recording.
- **Score saved originals.** Keep the reference on A. Each completed file must fit the native 256 MiB limit and pass codec, picture and color checks. For eligible progressive H.264, HEVC or MPEG-2 transport streams, VMAF reads the saved TS. The 48 MiB temporary playback allowance is separate.
- **Check dependencies.** Native workflows still require external FFmpeg, FFprobe and Python 3. Matched VMAF also needs a compatible FrameAlign build, FFmpeg filters and libvmaf with the 3H model. See the [Mac guide](https://github.com/groovybits/videobench/blob/suite-v2.0.0/desktop/macos/README.md#matched-vmaf).

See [Downloads](https://ensomnia.net/lab/downloads/) for Apple builds and other packages. Each has its own release status.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

When the suite assets and tagged guides are available, download [VideoBench-2.0.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v2.0.0/VideoBench-2.0.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v2.0.0/INSTALL.md#run-from-source) or, when the image is available, use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v2.0.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:2.0.0`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v2.0.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. For rollback, keep a copy of the [1.9.1 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.9.1).
