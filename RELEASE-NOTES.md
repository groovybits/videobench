# Ensomnia Labs Perception Studio 1.8.32

VideoBench 1.8.32 · Compare H.264 pictures in MP4 and MPEG-TS

- **Check a rate change on B.** After a local H.264 browser encode from A to B, look for **Encoder order**. When the player verifies the submitted pictures and both clips’ timestamps, paired playback, stepping and VMAF use the first output for each retained source picture. The report counts repeated outputs and skipped inputs separately.
- **Compare the picture inside the bars.** When this encoder records the exact fit, preview and scoring use the same picture area. This also works with **Source** or an explicitly unchanged frame rate. The saved MP4 or TS keeps its full frame and bars.

**Try it.** In **Test Tapes → Heavy compression → Encode master**, use the ten-second 24 fps master. Choose H.264, 352×288, 500 kb/s and 50 fps. Try MP4 and MPEG-TS separately. With the full order verified, 240 pairs and 260 repeats account for all 500 output pictures. Choose **Source** instead to check 240 pairs without repeats. The 352×198 picture has 44 rows above and 46 below.

**Limits.** Use a supported browser, start both decks at zero and leave the length at **To end**. Keep the original and its complete result together in this session. Replacing or reopening a file loses the verified link. The player uses this framing only with a verified encoder layout. VMAF requires compatible decoding. Signed Mac downloads and TestFlight update separately.

**Browser AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.8.32/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Invited internal testers can use TestFlight build 66 for iPhone, iPad and Mac Catalyst. Build 66 offers presets for the full-file video target. Numeric entry applies to the web update. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is 1.8.19 (34.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.32.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.32/VideoBench-1.8.32.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.32/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.32/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.32`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.32/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.31 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.31) remains available for rollback.
