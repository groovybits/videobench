# Ensomnia Labs video tools · Beta 2

[Manifest](suite.json) · [Changelog](CHANGELOG.md) · [Run at home](HOME.md) · [Roadmap](https://ensomnia.net/lab/roadmap/)

The manifest assigns `suite-v0.2.0-beta.2` to five projects. The [release workflow](.github/workflows/suite.yml) checks all five tags before publishing one prerelease. Native package versions below identify the source builds. Use the pinned sources to reproduce the tests. The home player image is separate from the [offline analysis build](HOME.md#offline-analysis).

| Project | Scope |
| --- | --- |
| [VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.2) | Browser player and queue. The WebAssembly matcher stays at [FrameAlign 0.3.0-alpha.9-bridge.12](matcher/README.md). |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-beta.2) | Rust CLI and library, source version `0.3.0-alpha.9-bridge.13` |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-beta.2) | Patched FFmpeg with `framealign`, `phalign`, `audioalign` and `avalign`. Graph helper source version `0.1.0-alpha.6` |
| [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-beta.2) | Separate FFmpeg filter for one- or two-picture interruptions |
| [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-beta.2) | Version 1.5.2, delivery and quality inspection |

## Recover pairs in completed files

A long lead-in or insertion can put the next shared picture outside the tracker's search window. Opt into file recovery to start with local tracking and retry eligible gaps using the prepared picture descriptors. A retry must preserve the local pairs and confirm the added pairs. A match on the descriptors cannot establish that every source pixel is identical.

Use two completed local files. The CLI requires `--sadd` and excludes `--global` and `--relock`. Its JSON includes `file_recovery` when requested.

```sh
framealign --phash mean64 --temporal --sadd --check-mixes --recover-overlays \
  --texture --blend-guard --context --guard-replays --guard-chroma \
  --file-recovery reference.mp4 encode.mp4
```

With the matching patched FFmpeg build, this graph sends both picture outputs to the null muxer and leaves the alignment log on standard error.

```sh
ffmpeg-phalign -hide_banner -i reference.mp4 -i encode.mp4 \
  -filter_complex '[0:v:0][1:v:0]framealign=file_recovery=1:texture=1:blend_guard=1:context=1:guard_replays=1:guard_chroma=1[a][b]' \
  -map '[a]' -map '[b]' -f null -
```

* In a `framealign` or `avalign` graph, replace `relock=1` with `file_recovery=1` to try the new policy. Leave both options off for local tracking. The wider unconditional `relock=1` mode remains available separately.
* FFmpeg cannot tell whether the original inputs are seekable. Setting `file_recovery=1` declares that both are completed files. Leave it off for live sources, pipes and playlists. The filters still wait for end of input, with a limit of 2,048 pictures per side and 268,435,456 pixels combined.
* The browser, its generated quality graph and the offline report helper retain their previous settings. This option affects picture matching in the two Rust-backed filters. No audio evidence is required by `framealign`.

## What changed in the player

Beta 2 adds [perceptual activity](#perceptual-frame-activity) to both source timelines and the native signal report. The player computes deterministic area thumbnails for the browser matcher. On the generated Firefox demo this recovered all 23 expected pairs, up from 20. The Rust matcher and WebAssembly binary have the same revisions as Beta 1. Activity is diagnostic and cannot change which pairs reach quality scoring.

A short capture with missed presentations can be retried once at quarter speed on the affected deck. The retry now covers an already downloaded URL segment without another network fetch. It requires a complete clip of at most 2.5 seconds with 60 or fewer samples. Only a complete retry with more samples can replace the first pass. The player never merges timelines.

## Verification scope

We reran the Beta 1 native comparisons with the same source revisions. These counts exclude browser capture failures. The two sets below answer different questions. Both count each pair of clips once, after checking both input orders.

| Search | Targeted gap and edit controls | Extra pairs on those controls | Frozen compressed set |
| --- | ---: | ---: | ---: |
| Local tracking | 1,708 / 3,204 | 0 | 1,468 / 1,888 |
| Previous unconditional relock | 3,192 / 3,204 | 83 | 1,527 / 1,888 |
| Conditional file recovery | 3,204 / 3,204 | 0 | 1,527 / 1,888 |

On the 30 targeted comparisons, the conditional search gained six initial and six final pairs over unconditional relock. It preserved the correctly matched pairs and rejected the altered additions on these controls. The controls include repeated source material, H.264, short islands, color edits, weak blends and an eight-pixel mark. These are development cases. A perfect result here does not establish accuracy on arbitrary programs.

On 24 compressed comparisons from two new generated scenes, the file mode avoided the index nine times. It added 59 correct pairs over local tracking, all on two long insertions. Thirteen retries did not change the output. Each profile still accepted 17 altered and 12 repeated, ambiguous positions. The 361 missed eligible pairs and zero wrong-time pairs are separate counts. Correct pairs measure coverage of unique source identities.

The [frozen A/V comparison](https://github.com/groovybits/ffmpeg-phalign/blob/ff44b10ac50e455a1063efc868adc112aa92d015/crate-test/BETA-AV.md) reports both sources and all 28 cut boundaries. With equal candidate budgets the experimental picture search reached 1,650 / 1,888. Sound increased this to 1,671 solely on one low-motion frame-rate conversion. It did not speed up recovery after a cut. The slowest measured recovery took 43 picture intervals at 30 fps. Both experimental arms added 11 ambiguous replay positions. The extra proposals remain outside quality scoring. Use [the A/V check](tests/suite/av.py) to reproduce the comparison.

The native run passed 240 Rust core and CLI tests including documentation, four filter-package checks, both Clippy runs and the 12 package integration graphs. The known edit delivered 119 / 119 expected pairs. In the separate missing-picture demo both paths recovered 136 / 136 shared pictures in both directions. The local Gallery run passed 82 Python tests and skipped nine requiring PHP. The Gallery quality smoke test passed with a separate zscale-enabled FFmpeg.

**Playback and delivery.** The demo, both chart switches, detail view, cursor and activity CSV passed in Chrome, desktop WebKit and Firefox. In the 30 fps portrait test, headless Firefox missed presentations even with slower playback. It fell below our target of 100 of 120 pictures. The player flags observed skips. For frame counts, use the native decode. Physical iPhone Safari remains unverified. A mobile viewport only exercises layout and desktop browser behavior. A generated HLS test rejected both a declared gap and a missing fragment. After an explicit retry the working segment gave 47 / 47 pairs. One local Chrome run on two 2-second inputs took 8.73 seconds to show results and 64 ms from Play to the first advance. The maximum sampled page JavaScript heap was 36.57 MiB. This excludes decoder and GPU memory and is not a process memory bound.

**Cadence and dynamic range.** Both 45-picture 10-bit PQ and HLG controls preserved timestamps and YUV means through 24, 30, 15 and 30 fps sections, with a 2 s origin and a 500 ms step. The activity trace leaves that gap blank. On bright synthetic steps, automatic tone mapping reached luma 240 and 237 respectively, above nominal TV white of 235. An explicit peak of 100 kept this test in range. Further material is needed before recommending a general setting.

**Containers.** Local ARM64 Podman checks cover the offline analysis image, 47 expected pairs, CAMBI, signals-only mode and rejection of mixed-depth scoring. The web image runs with one and two queue slots. Docker Compose in CI targets Linux AMD64 and ARM64. Keep independent clean-host installs and full process memory measurements on the release-candidate checklist.

The [file recovery test](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v0.2.0-beta.2/test_file_recovery.py) compares the CLI with the Rust-backed FFmpeg path. Report gains at both ends of the sequence, wrong or modified additions and any lost verified pairs. A generated control does not establish general accuracy on arbitrary material.

[Boundary checks](tests/suite/bounds.py) cover `framealign` and `avalign` with the new option enabled, invalid booleans, and a conflicting request for both recovery modes. The [quality checks](tests/suite/metrics.sh) exercise existing pair maps, scores and unscored timing hints. The [Alpha 2 measurements](https://github.com/groovybits/videobench/blob/suite-v0.2.0-alpha.2/RELEASE.md#measurements) describe that earlier release only.

## Repeat the tests

Use a fresh folder with Git, Python 3.11+, NumPy, Rust and Cargo with Clippy, Node.js 24, Make, a C and C++ toolchain, pkg-config, libvmaf, a general FFmpeg and ffprobe with H.264, AAC, FFV1, VP9 and test sources. PHP runs the Gallery access tests. Run the checks as an ordinary user. After publication, the start commands below retrieve source and the native build scripts download FFmpeg 9.0.1. The application never installs system packages.

```sh
tag=suite-v0.2.0-beta.2
for repo in videobench framealign ffmpeg-phalign ffmpeg-roguedetect hls-video-gallery
do
    git clone --branch "$tag" --depth 1 "https://github.com/groovybits/$repo.git" "$repo" || exit 1
done
git clone https://github.com/groovybits/ffmpeg-phalign.git ph-checks
ph_revision=$(python3 -c 'import json; print(json.load(open("videobench/suite.json"))["test_support"]["ph"]["revision"])')
git -C ph-checks switch --detach "$ph_revision"
export core="$PWD/framealign" filter="$PWD/ffmpeg-phalign" ph="$PWD/ph-checks"
export rog="$PWD/ffmpeg-roguedetect" gallery="$PWD/hls-video-gallery"
cargo build --manifest-path "$core/Cargo.toml" --release --locked
export cli="$core/target/release/framealign"
sh "$filter/build-bridge.sh" "$core" --enable-libvmaf --enable-filter=libvmaf,testsrc2 --enable-muxer=framecrc
(cd "$rog" && sh build.sh)
export rd="$rog/ffmpeg-rogue"
```

Set `ff` to the absolute executable path printed by `build-bridge.sh`. Use a build with the four alignment filters, libvmaf and its CAMBI and float SSIM features, testsrc2 and framecrc. For the HDR test set `HDR_FFMPEG` to an FFmpeg with zscale and tonemap. Keep the general FFmpeg on PATH for fixture generation. Make the patched program available to the quality command under the name `ffmpeg-phalign`, for example with a local symlink in this fresh folder.

```sh
export ff=/absolute/path/printed/by/build-bridge/ffmpeg
mkdir -p local-bin
ln -s "$ff" local-bin/ffmpeg-phalign
export PATH="$PWD/local-bin:$PATH"
cd videobench
sh tests/suite/native.sh
python3 -B tests/suite/av.py
python3 -B tests/suite/cadence_hdr.py --require-hdr
npm test
node tests/quality/check.mjs
```

Follow [the browser and WebAssembly instructions](README.md#verify-the-release) for independent decks, paired controls, queue contention, signal charts, stress and WebKit tests. Use [the container checks](HOME.md#boundaries-and-checks) on an idle home instance and [test offline analysis](HOME.md#test-without-personal-footage) with generated media. Test equipment affects presentation counts. The native helper checks require Python assertions and Cargo offline mode after dependencies have been fetched. See [known limits](SECURITY.md).

After publication, `python3 tools/suite.py --remote` checks the five public GitHub tag targets from a Git checkout of this release. `python3 tools/verify.py --live` compares the 22 deployed files to the checkout. A later website deployment may legitimately differ.

### Optional combined pixel check

Run the [combined pixel test](tests/suite/combined_pixels.py) separately on a machine with room for at least 384 MiB of picture data plus FFmpeg and matcher overhead. Supply the patched executable from the build above. The test generates its own input locally, runs one graph at a time and discards its temporary audio.

```sh
python3 -B tests/suite/combined_pixels.py "$ff"
```

For each of `framealign` and `avalign`, two streams of 128 pictures at 1024 × 1024 reach the 268,435,456-pixel batch limit exactly. The test requires all 128 pairs, equal packet checksums and contiguous output clocks. It then adds one picture to each side in separate runs. Both over-limit runs must report a batch-limit error before emitting any packets. The [standard checks](tests/suite/bounds.py) exercise the separate 2,048-picture limit with small frames. These tests cover filter behavior only. Measure peak process memory separately.

## Release policy and roadmap

Every alpha, beta, release candidate and stable milestone gets one shared tag across all five projects, a version manifest, release notes, evidence and a list of exceptions. Unchanged packages keep the same commit and Cargo version. The suite manifest also pins the standalone package-test harness separately. Development commits can proceed independently between coordinated releases.

[Public roadmap](https://ensomnia.net/lab/roadmap/)

* **Alpha 3 work included in Beta 1** — Require gains on known start and end positions without false additions or lost verified pairs. Measure both input orders.
* **Beta 1** — Freeze new compressed sources before tuning. Compare video alone and audio-assisted search with the same candidate budget in both orders. Include low motion, long gaps, graphics, repeated footage, blends, silence, replaced audio and independent sound and picture edits. Report misses, altered pairs, ambiguous matches and wrong-time pairs by source, plus time to regain lock after each cut.
* **Beta 2** — Ship [perceptual frame activity](#perceptual-frame-activity), exercise cadence changes, missing HLS segments and HDR. Before the release candidate, repeat high-rate Firefox capture and physical iPhone Safari, verify clean container installs across architectures and review HDR peaks.
* **Release candidate** — Freeze graph options, CLI and report formats. Rebuild from clean machines. Measure peak process memory and decoder use, verify full pixel budgets, complete an independent security review, and rehearse upgrades and rollback.
* **Stable** — Publish the supported format matrix, end-to-end installation and demo instructions, and a signed-off regression report for the exact set. Require no unexplained new false matches or lost correct pairs on frozen controls. Document remaining ambiguity.
* **Separate research** — Continuous live playback and recovery with bounded memory. The first stable target is bounded clips.

### Perceptual frame activity

Compare successive pictures **within each deck**. Try the demo, scrub to a peak, then switch off **Whole** to isolate **Peak 3×3**. The latter shows the largest change among usable regions. A ticker can move in one region while most of the picture stays still. Each trace counts changed bits in a 64-bit mean hash. Four changed bits give 6.25% regardless of the clip. This percentage measures hash distance. It cannot tell you what percentage of pixels moved.

**Detail ×8** expands the first eight bits on the graph. Readouts and exports retain the actual measurement. The first sample, an unusable hash, a reported missing presentation or a clock discontinuity can leave a gap. An isolated interval over 1.5 times the largest adjacent positive interval is treated conservatively. A real rate transition can also produce unusual spacing. Use the original clock and check the native decode.

Browser quiet runs require at least 250 ms of unchanged valid hashes across the whole picture and all nine tiles with little RGB change. Small motions can still escape detection. Review quiet passages alongside stills, cadence and native freeze detection before calling a fault.

See the [signal guide](SIGNALS.md#perceptual-activity) for exports, old reports and browser sampling limits. [Offline controls](tests/matcher/ACTIVITY.md) compare held and moving pictures. The [replay study](https://github.com/groovybits/ffmpeg-phalign/blob/fb43d3b21d7de5edb49e880e4ea4ec7396cae5e2/crate-test/ACTIVITY-REPLAY.md) tests a warning for repeated sequences. Measure new material, wrong-time matches and losses of verified pairs before allowing any activity cue into search or scoring.

### Perceptual frame sync for primary and secondary feeds

This [planned operator workflow](https://ensomnia.net/lab/roadmap/#feed-sync) would help a broadcaster line up two paths carrying the same program before switching feeds. First compare short recordings. Then test continuous tracking with a bounded buffer. The initial goal is a delay recommendation for the operator. VideoBench does not switch live feeds.

* Match distinctive picture sequences across different encodes and independent timestamp origins. Report the leading feed, offset in milliseconds, the frame equivalent at the stated rate, drift and confidence. Use actual presentation times when cadence varies.
* Check audio independently when both feeds carry the same sound. Keep a soundtrack change or A/V offset visible separately. A timing estimate alone never qualifies a pair for picture quality scoring.
* Withhold the recommendation when the match is ambiguous or the feeds diverge. Require fresh evidence after local inserts, gaps, frozen pictures and source changes.

For a first test, delay the secondary by nine frames at 30 fps. Expect a recommendation to delay the primary by 300 ms. Swap the inputs and verify that the indicated side reverses. Add a one-sided ad break and measure false locks, time to regain sync, residual timing error, added latency and peak buffer use.
