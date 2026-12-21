## Ensomnia Labs video tools · Beta 1

[Recovery examples and checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.1/RELEASE.md) · [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.1/HOME.md) · [Roadmap](https://ensomnia.net/lab/roadmap/)

For two finished files with a long lead-in or insertion, opt into a wider search when local tracking leaves gaps. FrameAlign reuses the prepared descriptors. A retry must retain the previously accepted local pairs and confirm the additions.

* In the native CLI use `--sadd --file-recovery`. Leave `--global` and `--relock` off.
* In the patched FFmpeg `framealign` or `avalign` filter use `file_recovery=1`. This option and `relock=1` are mutually exclusive. Use only with completed local files. The filters still buffer the bounded inputs.
* A short local capture with missed presentations gets one slower retry on that deck. The browser matcher still uses the previous WebAssembly build. The home player image serves the browser workbench and queue. Build the native tools separately from the pinned source for the new option.

## What the tests established

Beta 1 includes the Alpha 3 file-recovery changes and the first frozen A/V comparison. In 30 targeted comparisons, conditional recovery returned 3,204 of 3,204 eligible pairs with no extras. Unconditional relock returned 3,192 eligible and 83 extra pairs. On 24 different compressed comparisons, both found 1,527 of 1,888 eligible pairs (80.88%). Both still accepted 17 altered and 12 ambiguous repeat positions.

In the [equal-budget experiment](https://github.com/groovybits/ffmpeg-phalign/blob/ff44b10ac50e455a1063efc868adc112aa92d015/crate-test/BETA-AV.md), audio added 21 correct proposals over picture-only search. All came from one low-motion frame-rate conversion. Both experimental searches admitted extra repeats, so the new proposals stay out of VMAF and other scores.

The native tools use source builds. This release does not update crates.io. The Gallery run skipped PHP-dependent checks and HDR conversion. See [the verification record](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.1/RELEASE.md#verification-scope) for scope, limits and commands.

## One release, five projects

[VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.1) · [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-beta.1) · [FFmpeg PHAlign and audio filters](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-beta.1) · [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-beta.1) · [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-beta.1)

The manifest distinguishes the native source versions from the browser matcher. Consult the release checks for limits on interpretation. Physical iPhone validation, Firefox, HDR and clean container installs remain Beta 2 work.
