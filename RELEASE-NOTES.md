# GroovyVideoBench · RC1

[Install or update](https://github.com/groovybits/videobench/blob/suite-v0.2.0-rc.1/INSTALL.md) · [Reproduce the review](https://github.com/groovybits/videobench/blob/suite-v0.2.0-rc.1/tests/suite/RC1.md) · [Previous release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.16)

Use GroovyVideoBench to compare a master and its encodes, inspect unmatched pictures, check A/V drift and inspect a transport recording. Run VMAF on finished files. Save the experiment in TapeDeck. Live capture is a bounded sample in the container and Mac build.

The Rust CLI and FFmpeg framealign filter reproduced the previous results across 386 fixed comparisons. In a separate review of two previously unseen sources they returned 3,625 of 5,978 eligible pairs (60.64%). They missed 2,353 and returned zero wrong or extra pairs in that review. A missing match alone does not prove a dropped frame. Browser previews sample pictures differently.

The ZIP contains source. The container supports Linux AMD64 and ARM64. Local Mac build 17.0 uses the same player. FrameAlign 0.3.0-beta.10, FFmpeg PHAlign 0.2.0-beta.10 and TapeDeck 1.6.0 remain pinned.
