[Try VideoBench](https://ensomnia.net/lab/videobench/?v=beta3) · [Roadmap](https://ensomnia.net/lab/roadmap/) · [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.3/HOME.md)

Beta 3 brings the same bridge.14 Rust source to VideoBench, FrameAlign and FFmpeg. The browser can retry gaps in captured thumbnails. The native FFmpeg commands add regional checks on decoded pictures. Explore cadence, gaps, audio, signal graphs and independent decks. Click **Run demo**, then **Cadence** and **Gap** to jump to the missing picture.

On the [fixed native evaluation](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/FIELDS.md), 7,934 of 18,354 eligible pairs matched, up 378 since Beta 2. No previous correct pair was lost. The field-order fix removed 18 wrong development timestamps. In evaluation, 54 target comparisons still produced no pairs. Four incorrect boundary pairs remain on a separate ticker control. Browser captures have different limits.

The release includes VideoBench, FrameAlign, FFmpeg PHAlign with its four alignment filters, RogueDetect and HLS Video Gallery. The web image is available for ARM64 and AMD64. Full-resolution offline analysis is a separate build. Cargo versions are tracked separately.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:0.2.0-beta.3
```

Open http://127.0.0.1:8080/ locally. The same command works with podman. The attached manifest and checksums identify the coordinated build.
