## Ensomnia Labs video tools · Beta 2

[Evidence and limits](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.2/RELEASE.md) · [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.2/HOME.md) · [Roadmap](https://ensomnia.net/lab/roadmap/)

Open the [VideoBench demo](https://ensomnia.net/lab/videobench/). Scrub the new activity traces to see when a whole picture changes or a single region starts moving. Use **Detail ×8** for small changes. The displays and CSV retain each deck’s clock even with unrelated footage. A blank interval means evidence is missing. Check the [signal guide](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.2/SIGNALS.md#perceptual-activity) before interpreting a quiet run as a freeze.

* The native signals report adds whole-picture and regional changes on each source. Version 1 imports remain supported.
* More consistent browser thumbnails brought the Firefox demo from 20 to all 23 expected pairs. Short downloaded clips can retry capture from memory when callbacks are missed.
* Beta 1 native pins are unchanged. The rerun found 3,204 / 3,204 eligible pairs on targeted controls and 1,527 / 1,888 (80.88%) on the frozen compressed set. There were also 17 altered and 12 ambiguous accepted positions on the latter. Activity and experimental audio proposals stay outside scoring. No new Cargo versions.

**Open before RC.** Headless Firefox missed frames on 30 fps portrait video. Physical iPhone testing, full memory profiling, additional HDR peak checks and independent clean installs remain open. See the [verification record](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.2/RELEASE.md#verification-scope) for test scope and exceptions.

## One release, five projects

[VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.2) · [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-beta.2) · [FFmpeg PHAlign and audio filters](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-beta.2) · [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-beta.2) · [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-beta.2)
