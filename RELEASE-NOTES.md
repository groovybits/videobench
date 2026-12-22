[Try VideoBench](https://ensomnia.net/lab/videobench/?v=beta4) · [Roadmap](https://ensomnia.net/lab/roadmap/) · [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/HOME.md)

Beta 4 targets clips where very little moves. The Rust CLI and Rust-backed FFmpeg filters can use changes on both sides of a picture to find a first match. For a cut that changes the frame rate by a factor of two, optional sound can support timing while the pictures confirm the match.

[Fixed evaluation](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/beta4/RESULTS.md) rose from 43.23% to **45.24%**. Both native tools kept all 7,934 prior pairs and added 370 with no incorrect additions. Empty comparisons fell from 54 to 39. On a [separate generated cut](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/audio-assist/RECOVERY.md), matching sound recovered 24 of 39 originals, up from three. Results apply to the tested clips.

[Compare picture-only and audio-assisted commands](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/RELEASE.md#optional-audio) · [Fixed benchmark and separate audio checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/RELEASE.md#verification-scope)

VideoBench compares captured thumbnails in your browser. Choose **Run demo**, then **Cadence** and **Gap** to inspect a missing picture. For full-resolution checks, use the native commands in **Filters** and **Quality**. The player image and offline analysis build are separate.

The shared tag covers VideoBench, FrameAlign, FFmpeg PHAlign with its four alignment filters, RogueDetect and HLS Video Gallery. The [manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/suite.json) identifies source revisions and Cargo versions.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:0.2.0-beta.4
```

Open http://127.0.0.1:8080/ locally. The same command works with podman. The attached manifest and checksums identify the coordinated build.
