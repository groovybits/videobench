# Ensomnia Labs Perception Studio 0.3.0

**Light, sound, context.**

Compare picture, sound and metadata in **VideoBench**. Save experiments in **TapeDeck**. Use **FrameAlign** or the **FFmpeg filters** to run the same matching engine in a pipeline.

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install locally](https://github.com/groovybits/videobench/blob/suite-v0.3.0/INSTALL.md) · [Run an experiment](https://github.com/groovybits/videobench/blob/suite-v0.3.0/EXPERIMENTS.md)

Start with **Run demo**. Watch the moving targets on the vintage test card. The clocks on the card show 24 fps source timecode sampled eight times per second. B softens the image and omits sample 10 at `00:00:01:03`. Choose **Show gaps** to see the missing picture and use the wipe to compare the fine lines. This is an illustration for comparing motion and detail, not a calibrated color reference.

* **Inspect a recording.** See all PID traces together and follow a packet error into the picture and audio. Open the corresponding UDP or RTP arrival report. VideoBench links receiver timing to a recording only when the packet count and SHA-256 match. On Mac, use **Save IAT** to keep the timing report.
* **Plan the next test.** Choose **Report → GSI 🇺🇸 → Explain results → Plan an experiment**. Review the measurements, edit the settings and decide whether to run the test. A local model can rank findings. The measurements also work without it.
* **Run the batch.** Open **Workers** on a local queue server. Check progress, cancel or retry an encode and reopen completed variants with their recipe, tracks and cues in [TapeDeck](https://github.com/groovybits/tapedeck/tree/suite-v0.3.0). Each revision keeps its own files. Browser saves stay in their original profile.

Use Docker or Podman on Linux AMD64 or ARM64, or build the Mac app from source. The container and Mac build can take bounded live samples. Local file comparisons run on your device. Optional remote inputs and storage contact their configured hosts.

## Read the results

The matching engines are unchanged. These are the previously published RC1 results. The Rust CLI and FFmpeg framealign filter reproduced all 386 fixed comparisons. On the fixed evaluation split they found 10,675 of 18,354 eligible pairs (58.16%). On two separate held-out sources they found 3,625 of 5,978 (60.64%). No wrong or extra pairs were observed on those tests. A gap alone does not establish that a frame was lost. Browser preview sampling is different.

[Reproduce the checks](https://github.com/groovybits/videobench/blob/suite-v0.3.0/tests/suite/RC1.md) · [Supported formats and limits](https://github.com/groovybits/videobench/blob/suite-v0.3.0/NATIVE-VMAF.md) · [Reopen or roll back](https://github.com/groovybits/videobench/blob/suite-v0.3.0/INSTALL.md#upgrade-the-player-and-reopen-an-experiment)

## Packages

The ZIP contains source. Local Mac build 18.0 uses the same player. The suite pins native Rust TapeDeck 0.3.0, FrameAlign 0.3.0-beta.10 and FFmpeg PHAlign 0.2.0-beta.10. The two native crates keep their own prerelease versions. See [suite.json](https://github.com/groovybits/videobench/blob/suite-v0.3.0/suite.json) for exact revisions.
