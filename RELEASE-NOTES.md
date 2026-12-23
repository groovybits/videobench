# GroovyVideoBench and the alignment tools · Beta 7

This prerelease lets you compare multiple encodes of a single master. The [previous release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.6) remains available. The five projects and two Rust packages are pinned in [suite.json](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/suite.json). [FrameAlign 0.3.0-beta.7](https://crates.io/crates/framealign/0.3.0-beta.7) and [FFmpeg PHAlign 0.2.0-beta.7](https://crates.io/crates/ffmpeg-phalign/0.2.0-beta.7) are on crates.io. Both downloaded archives match the reviewed packages. FrameAlign provides the library and CLI. The FFmpeg filters require a paired FFmpeg build. The Mac preview is a local build.

## What changed

* Reuse a verified reference when switching B. Keep per-encode cue points and export individual ratings separately.
* Inspect picture and audio readings at their timestamps. Gaps in a series stay visible.
* Fix native picker recognition when WebKit rounds modification times. Retry interrupted browser capture when the window returns.
* Try [saved local experiments](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/EXPERIMENTS.md) from the Mac menu or CLI companion. Keep each run in its own folder. Experiment validation is planned for Beta 9.
* Plan clearer reports, clock checks and playback fixes for Beta 8, experiments for Beta 9, transport, splice and caption inspection for Beta 10, A/V measurements for Beta 11, scene and encoder review for Beta 12, live feed rehearsal for Beta 13 and installation checks for Beta 14. The [release plan](https://github.com/groovybits/videobench/blob/main/ROADMAP.md) retains the fixed benchmark and five-project release.

* VideoBench keeps provisional clock corrections separate from dropped pictures. A cancelled comparison clears the report and disables CSV export. A short local comparison can repeat a failed capture from the beginning without combining partial attempts.
* A separate opt-in AVC experiment uses one short-lived worker per deck. It can read individual presentation timestamps independently of display refresh. See [the preview procedure](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/tests/ui/PREVIEW.md) for its narrow scope and the difference between this experiment and ordinary capture.
* The [phone controls](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/tests/ui/IPHONE.md) now check downloaded picture timing, audio levels and A/V timing against known clocks. A missing estimate stays blank. Desktop results cannot certify iPhone Safari.
* VideoBench Desktop builds from the shared web files. The macOS preview has a separate identity and does not replace the installed release.
* The native source packages are FrameAlign 0.3.0-beta.7 and FFmpeg PHAlign 0.2.0-beta.7. The matcher is unchanged. Both paths measure relative timing on bounded clips. A recorded switch test checks the picture and audio at the join. It does not provide continuous live failover.

## Known limits

The optional AVC reader is experimental. Desktop WebKit sometimes reports different capture warnings on identical 32-picture results. Keep the original timestamps and check warnings before drawing conclusions about missing video. Physical iPhone Safari, HDR fidelity and a physical Mac Spaces swipe still need validation. The preview does not include an automatic live switcher.

## How to verify

Use the [release guide](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/RELEASE.md) for the fixed benchmark, [standby demo](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/examples/recorded-handoff.py) for a generated recording and [channel checks](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.7/tools/RELEASE-SYNC.md) before announcing availability. The browser tests have separate denominators from the 386 native cases. The native source version, the published registry version and the installed Homebrew package can differ during development.
