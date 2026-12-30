# Ensomnia Labs Perception Studio 1.8.27

VideoBench 1.8.27 · Set the picture rate and check the finished broadcast file

- **Choose the output on either deck.** For a compatible 1080p H.264 MP4 with AAC, use **ENC → Custom fps · 720p or 1080p → Full file**. Choose the frame size, frame rate, H.264 profile, maximum level, video target and keyframe spacing. The player checks each combination.
- **Read three different rates.** Compare your target with the average encoded H.264 rate and the complete TS file average, including audio and packet overhead. A constant video rate request can still vary by browser and scene.
- **Keep a version on B.** The custom path can select a verified TS up to 256 MiB on B when storage and playback allow. Above 96 MiB it needs space for a recovery copy. The original-rate path still loads up to 96 MiB. Use **Save TS** for a separate copy or **Save HLS ZIP** for a local playlist and segments.

**Scope.** This full-file option requires a player with the optional writer installed. The available controls depend on the source, storage and H.264 encoder. Check the version on each device. The package does not update an installed Apple app.

**AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Invited internal testers can use TestFlight build 66 for iPhone, iPad and Mac Catalyst. In the beta, check the Browser encoder for Full file on eligible devices. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is 1.8.19 (34.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.27.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.27/VideoBench-1.8.27.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.27/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.27/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.27`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.27/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
