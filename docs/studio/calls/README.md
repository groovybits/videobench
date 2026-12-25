# Perceptual Studio function maps

[Editable draw.io](../site/Perceptual-Studio-Calls.drawio) · [Vector PDF](../site/Perceptual-Studio-Calls.pdf) · [Function and record index](index.md) · [Published manuals](https://ensomnia.net/lab/manuals/)

The drawings follow the picture matching and quality measurement paths in VideoBench, FrameAlign and ffmpeg-phalign at `suite-v0.7.0`. Select a block to open its source line. Arrows identify calls, events, transfers, conditions and returns. Follow the arrowheads as the rows change direction. A block may represent a type, field or intermediate value inside a function. Adjacency alone does not imply a direct call.

| Sheets | What to follow |
| --- | --- |
| FC-01 | Choose the preview, browser scoring, native original or native prepared route. |
| FC-02–03 | Trace sample windows and transferred buffers into Wasm, then read the six-word pair records back into JavaScript. |
| FC-04–05 | Trace Rust feature preparation, reciprocal tracking, conditional file recovery and cadence. |
| FC-06–07 | Follow the browser worker's two messages, full-picture replay and VMAF scoring. |
| FC-08–09 | Follow the Swift request into Python, the eligible original-file CLI route, FFmpeg activation and output pads. |
| FC-10 | Follow prepared NUT files through a separate Rust comparison and a selection graph. |
| FC-11 | Follow logs and quality JSON back through validation, source checks and the display. |
| FC-12–14 | Inspect regional and batch ABI choices, data layouts, borrowed buffers and callback paths. |
| FC-15 | Trace a missing frame across the Wasm worker and native report. |

## Reading a result

For dense score row `k`, read `alignment.pairs[k]` as `[i,j,distance]`. Look up picture `i` in reference A and picture `j` in candidate B. When source clocks are present, read `times_us[0][i]` and `times_us[1][j]`. The native filter assigns a new PTS to the scored output. That PTS cannot identify the original frame after a gap.

The web build uses the [bundled Rust revision](https://github.com/groovybits/videobench/blob/suite-v0.7.0/matcher/README.md). A browser working on preview samples may produce a different map from a file decoder. The Mac bridge sends settings to the helper even when the options object is empty. Its original-file route has a restricted input profile. The separate prepared route uses the CLI map to select frames before scoring.

## Reproduce the worked example

Use Node with ES modules and worker threads, FFmpeg with libx264, and a configured FrameAlign 0.7.0 installation with ffmpeg-phalign, FFprobe and VMAF models. From this directory pass the root of a VideoBench suite-v0.7.0 checkout to the test.

```sh
node trace.mjs /path/to/tagged/videobench
```

The test generates synthetic pictures in a temporary directory, drops zero-based reference frame 5, parses the native CLI report with VideoBench and invokes the bundled Wasm worker under Node. It checks all source index pairs. Frame distances and metric values can vary with encoder and scaling builds. FC-15 records one run. Browser playback, the macOS UI and the prepared scoring route are traced statically. The diagrams cover the application integration boundaries and selected internals, excluding general FFmpeg and libvmaf implementation details.

## Maintain the drawings

Use Python 3 with ReportLab 4.4.9. Edit [calls.txt](calls.txt) to retain changes across regeneration. Each record supplies a file key and line, title, description and incoming connection. The symbols in [draw.py](draw.py) resolve file keys. Every five records form one row. Lines beginning with a plus add routes between grid references.

```sh
python3 draw.py
mv Perceptual-Studio-Calls.drawio Perceptual-Studio-Calls.pdf ../site/
python3 verify.py
```

Pass the parent of the three tagged clones to verify.py to check the [source inventory](sources.txt). The [connection list](connections.json) contains block metadata by grid location and labeled links. Follow the [manuals publication procedure](../README.md) after review.
