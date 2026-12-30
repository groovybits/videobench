# Ensomnia Labs Perception Studio 1.8.28

VideoBench 1.8.28 · Enter a target bitrate for full-file H.264

- **Choose the video rate on A or B.** On the web, open **ENC → Custom fps · 720p or 1080p → Full file** for a compatible H.264 MP4 with AAC. Under **Video target**, choose **Custom · kb/s** and enter a whole number from 3000 through 12000. Press Enter or leave the settings area to review it. The four presets are still available.
- **Check the result.** For example, 5275 requests 5.275 Mb/s of video. The browser may produce a different average. Compare **Encoded H.264 avg** with **TS file avg**, which also includes sound and transport overhead.
- **Keep the take.** Select the B option before encoding to keep an eligible result alongside the previous version. Save the TS or download the same recording as an HLS ZIP.

**Scope.** This full-file option requires a player with the optional writer installed. The available controls depend on the source, storage and H.264 encoder. Check the version on each device. The package does not update an installed Apple app.

**AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Invited internal testers can use TestFlight build 66 for iPhone, iPad and Mac Catalyst. Build 66 offers presets for the full-file video target. Numeric entry applies to the web update. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is 1.8.19 (34.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.28.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.28/VideoBench-1.8.28.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.28/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.28/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.28`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.28/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
