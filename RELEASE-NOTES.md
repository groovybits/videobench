# Ensomnia Labs Perception Studio 1.8.29

VideoBench 1.8.29 · Check selected sound before Mac delivery and read the saved HEVC level

- **Check the audio before saving.** In the standalone Mac editor, open an original MP4 or MOV. Advanced settings list the selected audio track and the tracks that will be left out when the file can be read. Check the index even if both tracks have the same language. If a requested track is missing, choose another or select **No audio**.
- **Read the finished picture settings.** After a supported browser HEVC MP4 encode, open **Output details → Video** for the level recorded in the file. This can differ from the level requested from the encoder. The original codec identifier stays visible.
- **Keep the previous result handy.** After a browser encode, you can reopen the external FFmpeg choices without losing the Save action for the current take.

**Scope.** The standalone editor changes apply to builds made from this source. Installed Mac apps and TestFlight update separately. Browser HEVC still requires a compatible encoder and a confirmed color format. Inspect the actual output before delivery.

**AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.8.29/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Invited internal testers can use TestFlight build 66 for iPhone, iPad and Mac Catalyst. Build 66 offers presets for the full-file video target. Numeric entry applies to the web update. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is 1.8.19 (34.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.29.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.29/VideoBench-1.8.29.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.29/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.29/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.29`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.29/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.28 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.28) remains available for rollback.
