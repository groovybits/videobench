[Open VideoBench](https://ensomnia.net/lab/videobench/?v=beta6) · [Tools & setup](https://ensomnia.net/lab/videobench/tools.html) · [Roadmap](https://ensomnia.net/lab/roadmap/)

## VideoBench

Report opens first. The console keeps the graphs for the loaded clips together. Player setup, local FFmpeg commands and saved quality and signal reports have a separate page.

Matched replay now catches up to the presentation clock after a slow redraw. Hidden scopes stay idle, the sample maps reuse their background, and manual stepping still visits every pair. A muted source with modest timing drift adjusts its speed gently. Preview playback cannot recreate samples the browser missed.

## Rust and FFmpeg

[Both native paths](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/RESULTS.md) retained all 8,884 previously verified pairs and recovered 1,791 more. The fixed evaluation now has **10,675/18,354 (58.16%)** correct pairs, 7,679 unanswered and zero wrong, extra or lost pairs. These are native results. Browser capture has separate limits.

In [separate controls](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/README.md), the four file-end ticker errors were resolved. Two timing errors at an internal change remain. Large unknown crops and borders can still prevent matching. Use normalized analysis copies when working with higher bit depths.

[Broadcast format checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.6/tests/broadcast/BROADCAST.md) cover 16 cases. The Rust-backed filter currently emits 8-bit 4:2:0. Keep the original master for precision checks.

[Native commands](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.6/RELEASE.md#recover-pairs-in-completed-files) · [Verification and limits](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.6/RELEASE.md#verification-scope)

The [manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.6/suite.json) covers VideoBench, FrameAlign, FFmpeg PHAlign with its four alignment filters, RogueDetect and HLS Video Gallery.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:0.2.0-beta.6
```

Open http://127.0.0.1:8080/ locally. The same command works with Podman. Build the offline analysis image separately for full-resolution scoring.
