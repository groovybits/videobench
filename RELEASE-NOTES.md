# Ensomnia Labs Perception Studio 0.4.0

Compare a master with a compressed copy and follow an uncertain match back to the pictures around it. Use **Show gaps → Next gap** to see where a comparison left a picture unresolved. Check the report for samples outside the completed windows before calling a frame missing.

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install or upgrade](https://github.com/groovybits/videobench/blob/suite-v0.4.0/INSTALL.md) · [Run the CLI and FFmpeg examples](https://github.com/groovybits/videobench/blob/suite-v0.4.0/RELEASE.md#recover-pairs-in-completed-files)

### What changed

* **Native matching.** FrameAlign and the Rust-backed FFmpeg `framealign` filter use regional detail and neighboring motion to check more matches on completed recordings. A timing hint alone cannot produce a match.
* **Monitor.** Go straight to full screen. Step through preview pairs, jump between gaps and switch video independently of audio. Press H to uncover the timecode when paused.
* **LLM AI 🧠.** Open the second tab to ask about the readings. Choose a writing style and try a supported local model. The Mac and localhost player can download models through Ollama. Phone browsers can use an explicitly paired private computer. The measured summary stays in Report.
* **VideoBench.** Choose a progressive MPEG-TS program and encode its video to MP4 in the browser. The original keeps its audio and packet data.
* **Versions.** The [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.4.0/suite.json) pins FrameAlign 0.4.0, FFmpeg PHAlign 0.4.0 and TapeDeck 0.3.0. The ZIP contains source. [Build the Mac app](https://github.com/groovybits/videobench/blob/suite-v0.4.0/desktop/macos/README.md) for build 20.0.

### How much changed

In [210 fixed evaluation cases](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md), the native tools found 11,704 of 18,354 eligible pairs (63.77%), up from 10,675 (58.16%). The 176 development cases are separate. Across all 386 comparisons both tools kept all prior matches and added 2,428 with no wrong or duplicate pairs. All 70 cases without targets returned empty maps.

The native comparison used short, normalized recordings. Browser previews use thumbnails and can return different counts. [Review the limits and unresolved cases](https://github.com/groovybits/videobench/blob/suite-v0.4.0/RELEASE.md#verification-scope). Run VMAF only on completed files.
