# GroovyVideoBench · Beta 13

Open **Report** to see what each deck needs. Use **TapeDeck** to reopen saved work. Load a local master in A and a copy in B. Choose **Compare clips → Report → GSI 🇺🇸 → Explain results** to find the largest measured difference between paired preview pictures.

* [Review scenes and gaps](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/ANALYZERS.md#inspect-gap-pictures). Inspect the pictures and clocks around an unmatched sample. **Show gaps** plays available unpaired pictures without counting them in the score.
* [Try two bitrates](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/EXPERIMENTS.md#test-two-bitrates). Save the measured pair and rates in TapeDeck, review the settings and decide whether to run both encodes. Compare the same reference pictures and check coverage first.
* [Select a recorded MPEG-TS program](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/ANALYZERS.md#choose-a-transport-program). Choose the video PID for each browser deck. The player decodes a video-only copy and keeps the original packet scan for inspection.
* [Check local model support](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/ANALYZERS.md#local-model-setup). Optional models help prioritize observations. The measurements work without a model.

[Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/HOME.md) · [Mac build 13.0 source](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/desktop/macos/README.md) · [Changes](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/CHANGELOG.md) · [Previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.12)

The [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.13/suite.json) keeps FrameAlign 0.3.0-beta.10 and FFmpeg PHAlign 0.2.0-beta.10. TapeDeck uses the updated HLS Video Gallery 1.5.4 source. The release ZIP contains source files. VMAF runs on completed recordings.
