# Ensomnia Labs Perception Studio 0.2.0

**Light, sound, context.**

Compare picture, sound and metadata in **VideoBench**. Save experiments in **TapeDeck**. Use **FrameAlign** or the **FFmpeg filters** to run the same matching engine in a pipeline.

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0/INSTALL.md) · [Run an experiment](https://github.com/groovybits/videobench/blob/suite-v0.2.0/EXPERIMENTS.md)

Start with **Run demo** and **Play**, or load a master on A and an encode on B. Review accepted pairs, inspect gaps and compare audio timing. Keep alternate encodes and your ratings in TapeDeck. Run VMAF on completed files and read its coverage alongside the score.

Use Docker or Podman on Linux AMD64 or ARM64, or build the Mac app from source. The container and Mac build can take bounded live samples. Local file comparisons run on your device. Optional remote inputs and storage contact their configured hosts.

## Read the results

The stable release uses the RC1 matching engines without changes. The Rust CLI and FFmpeg framealign filter reproduced all 386 fixed comparisons. On the fixed evaluation split they found 10,675 of 18,354 eligible pairs (58.16%). On two separate held-out sources they found 3,625 of 5,978 (60.64%). No wrong or extra pairs were observed on those tests. A gap alone does not establish that a frame was lost. Browser preview sampling is different.

[Reproduce the checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0/tests/suite/RC1.md) · [Supported formats and limits](https://github.com/groovybits/videobench/blob/suite-v0.2.0/NATIVE-VMAF.md) · [Reopen or roll back](https://github.com/groovybits/videobench/blob/suite-v0.2.0/INSTALL.md#upgrade-the-player-and-reopen-an-experiment)

## Packages

The ZIP contains source. Local Mac build 18.0 uses the same player. The suite pins TapeDeck 1.6.0, FrameAlign 0.3.0-beta.10 and FFmpeg PHAlign 0.2.0-beta.10. The two native crates keep their own prerelease versions. See [suite.json](https://github.com/groovybits/videobench/blob/suite-v0.2.0/suite.json) for exact revisions.
