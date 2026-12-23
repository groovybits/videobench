# GroovyVideoBench · Beta 11

Find the packet behind a matched picture. Compare two short MPEG-TS recordings with the [local tools](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.11/transport/COMPARE.md), then open the JSON report in **Streams**. Inspect both clocks, program and PID changes, continuity errors and gaps. Step through splice cues, AVC or HEVC video metadata and supported CEA-608 and CEA-708 captions.

* [Check supported measurements](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.11/transport/FILE-EVIDENCE.md). Use trusted, single-program recordings with 188-byte packets and one MPEG-2, AVC or HEVC video stream. The report generator runs separately. Picture preview requires compatible AVC recordings.
* Caption text export is opt-in. Keep reports local when they contain private information. Teletext signaling does not establish text decoding. OP-47 payload decoding remains unverified.
* Recorded timestamps cannot measure live packet arrival jitter. A splice cue alone cannot prove that an ad aired.

For regular clips, open [GroovyVideoBench](https://ensomnia.net/lab/videobench/), choose **Encode** to make a copy or use **VMAF** and **Run VMAF** on compatible completed local files. [Scoring limits](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.11/NATIVE-VMAF.md) apply.

The [coordinated suite](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.11/suite.json) keeps FrameAlign 0.3.0-beta.10, FFmpeg PHAlign 0.2.0-beta.10 and HLS Video Gallery 1.5.4 unchanged. [Run at home](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.11/HOME.md) · [Changes](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.11/CHANGELOG.md) · [Previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.10)
