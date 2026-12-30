# Ensomnia Labs Perception Studio 1.8.31

VideoBench 1.8.31 · Check browser answers and use the original recording on Mac

- **See why a browser suggestion is missing.** Ask about VMAF or scored pictures to see the measured summary when the report has the required readings. The report keeps measured values visible when the local writer cannot provide a verified suggestion. Check **Models** for availability or download status. A file reference or link can prevent submission. The player also distinguishes a 30-second timeout, an empty reply and a number or unit it could not verify. Choose **Measurements** to read the results without a writer.
- **Save the complete transport stream on Mac.** If a selected program plays from an MP4 copy, check **Stream info → Original TS** for the full byte count. Choose **Download** to keep all programs and tracks. Leave the original accessible and choose a folder without a file of the same name.
- **Return to a previous take on B.** Direct AV1 Review keeps up to six takes in a session. Use the B picker to restore a take and its start time. Keep the source files available. If the Mac cannot verify a linked original, the current take stays selected.
- **Encode from the AV1 original on B.** In the standalone Mac app, use a checked AV1 take from direct Review or choose an eligible AV1 MP4 original through the file picker on B. Open **ENC** on B and select **Advanced settings → Encode B to folder**. Check that the panel identifies the AV1 original when an H.264 copy is playing. The folder job keeps both decks and their cues. If the original changes or becomes unavailable, choose it again on B. A playback copy alone cannot restore the link.

**Scope.** Browser suggestions require a compatible local writer. This release adds no model. The Mac workflows above apply to standalone builds made from this source. The signed download and TestFlight update separately.

**Browser AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.8.31/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Invited internal testers can use TestFlight build 66 for iPhone, iPad and Mac Catalyst. Build 66 offers presets for the full-file video target. Numeric entry applies to the web update. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is 1.8.19 (34.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.31.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.31/VideoBench-1.8.31.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.31/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.31/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.31`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.31/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.30 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.30) remains available for rollback.
