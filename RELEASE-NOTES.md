# GroovyVideoBench · Beta 9

Compare a reference with up to six encodes. Return to a completed comparison without repeating it. Save the active sources as a local tape and reopen the comparison with its timing information. The Mac reader now skips empty edits while preserving recorded black frames.

## Compare picture quality

Build [the paired tools](RELEASE.md) with libvmaf and run the [native workflow](NATIVE-VMAF.md) on supported SDR files.

```sh
framealign --vmaf -o quality.json reference.mp4 encode.mp4
```

Open the report in GroovyVideoBench. Check how much of each input matched before comparing scores. The CLI scores accepted pairs only. The browser alone does not compute full-resolution VMAF.

## Delivery and limits

The Rust-backed FFmpeg filter distinguishes planned pairs from dispatch. A downstream filter can trim either output independently. Check the final output for the number of pictures saved. The native matcher keeps its previous matching defaults. Browser frame delivery can vary with the decoder.

[Source versions](suite.json) · [Changes and reproducible examples](CHANGELOG.md) · [Previous release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.8.1)
