# Ensomnia Labs Perception Studio 1.8.30

VideoBench 1.8.30 · Check the soundtrack in a saved movie or a transport stream

- **Find out why the picture is silent.** When a selected MPEG-TS program has only an unsupported audio track, the player shows its type and packet identifier (PID) before playback. A program with no listed audio gets a separate message. If several tracks include AAC, choose one under **Listen A** or **Listen B**. Choose the track to save separately under **ENC → Audio to keep**.
- **Keep the selected audio language on Mac.** The standalone Mac writer checks the selected track’s language in direct H.264 and HEVC MP4 exports, including temporary movies for B. For H.264, **Stop and Save** checks the partial file under its final name. A track with no declared language can still carry sound.

**Scope.** The Mac changes apply to builds made from this source. Check the version in your installed app. TestFlight and the standalone installer update separately. The player still needs compatible AAC for listening to a transport program.

**AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.8.30/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Invited internal testers can use TestFlight build 66 for iPhone, iPad and Mac Catalyst. Build 66 offers presets for the full-file video target. Numeric entry applies to the web update. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is 1.8.19 (34.0). It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.30.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.30/VideoBench-1.8.30.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.30/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.30/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.30`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.30/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.29 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.29) remains available for rollback.
