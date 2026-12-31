# Ensomnia Labs Perception Studio 1.9.0

VideoBench 1.9.0 · Ask about a recording and recover a browser capture

- **Ask about a report.** In a compatible desktop browser, choose a reading or the whole report. Candle can explain the measurements locally with a model you select. You can read the measurements without a model.
- **Keep a longer capture.** Where supported, record MP4 in browser storage or choose a recording folder. After an interruption, check for a partial MP4 and review its ending before using it.
- **Inspect a transport stream.** The report distinguishes packets observed on the tape from packets counted for a program. Continuity errors and transport error flags alone cannot establish packet loss. The local monitor displays eligible 720 × 480 MPEG-2 video at 4:3 when it has 8:9 pixels and limited-range SMPTE 170M tags.

**Try it.** Open **LLM AI → Models**, download the 297-packet example and open it in **MPEG-TS → Scan B**. Ask “How many continuity errors and TEI flags are in Tape B?” Check the answer against the scan. It shows 2 continuity errors and 3 transport error indicators.

**Optional local answers.** For the desktop browser preview, choose the Qwen2.5 0.5B Instruct Q4_K_M weights and matching tokenizer linked in Models. Allow about 1.45 GiB of WebAssembly memory plus browser overhead. Select **Candle** and send a question or enable **Auto-summary**. Check any interpretation against the readings. The [standalone Mac download](desktop/macos/README.md#local-candle-answers) includes the Candle helper. Model files are separate.

**Recording limits.** Browser storage uses the site quota and can be cleared or evicted. Save a separate copy of important footage. For a chosen folder, check free space yourself and keep all parts together. Recovery depends on how much was written before the interruption.

**Browser AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.9.0/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** TestFlight lists [Perception Studio build 70](desktop/ios/README.md#test-190-70) as **Testing** in **Perception Studio Internal** for iPhone, iPad and Mac Catalyst. The [signed and notarized Mac installer](https://ensomnia.net/lab/downloads/#mac-download) is build 37.0 with player revision `b8f56a58`. It uses local FFmpeg for encoding.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.9.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.9.0/VideoBench-1.9.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.9.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.9.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.9.0`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.9.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.34 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.34) remains available for rollback.
