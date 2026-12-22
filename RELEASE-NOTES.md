[Try VideoBench](https://ensomnia.net/lab/videobench/?v=beta5) · [Roadmap](https://ensomnia.net/lab/roadmap/) · [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.5/HOME.md)

Beta 5 can recover missing pairs inside half- or double-rate sequences. Once three matches establish the timing, the Rust CLI and Rust-backed FFmpeg filter check both neighbors in a 3 × 3 grid. Each picture still has to pass the whole-frame and color checks. This extra check runs on completed files with at most 256 pictures per side.

[Fixed evaluation](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/RESULTS.md). Both native paths kept all 8,304 previous pairs and recovered 580 of the 808 proposed positions. Coverage rose from 45.24% to 48.40% with no wrong or lost pairs across the fixed comparisons.

[Transport checks](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/TRANSPORT.md) recovered another 18 correct pairs around missing segments and clock changes, reaching 190 of 210. [Seven edited quality tests](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/EDITED_QUALITY.md) sent all 328 expected pairs to VMAF. Both builds excluded 82 second copies and 11 inserted pictures and preserved all ten edit edges. A separate 48 fps example still matches 47 of 48. These controls remain separate from the fixed score.

**Play** runs one or two local files from independent starts to the end, with a wipe and switchable audio. Choose **Set starts here** to cue analysis. Leave **Analysis length** empty for the rest of each local file or enter seconds for a shorter selection. The browser works on captured thumbnails and uses a sampled overview for long selections. Local footage stays on the device. **Loop** and **Play** repeat the demo’s 23 pairs.

[Broadcast format checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.5/tests/broadcast/BROADCAST.md) cover 16 cases. The Rust-backed filter currently emits 8-bit 4:2:0. Keep the original master for precision checks.

[Native commands](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.5/RELEASE.md#recover-pairs-in-completed-files) · [Verification and limits](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.5/RELEASE.md#verification-scope)

The [manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.5/suite.json) covers VideoBench, FrameAlign, FFmpeg PHAlign with its four alignment filters, RogueDetect and HLS Video Gallery.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:0.2.0-beta.5
```

Open http://127.0.0.1:8080/ locally. The same command works with Podman. Build the offline analysis image separately for full-resolution scoring.
