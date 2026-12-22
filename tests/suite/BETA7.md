# Native checks for the Beta 7 preview

Measured on Apple silicon on December 22, 2026. The [manifest](../../suite.json) pins [FrameAlign 0.3.0-beta.7](https://github.com/groovybits/framealign/tree/6117138ec8f0f28098c8e4709f9ea8c7b0402038) and [FFmpeg PHAlign 0.2.0-beta.7](https://github.com/groovybits/ffmpeg-phalign/tree/e2ae64e5d813fe0414226bdd9781489e6b5f55ad). These are clean builds of the same matcher. The browser source archive rebuilt the identical 413,604-byte WebAssembly module. All 832 native and WebAssembly comparison rows and 660 activity checks agreed on the same thumbnails.

## Fixed replay

Both the Rust CLI and FFmpeg framealign filter were run in both input orders. Each comparison counts once. The audit confirmed the same trace digest for all 386 comparisons as in [Beta 6](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/RESULTS.md). That covers actual output pictures and timestamps. The compiled binaries differ in version and executable digest.

| Split | Cases | Correct | Wrong | Unanswered | Extra | Complete among target cases | No pairs among target cases |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Development | 176 | 9,737 / 15,365 (63.37%) | 0 | 5,628 | 0 | 33 / 144 | 23 / 144 |
| Evaluation | 210 | 10,675 / 18,354 (58.16%) | 0 | 7,679 | 0 | 42 / 172 | 35 / 172 |

Change from Beta 6 is zero gained and zero lost. No evaluation soundtrack was used. These are short clips repeatedly used for development. The two reserved sources remain unopened. Separate color timing errors, browser capture controls and audio tests are outside these percentages.

## Reproduce locally

Prepare the 13 non-reserve sources using [the benchmark instructions](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/RUNS.md). Set PH to the test-support checkout in the manifest, CACHE to the validated source cache, BUILD to a separate directory containing the candidate framealign and patched ffmpeg, and RUN to a fresh directory. Use absolute paths. Keep the ordinary FFmpeg and FFprobe 9.0.1 on PATH for fixture preparation. Leave the 16 GiB free-space floor intact.

```sh
set -e
mkdir "$RUN"
cd "$PH/benchmark/experiments/beta6"
for split in development evaluation
do
    python3 -IB ../beta3/release_replay.py --build "$BUILD" --cache "$CACHE" --out "$RUN" --split "$split"
done
python3 -IB picture.py --run "$RUN"
```

The reference auditor reports gains against Beta 5. Its 1,791 evaluation additions belong to Beta 6. Use the final trace comparison for this preview. A trace mismatch raises an error. The separate executable fingerprint flag compares binary files with the old release.

## Independent checks

* The generated edit and VMAF pipeline retained 136 of 136 shared pairs in both orders with no wrong pairs. Trace logging preserved all seven scored values and left the 42 other hints unscored. Six identity and ten rejection controls passed.
* The CLI and audioalign recovered all 32 PCM phases and six AAC offsets in each direction. Silence, a periodic loop, unrelated content, an internal skip and short input were withheld.
* [Recorded handoff](../../examples/recorded-handoff.py) preserved all 120 pictures and 192,000 samples. A second recording with 100 ms of relative sound delay produced HOLD. Continuous live switching remains future work.
* The generated scene test found 60 of 60 cuts with zero extra cuts. The same scene diagnostic reported 1,326 of 1,328 eligible pairs, 80 ambiguous outputs and 36 extra off-map outputs. Identifying cuts and identifying unique pictures are different tasks.
* Both Cargo archives compiled offline with their individual clean Git revisions. These checks do not verify registry publication.

## Early container checks

A local Podman ARM64 VM ran both ARM64 and emulated AMD64 player images, built from the same Dockerfile and digest-pinned Python base. Each build matched all 36 assets and passed the one-slot and two-slot queue tests, including waiting, promotion and release. Both ran as UID 65532 with a read-only root filesystem and dropped capabilities. Use [the queue checker](../queue/container.py) against an isolated instance with matching jobs and loopback port. The desktop fallback experiment still has an [open WebKit warning](../ui/PREVIEW.md). These local builds do not certify Docker, Compose, native AMD64 hardware or a published registry image.
