# Ensomnia Labs Perception Studio 1.8.33

VideoBench 1.8.33 · Review an HEVC Main MP4 on B

- **Compare the pictures you encoded.** On a compatible browser, encode a complete H.264 MP4 from A to B as HEVC Main MP4. Look for **Encoder order**. When the player verifies both picture clocks and the saved file, paired playback, stepping and VMAF use the first output for each retained source picture. Repeated outputs and skipped inputs appear separately.
- **Check the active picture.** When the browser encoder records the exact fit, preview and scoring compare the picture inside the bars. This also applies at **Source** frame rate. The saved MP4 keeps the full frame.

**Try it.** On A, open a short, upright, progressive H.264 MP4 tagged limited-range BT.709. Choose **ENC → Advanced settings → Delivery preset → MP4 · HEVC · 8-bit · Source**. Set **Output fps** to 50 for a 24 fps clip. Keep both starts at zero and the length at **To end**. For a two-second clip with 48 source pictures, expect 48 pairs and 52 repeats. Use **Save MP4** and check the measured rate and frame size in **Output details**.

**Limits.** Browser HEVC requires a compatible encoder and decoder. If the encoder cannot confirm limited-range BT.709, the player leaves both decks intact. Keep both files loaded for paired review. Replacing or reopening either file loses the verified order. This change covers HEVC Main in MP4 only. Signed apps and TestFlight update separately.

**Browser AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.8.33/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** TestFlight lists [Perception Studio 1.8.31 (67)](desktop/ios/README.md#test-1831-67) as **Testing** in **Perception Studio Internal** for iPhone, iPad and Mac Catalyst. Build 66 offers presets for the full-file video target. Numeric entry applies to the web update. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) remains at 1.8.30 (35.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.33.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.33/VideoBench-1.8.33.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.33/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.33/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.33`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.33/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.32 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.32) remains available for rollback.
