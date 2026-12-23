# GroovyVideoBench · Beta 8

Compare a master and an encode, export a subset of matched frames, and inspect where their timing diverges. [Open the player](https://ensomnia.net/lab/videobench/) or [browse the three public tapes](https://ensomnia.net/hls-video-gallery/bench.html#shelf).

## What changed

* FrameAlign 0.3.0-beta.8 and FFmpeg PHAlign 0.2.0-beta.8 can report gap spans, quiet intervals, clock discontinuities, rate changes and field order. The pair limit applies after matching. A skipped interval alone cannot establish its cause.
* Trimming one aligned video output now leaves the other running. In the 60-pair check, a seven-frame trim previously stopped the other side at eight. It now delivers all 60, in either direction.
* GroovyVideoBench uses the matching Rust source in WebAssembly. The Mac preview is built locally from the shared player. HLS Video Gallery 1.5.3 adds a separate tape preview with explicit browser-local saves.

## Verify it

[Clock tests](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_clock_runs.py) cover 583 timestamps on 11 generated inputs. The [74 independent-output and boundary checks](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_drain.py) exercise both output orders. [Build, run and verify](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.8/RELEASE.md#repeat-the-tests) or [run the image](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.8/HOME.md).

Browser thumbnails and full-resolution native comparisons have different limits. The gallery retains each tool’s map. WebKit capture warnings can vary. Beta 9 covers memory and interruption checks, playback, tape persistence and real-device verification. The Mac source build has no public notarized installer. Check registry versions separately. [Previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.7).
