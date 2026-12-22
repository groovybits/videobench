# Ensomnia Labs video tools · Beta 3

[Manifest](suite.json) · [Changelog](CHANGELOG.md) · [Run at home](HOME.md) · [Roadmap](https://ensomnia.net/lab/roadmap/)

The manifest assigns `suite-v0.2.0-beta.3` to five projects. The [release workflow](.github/workflows/suite.yml) checks all five tags before publishing one prerelease. Native package versions below identify the source builds. Use the pinned sources to reproduce the tests. The home player image is separate from the [offline analysis build](HOME.md#offline-analysis).

| Project | Scope |
| --- | --- |
| [VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.3) | Browser player and queue. The WebAssembly matcher uses [FrameAlign 0.3.0-alpha.9-bridge.14](matcher/README.md). |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-beta.3) | Rust CLI and library, source version `0.3.0-alpha.9-bridge.14` |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-beta.3) | Patched FFmpeg with `framealign`, `phalign`, `audioalign` and `avalign`. Graph helper source version `0.1.0-alpha.6` |
| [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-beta.3) | Separate FFmpeg filter for one- or two-picture interruptions |
| [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-beta.3) | Version 1.5.2, delivery and quality inspection |

## Recover pairs in completed files

A long lead-in or insertion can put the next shared picture outside the tracker's search window. Opt into file recovery to start with local tracking and retry eligible gaps using the prepared picture descriptors. A retry must preserve the local pairs and confirm the added pairs. A match on the descriptors cannot establish that every source pixel is identical.

Use two completed local files. The CLI requires `--sadd` and excludes `--global` and `--relock`. Its JSON includes `file_recovery` when requested.

```sh
framealign --phash mean64 --temporal --sadd --check-mixes --recover-overlays \
  --texture --blend-guard --context --guard-replays --guard-chroma \
  --file-recovery --regional-recovery reference.mp4 encode.mp4
```

With the matching patched FFmpeg build, this graph sends both picture outputs to the null muxer and leaves the alignment log on standard error.

```sh
ffmpeg-phalign -hide_banner -i reference.mp4 -i encode.mp4 \
  -filter_complex '[0:v:0][1:v:0]framealign=file_recovery=1:regional_recovery=1:texture=1:blend_guard=1:context=1:guard_replays=1:guard_chroma=1[a][b]' \
  -map '[a]' -map '[b]' -f null -
```

Regional recovery needs equal even dimensions of at least 32 × 32, limited-range 8-bit YUV420P, at most 2,048 pictures and at most 134,217,728 pixels per input. At 1080p keep each input to 64 frames or fewer. Both inputs must finish. Do not enable file recovery for live feeds. The picture-only path requires no audio.

## What changed in the player

**Run demo** shows a missing frame, an audio comparison and a gap you can inspect in **Cadence**. For personal footage, choose separate start times for A and B and press **Compare clips**. Local previews take up to four seconds per side. Use **Inspect separately** when the programs differ. The browser works on 32 × 32 thumbnails and can retry gaps after capture. It can miss presentations. Use the native tools to inspect decoded frames.

**Filters** includes the FFmpeg command for an audio-assisted comparison with avalign. **Quality** generates a picture-only command with regional recovery. Neither command uploads footage. The [offline helper](HOME.md#offline-analysis) also enables regional checks. Full-resolution results can differ from the browser.

## Verification scope

The [fixed native benchmark](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/FIELDS.md) contains 386 comparisons. The [case manifest](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/release-scope.json) pins each source, transformation, input digest, timeline and set of targets. The Rust CLI and Rust-backed FFmpeg filter agreed on the same pairs in both orders. These measurements describe the native builds on this material.

| Native evaluation | Correct / eligible | Coverage | Wrong time | Ambiguous outputs | Empty with targets |
|---|---:|---:|---:|---:|---:|
| Beta 2 | 7,556 / 18,354 | 41.17% | 3 | 50 | 59 |
| Beta 3 | 7,934 / 18,354 | 43.23% | 0 | 0 | 54 |

All 378 added correct pairs survived the final field timing check. That check removed 18 wrong timestamps in development while preserving all 8,165 correct development pairs. Of the 210 evaluation cases, 16 matched completely, 102 partially, 54 produced no pairs despite having targets and 38 have no unique targets. Four incorrect edge pairs remain in a separate moving-graphics demonstration. The 60 additional field checks stay separate. These are repeatedly tested short samples. Keep the two reserve sources sealed until RC1.

The distributed WebAssembly source rebuilt byte for byte. With identical thumbnails, 20 native and browser matcher comparisons agreed on 832 rows. Long introductions and interruptions each retained 36 out of 36 originals in both orders. The worker stress test checked 12,928 pairs in 80 batches. Chrome checked the generated demo and H.264 edit maps. Desktop WebKit phone layouts cannot establish physical iPhone behavior.

The native package check matched 119 out of 119 expected pairs in both directions and exercised 12 integration graphs. Both video filters sent 136 out of 136 shared pictures to VMAF in the separate edit demo. The regional 1080p check recovered all 47 paired frames. All 16 metric selections passed on a shorter known edit. The Gallery checks passed 82 Python cases with nine PHP-dependent skips. See [signals](SIGNALS.md), [limits](SECURITY.md) and the [previous release](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.2/RELEASE.md) for context.

## Repeat the tests

Use a fresh folder with Git, Python 3.11+, NumPy, Rust and Cargo with Clippy, Node.js 24, Make, a C and C++ toolchain, pkg-config, libvmaf, a general FFmpeg and ffprobe with H.264, AAC, FFV1, VP9 and test sources. PHP runs the Gallery access tests. Run the checks as an ordinary user. After publication, the start commands below retrieve source and the native build scripts download FFmpeg 9.0.1. The application never installs system packages.

```sh
tag=suite-v0.2.0-beta.3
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
node tests/quality/filters.mjs --suite
python3 -B tests/suite/cadence_hdr.py --require-hdr
npm test
node tests/quality/check.mjs
```

Follow [the browser and WebAssembly instructions](README.md#verify-the-release) for independent decks, paired controls, queue contention, signal charts, stress and WebKit tests. Use [the container checks](HOME.md#boundaries-and-checks) on an idle home instance and [test offline analysis](HOME.md#test-without-personal-footage) with generated media. Test equipment affects presentation counts. The native helper checks require Python assertions and Cargo offline mode after dependencies have been fetched. See [known limits](SECURITY.md).

After publication, `python3 tools/suite.py --remote` checks the five public GitHub tag targets from a Git checkout of this release. `python3 tools/verify.py --live` compares the 30 deployed files to the checkout. A later website deployment may legitimately differ.

## Release policy and roadmap

Every alpha, beta, release candidate and stable milestone gets one shared tag across all five projects, a version manifest, release notes, evidence and a list of exceptions. Unchanged packages keep the same commit and Cargo version. The suite manifest also pins the standalone package-test harness separately. Development commits can proceed independently between coordinated releases.

[Public roadmap](https://ensomnia.net/lab/roadmap/)

Beta 1 included file recovery and optional audio evidence. Beta 2 added [perceptual frame activity](#perceptual-frame-activity). The measurements above describe the released builds.

### Beta 3 to stable

**Beta 3 freezes the benchmark.** Keep 176 development and 210 evaluation comparisons separate. Report exact gains, losses, wrong outputs and empty cases by source against Beta 2 and the previous build. Additional experiments stay separate. Preserve the correct pairs, admit no false matches on the fixed set and verify both directions and output pads at every milestone.

#### Beta 3 · 0.2.0-beta.3

The [field timing check](#verification-scope) and full fixed replay are complete. Browser samples and native decoded pictures have separate results.

#### Beta 4 · 0.2.0-beta.4

Try audio guidance first with the same pictures and search budget. The [earlier A/V comparison](https://github.com/groovybits/ffmpeg-phalign/blob/ff44b10ac50e455a1063efc868adc112aa92d015/crate-test/BETA-AV.md) gained 21 correct pairs on one low-motion conversion. Sound suggests timing. Pictures must confirm each exact match. None of the seven evaluation sources has an original soundtrack. Keep this experiment separate from the video score.

**Release check**

Verify signed offset, drift, confidence, silence, replacement commentary, audio-only edits and video-only operation. Prioritize low-motion sources behind 40 of 54 empty cases. Exceed 7,934 correct evaluation pairs and reduce empty comparisons below 54 without losing correct pairs or adding incorrect ones.

#### Beta 5 · 0.2.0-beta.5

Improve fields and deinterlacing (3,617 misses), frame-rate conversions, timing and cadence (2,586), then edits and gaps (1,594). Include missing HLS segments and transport clock breaks.

**Release check**

Locate the 12 repeats in the 24 to 30 fps test, keep all 36 unique pairs, and exclude duplicate and synthetic slots from quality metrics. Check both sides of each cut against the edit map.

#### Beta 6 · 0.2.0-beta.6

Improve picture changes (1,440 misses) and compression (1,183). Check scaling, crops, borders, overlays, levels, HDR transfer and bit depth while preserving source samples.

**Release check**

Check the four separate ticker boundary errors and keep unrelated programs with shared graphics unmatched. Track gains against the same cases. Miss counts describe opportunity. Prioritize techniques by verified gains and regressions.

#### Beta 7 · 0.2.0-beta.7

Test capture, independent starts, scrubbing, the wipe, sound switching and exports on physical iPhone Safari and high-rate Firefox. Check HDR playback and compare graphs with native reports.

**Release check**

Replay the 24 and 25 second phone workflow. Both decks must play independently, skipped captures must be visible, and missing pairs must never produce a quality score. Check retry and cancellation.

#### Beta 8 · 0.2.0-beta.8

Build the five projects together. Exercise the published container on ARM64 and AMD64 with Docker, Compose and Podman. Check the queue, concurrency settings and resource limits.

**Release check**

Install from scratch, run the demos and verify frame maps, VMAF, CAMBI, PSNR and SSIM. Measure memory and startup time. Test malformed inputs, timeouts, cancellation, upgrades and rollback.

#### RC1 · 0.2.0-rc.1

Freeze the five revisions, browser matcher, command options, filter graphs, report formats and scoring rules. Then open the two untouched sources and run the independent review.

**Release check**

Rebuild on clean machines. Publish results, limits and supported formats. Resolve security blockers and investigate any lost pair or incorrect acceptance before promotion. A code change needs a new candidate.

#### Stable · 0.2.0

Support short clips with a versioned image, installation instructions and reproducible examples. Document where the tools abstain.

**Release check**

Install the exact approved set on a clean system and reproduce the documented frame maps and quality reports. Verify all five tags and publish one release with its evidence and known limits.

Continuous live tracking, automatic feed switching and commercial-break detection remain separate research. The first stable scope is short clips.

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
