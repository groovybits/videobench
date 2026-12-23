# GroovyVideoBench · Beta 12

Compare a master and an encode at different resolutions. Open [Alpine Light](https://ensomnia.net/hls-video-gallery/bench.html#tape-alpine), load both clips and choose **VMAF → Run VMAF**. The browser and Mac fit the encode to the reference for this offline measurement. Check the accepted pair count beside the scores.

* [Picture and sound](https://ensomnia.net/lab/videobench/) · Inspect near-black and still intervals on either deck. Follow a paired moment or inspect an unpaired section. Compare audio and switch speakers.
* [Picture preparation](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.12/PICTURE-QUALITY.md) · Set field order and output cadence, fit the display grid and check range. The CLI traces level excursions, precision clues, blocky regions and motion detail. The timing view keeps clock gaps separate from scoreable pairs.
* In the Mac MPEG-TS tab, follow the selected program back to original packet positions. Unknown timestamps stay unlinked.
* [Formats and measurements](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.12/tests/broadcast/BROADCAST.md) · Review generated MXF, SD and HD checks and the separate browser and native limits. PQ and HLG are outside this SDR scoring profile. The indicators can miss defects.
* [Offline VMAF](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.12/NATIVE-VMAF.md) · Check supported files and the scoring model. Scores describe accepted pairs only. Never use the scoring pass for live feed switching.

The [suite](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.12/suite.json) retains FrameAlign 0.3.0-beta.10, FFmpeg PHAlign 0.2.0-beta.10 and HLS Video Gallery 1.5.4. [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.12/HOME.md) · [Changes](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.12/CHANGELOG.md) · [Previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.11)
