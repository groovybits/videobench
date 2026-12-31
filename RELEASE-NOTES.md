# Ensomnia Labs Perception Studio 1.9.1

VideoBench 1.9.1 · Set up local answers and inspect transport streams

- **Set up AI on a Mac.** In the standalone desktop app, open **LLM AI → Models → Set up AI on this Mac**. VideoBench checks for Ollama and Qwen3 4B Instruct. If both are missing, the full download is about 2.74 GB. Review the offer before continuing. Cancel during setup or retry later. A sample check must pass before the app shows Ready. Remember saves the model name only when requested.
- **Check what answered.** Ask about a section or the whole report. Measurements stay visible if a model fails its checks. On the hosted player you can explicitly pair with a trusted helper. A failed request explains how to retry. Phone browsers keep the large model off to avoid tab reloads.
- **Choose a take.** Either ENC key starts with A when loaded. With only B loaded, the selected B take becomes the source. Check From before encoding. The player explains when the current device or recording cannot use a preset.
- **Inspect MPEG-TS.** TR 101 290 shows selected checks. SCTE-35 shows cue information and SEI shows video metadata when available. Direct cue and AVC SEI details require a supported stable single-program stream up to 8 MiB. The packet scan accepts up to 256 MiB. The checks do not establish full compliance.

**Try it.** Open **LLM AI → Models**, download the 297-packet example and open it in **MPEG-TS → Scan B**. Ask “How many continuity errors and TEI flags are in Tape B?” Check the answer against the scan. It shows 2 continuity errors and 3 transport error indicators.

**Optional local answers.** In a compatible desktop browser choose **Download & use** for the 498 MB Candle model and tokenizer, or import your own matching pair. Use **Measurements** when memory is limited. The website cannot install Mac software. Connecting to a helper and enabling written answers are separate choices.

**Recording limits.** Browser storage uses the site quota and can be cleared or evicted. Save a separate copy of important footage. For a chosen folder, check free space yourself and keep all parts together. Recovery depends on how much was written before the interruption.

**Browser AV1 input limits.** Use an upright, progressive Main 8-bit 4:2:0 recording with square pixels and explicit limited-range BT.709. Each sample must display one picture. This path supports up to HD, 60 fps, 120 seconds and 3,600 pictures including hidden dependencies. It requires a compatible browser decoder. The encoder settings and standalone Mac decoder are unchanged.

**Full file limits.** The custom option accepts eligible local inputs up to 256 MiB. Use **Original fps · 1080p** for larger eligible sources. Save any download-only result before leaving the panel. The standard local server and container leave both optional writers off. See the [full-file guide](https://github.com/groovybits/videobench/blob/suite-v1.9.1/PLAYER.md#full-file) for audio, storage and recovery limits.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Standalone Mac and internal TestFlight builds are distributed separately. Check [Downloads](https://ensomnia.net/lab/downloads/) for the build available on your platform. The Mac setup described above is specific to the standalone app.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.9.1.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.9.1/VideoBench-1.9.1.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.9.1/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.9.1/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.9.1`. The [FrameAlign](https://crates.io/crates/framealign) and [FFmpeg PHAlign](https://crates.io/crates/ffmpeg-phalign) crates remain at 1.1.0 because their packaged files have not changed. TapeDeck also remains at 1.1.0. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.9.1/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.34 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.34) remains available for rollback.
