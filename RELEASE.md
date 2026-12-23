# Ensomnia Labs video tools · Beta 7

[Browser preview and limits](tests/ui/PREVIEW.md) · [Native replay](tests/suite/BETA7.md)

**Beta 7 prerelease.** See the [coordinated release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.7) for available artifacts. Package registries and desktop builds have separate verification. For rollback use the [Beta 6 suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.6).

[Manifest](suite.json) · [Changelog](CHANGELOG.md) · [Run at home](HOME.md) · [Roadmap](https://ensomnia.net/lab/roadmap/)

The manifest assigns `suite-v0.2.0-beta.7` to five projects. The [release workflow](.github/workflows/suite.yml) checks all five tags before publishing one prerelease. Native package versions below identify the source builds. Use the pinned sources to reproduce the tests. The home player image is separate from the [offline analysis build](HOME.md#offline-analysis).

| Project | Scope |
| --- | --- |
| [VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-beta.7) | Browser player and queue. The WebAssembly matcher uses [FrameAlign 0.3.0-beta.7](matcher/README.md). |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-beta.7) | Rust CLI and library, source version `0.3.0-beta.7` |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-beta.7) | Patched FFmpeg with `framealign`, `phalign`, `audioalign` and `avalign`. Graph helper source version `0.2.0-beta.7` |
| [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-beta.7) | Separate FFmpeg filter for one- or two-picture interruptions |
| [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-beta.7) | Version 1.5.2, delivery and quality inspection |

## Recover pairs in completed files

A long lead-in or insertion can put the next shared picture outside the tracker's search window. Opt into file recovery to start with local tracking and retry eligible gaps using the prepared picture descriptors. A retry must preserve the local pairs and confirm the added pairs. A match on the descriptors cannot establish that every source pixel is identical.

Use two completed local files. The CLI uses `--sadd` for file recovery and excludes `--global` and `--relock`. Its JSON includes `file_recovery` when requested.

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

## Half and double rate video

When three consecutive accepted picture pairs establish two intervals at the same 1:2 or 2:1 rate, the native regional pass can now check unfilled positions inside those intervals. For example, three confirmed pairs at A0/B0, A4/B2 and A8/B4 suggest looking at A2/B1 and A6/B3. Each proposal must pass picture checks before the tools emit a new pair.

The [shared Rust implementation](https://github.com/groovybits/framealign/blob/b261b170b2db47cb1d34d7b62c27ce4df12a5386/CRATE.md#filling-gaps-at-double-or-half-rate) checks both neighboring pictures on each input. At least five of nine moving regions must agree, together with the whole picture and color checks. Shared black side bars can change where the regions fall. Both FFmpeg outputs retain their original pixels. An added pair cannot authorize another search.

Use the commands above on completed inputs of at most 256 pictures each. Irregular timing or a disagreement between elapsed times can prevent recovery. This extra check uses decoded pictures in the Rust CLI and the Rust-backed FFmpeg filter. The browser uses thumbnails and the separate C filter retains its existing behavior.

## Optional audio

A short clip with little movement may have no starting pair. The native regional pass compares the changes **into and out of** each picture. It looks for a distinctive match in both directions and checks the picture itself. This extra search applies to 8–256 regularly spaced pictures per side at equal rates or a 2:1 rate ratio. Five nearby centers must agree at equal rates. At double rate three centers must agree, and both skipped neighbors must lose the picture comparison.

When both clips have a common soundtrack, run the same CLI command again with `--regional-audio` in place of `--regional-recovery`. For FFmpeg, choose **Filters → A/V offset change** or run this graph.

```sh
ffmpeg-phalign -hide_banner -i reference.mp4 -i encode.mp4 \
  -filter_complex '[0:v:0][1:v:0][0:a:0][1:a:0]avalign=file_recovery=1:regional_recovery=1:texture=1:blend_guard=1:context=1:guard_chroma=1:guard_replays=1[a][b][ar][br]' \
  -map '[ar]' -map '[br]' -map '[a]' -map '[b]' -f null -
```

Use continuous sound with at least half a second in common, at most 12 seconds per input and up to two seconds of lag. In a partially overlapping 2:1 conversion, the matcher can check an additional picture near an established sequence. It compares motion over equal elapsed time, for example two intervals at 30 fps against one at 15 fps. Audio can support a timing estimate. Only matching pictures can establish the sequence or extend it.

## Same-clock picture recovery

With regional recovery enabled, a bounded pass checks for consistent timing and reciprocal picture matches. Three consecutive pictures must each beat nearby alternatives in both directions. Two changes across the group need independent motion in multiple quadrants. Earlier vetoes and exact matches stay protected. See the [implementation and controls](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/README.md).

## What to try in the player

**Report** opens first. Choose Scopes, Streams, Picture, Cadence, Audio or A/V sync for measurements from the current clips. [Tools & setup](https://ensomnia.net/lab/videobench/tools.html) opens separately for launch commands, native reports and FFmpeg recipes. The console keeps the selected clips open.

**Play** opens one or two local clips from your chosen starts. Scrub, drag the wipe or switch speakers. A shorter deck holds its final picture while the other continues. This view follows elapsed time and produces no matches or scores. **Set starts here** cues the displayed source clocks for analysis.

Local playback runs to the end by default, including on Labs. To limit playback on a self-hosted copy, change `<body data-playback-limit-seconds="0">` in [index.html](lab/videobench/index.html) to use a positive whole number such as `120`. This caps each local deck from its selected start. Zero disables the cap. Set the analysis interval separately.

**Compare clips** and **Inspect separately** analyze the rest of each local file. Set **Analysis length** in seconds for a shorter selection. For long intervals, **Overview** samples across the selection. The browser can miss presentations. Only accepted pairs receive comparison scores. [URL limits](SECURITY.md) remain four seconds, 240 pictures, 20 MiB and 1080p per deck.

**Run demo** includes a missing picture and two tones. Choose **Loop** and **Play** to repeat the same 23 scored pairs. The graphs, printout and CSV describe one sample.

On the tools page, **Filters** includes the FFmpeg command for an audio-assisted comparison with avalign. **Quality** generates a picture-only command with regional recovery. Neither command uploads footage. The [offline helper](HOME.md#offline-analysis) also enables regional checks. Full-resolution results can differ from the browser.

## Verification scope

The [Beta 3 benchmark design](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/FIELDS.md) contains 386 comparisons. The [case manifest](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/release-scope.json) pins each source, transformation, input digest, timeline and set of targets. Compare exact pairs from the Rust CLI and Rust-backed FFmpeg filter in both input orders. The evaluation uses 210 comparisons. The other 176 are for development. The browser uses smaller pictures and a separate verification procedure.

| Native evaluation | Correct / eligible | Coverage | Wrong time | Ambiguous outputs | Empty with targets |
|---|---:|---:|---:|---:|---:|
| Beta 2 | 7,556 / 18,354 | 41.17% | 3 | 50 | 59 |
| Beta 3 | 7,934 / 18,354 | 43.23% | 0 | 0 | 54 |
| Beta 4 | 8,304 / 18,354 | 45.24% | 0 | 0 | 39 |
| Beta 5 | 8,884 / 18,354 | 48.40% | 0 | 0 | 39 |
| Beta 6 | 10,675 / 18,354 | 58.16% | 0 | 0 | 35 |

[Reproduce the fixed Beta 6 replay](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/RESULTS.md). Both native paths retained all 8,884 previous matches and recovered 1,791. Picture changes contributed 895, compression 264, field processing 422 and edits 210. The two quiet sources contributed 1,012 of that total. The development split gained 976 pairs to reach 9,737/15,365.

Separate checks resolved all four file-boundary errors. Two errors remain where a color crawl changes timing inside a clip. Automatic cropping failed on four added examples. Supplying the transforms restored 60/60. The [sample checks](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/format.json) used normalized analysis copies and verified selection from 10-bit originals. The regional inputs are still 8-bit 4:2:0.


[Reproduce the fixed Beta 5 replay](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/RESULTS.md). Both native paths kept all 8,304 previous pairs and recovered 580 of the 808 proposed positions. Coverage rose from 45.24% to 48.40% with no wrong or lost pairs across the fixed comparisons.

The [Beta 4 replay](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/beta4/RESULTS.md) supplies an earlier pair map. Its [later field checks](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/beta4/FIELDS.md) remain separate. These familiar clips informed development. The same two reserve sources remain sealed until RC1.

**Transport checks.** On [four generated comparisons](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/TRANSPORT.md) with missing HLS segments or MPEG-TS clock jumps and resets, both native tools retained all 172 previous pairs and recovered 18, reaching 190 of 210. All four use the same source. They test captured transport files, outside the fixed benchmark.

**Edited quality checks.** Across [seven 24 to 30 fps examples](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/EDITED_QUALITY.md) both versions scored the expected 328 of 328 pairs, including all ten edit edges. The VMAF inputs excluded 82 second copies and 11 inserted pictures. All per-picture VMAF scores matched direct selection from the known edit map. A separate 48 fps master exposed one unresolved omission in both builds, with 47 of 48 expected pairs returned.

**Audio controls.** None of the seven evaluation sources has an original soundtrack. Measure the effect of audio separately with the same generated pictures in both runs. Compare the exact pairs, including any lost or wrong matches. On a [generated 30 to 15 fps conversion with 400 ms missing](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/audio-assist/RECOVERY.md), matching sound raised coverage from 3 to 24 of 39, including the same 21 gains with AAC. Silence, independent noise or a one-frame timing error added nothing. Unrelated video with the same sound returned zero matches. The clock-stretch test checks the matcher under drift. It does not estimate a drift curve.

**Browser checks.** Native and WebAssembly thumbnail matching agreed on 832 rows across 20 comparisons. The activity display matched native hashes on 660 planes. The browser stress test checked 12,928 pairs in 80 batches. The [playback test](tests/ui/playback.cjs) exercises two 126-second files and different starts. The [loop test](tests/ui/replay.cjs) also checks a one-second playback limit. A mobile WebKit viewport leaves physical iPhone testing open.

These results apply to repeatedly tested short samples. See [signals](SIGNALS.md), [limits](SECURITY.md) and the [Beta 4 evidence](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/RELEASE.md#verification-scope).

## Repeat the tests

Use a fresh folder with Git, Python 3.11+, NumPy, Rust and Cargo with Clippy, Node.js 24, Make, a C and C++ toolchain, pkg-config, libvmaf, a general FFmpeg and ffprobe with H.264, AAC, FFV1, VP9 and test sources. PHP runs the Gallery access tests. Run the checks as an ordinary user. After publication, the start commands below retrieve source and the native build scripts download FFmpeg 9.0.1. The application never installs system packages.

```sh
tag=suite-v0.2.0-beta.7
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

To repeat the separate nine-case audio comparison, keep the same executable paths and use the pinned test checkout. The script generates both inputs and checks the pair maps in both orders. Standard output contains JSON.

```sh
python3 -B "$ph/benchmark/experiments/audio-assist/measure.py" "$cli" "$ff" > audio-comparison.json
```

Follow [the browser and WebAssembly instructions](README.md#verify-the-release) for independent decks, paired controls, queue contention, signal charts, stress and WebKit tests. Use [the container checks](HOME.md#boundaries-and-checks) on an idle home instance and [test offline analysis](HOME.md#test-without-personal-footage) with generated media. Test equipment affects presentation counts. The native helper checks require Python assertions and Cargo offline mode after dependencies have been fetched. See [known limits](SECURITY.md).

After publication, `python3 tools/suite.py --remote` checks the five public GitHub tag targets from a Git checkout of this release. `python3 tools/verify.py --live` compares each deployed file with the checkout, including the separate tools page. The Beta 6 check covered 33 files and the player directory URL. A later website deployment may legitimately differ.

## Release policy and roadmap

Every alpha, beta, release candidate and stable milestone gets one shared tag across all five projects, a version manifest, release notes, evidence and a list of exceptions. Unchanged packages keep the same commit and Cargo version. The suite manifest also pins the standalone package-test harness separately. Development commits can proceed independently between coordinated releases.

[Public roadmap](https://ensomnia.net/lab/roadmap/)

Beta 1 included file recovery and optional audio evidence. Beta 2 added [perceptual frame activity](#perceptual-frame-activity). Beta 3 fixed the comparison set. Beta 4 added first matches in low-motion footage and audio support across cuts. Beta 5 checks gaps inside a verified half- or double-rate sequence and adds full-length local playback and selectable analysis intervals.

### Check the installed and published versions

Apply the [release checklist](tools/RELEASE-SYNC.md) at every milestone. Generate the [Homebrew recipes](https://github.com/groovybits/homebrew-ensomnia/blob/main/RELEASING.md) from the approved suite manifest. Test both commands and the [recorded handoff](examples/README.md). Keep the stock FFmpeg command available. Verify the matching crates.io archives, five tags, website and installed app before reporting that the set is synchronized. A missing signed desktop package must be called out separately.

### Beta 3 to stable

**Beta 3 freezes the benchmark.** Keep 176 development and 210 evaluation comparisons separate. Report exact gains, losses, wrong outputs and empty cases by source against Beta 2 and the previous build. Additional experiments stay separate. Preserve the correct pairs, admit no false matches on the fixed set and verify both directions and output pads at every milestone.

#### Beta 3 · 0.2.0-beta.3

See the [field timing check and full fixed replay](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.3/RELEASE.md#verification-scope). Browser samples and native decoded pictures have separate results.

#### Beta 4 · 0.2.0-beta.4

Check [optional audio](#optional-audio) on a cut with a shared soundtrack and test first matches in low-motion footage. The [fixed video benchmark](#verification-scope) keeps the same inputs and targets. The separate sound tests vary only the soundtrack when measuring its contribution.

**Release check**

Passed the [audio controls and video replay](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/RELEASE.md#verification-scope). The release required more than 7,934 correct evaluation pairs and fewer than 54 empty comparisons, with no losses or incorrect additions. It returned 8,304 correct and left 39 empty.

#### Beta 5 · 0.2.0-beta.5

Check [fields and rate changes](#half-and-double-rate-video), edits, missing HLS segments and transport clock breaks. The starting Beta 4 counts were 3,463 misses for fields and deinterlacing, 2,521 for frame-rate conversion and timing, and 1,514 for edits and gaps.

**Release check**

The [edited quality controls](#verification-scope) retained all 36 unique pairs and the first appearance of each of the 12 repeated originals in the clean 24 to 30 fps test. The edit map verified both sides of every tested cut. The separate 48 fps diagnostic still omits one expected pair.

#### Beta 6 · 0.2.0-beta.6

Completed the [fixed replay](#verification-scope), the shared color boundary check, and the [broadcast checks](tests/broadcast/BROADCAST.md).

**Release check**

Picture-change misses fell from 1,369 to 474. Compression misses fell from 1,183 to 919. The unrelated shared-graphics controls stayed empty. The automatic geometry and internal timing limitations are recorded above.

#### Beta 7 · 0.2.0-beta.7

**Play and inspect.** Keep the same player in the browser and the Mac app. Reuse a checked master, switch up to six local encodes, and inspect synchronized picture and audio graphs. Preserve each cue point and export individual ratings separately from measured results. Keep the experiment runner in preview.

**Starting point for the next cycle**

The published source pins the matching engine used for the Beta 6 benchmark. Firefox preserved 32/32 timestamps on the generated fallback control. WebKit retained the same pairs but its capture warning varied. The AVC experiment remains opt-in. The Mac preview passed hidden-window tests. A physical Spaces gesture and the 24 and 25 second iPhone Safari workflow remain open. The Mac preview is a separate local build.

#### Beta 8 · 0.2.0-beta.8

**Broadcast alignment.** Aim for 100% of the expected picture pairs on a frozen, independently labeled broadcast test set. Track correct, missed, incorrect and untested cases separately. Keep the 386 existing comparisons and the two reserved sources unchanged.

**Release check**

1. Verify identity, low motion, repeated scenes, still frames, damaged pictures, overlays, interlaced fields, geometry and format changes. Require exact frame indices and verify real repeats stay ambiguous when there is no unique answer.
2. Check large lead-ins, splices, missing sections, drift and recovery. Distinguish one-to-one pairs from a rate conversion that needs one source picture more than once. Test frame limits and preserve the original time base.
3. Run the Rust command and both FFmpeg outputs in both input orders. Report unsupported cases explicitly. Reject gains that add wrong pairs or displace previously correct matches. Recheck browser warnings and complete the device checks carried from Beta 7.

#### Beta 9 · 0.2.0-beta.9

**Run and keep an encoding experiment.** [Load the master, vary settings and run again](EXPERIMENTS.md). Use a shared settings schema on macOS and the command line. Preserve the actual encodes, exact frame maps, timing, sizes, measurements and warnings in a fresh folder.

**Release check**

1. Reproduce a controlled sweep from saved settings. Match the Mac and standalone outputs by input digest and settings. Separate wall time from reproducibility checks.
2. Run a multisource batch and verify each variant, including no matches, partial coverage and an altered clock. Check low disk, interruption, invalid settings, missing dependencies and no overwrite.
3. Open results and source files after relaunch. Use the prior settings for a second run. Verify the ratings export remains attributable to a source and variant. Keep the original intact.

#### Beta 10 · 0.2.0-beta.10

**Compare synchronized MPEG transport streams.** Start with the public [ltntstools monitor](https://github.com/LTNGlobal-opensource/ltntstools/tree/00a42be5ee9fb55d05c23d8333f7e5ae11722d56) and the [libltntstools Rust bindings](https://github.com/LTNGlobal-opensource/libltntstools/tree/c0dbb901915c175ed24d37019e729dbde360cacd/rust). Keep changes to each upstream project on a separate branch. Review the LGPL 2.1 notices, linked dependencies, source distribution and user relinking before packaging.

**Release check**

1. Inventory the public monitor features. Verify program and PID selection, PAT/PMT changes, rates, continuity gaps, PCR and PTS/DTS discontinuities, SCTE-35 events and applicable TR 101 290 checks on recorded TS files.
2. Match A and B by program and component. Preserve their packet offsets and clocks, handle wraparound and resets, then connect transport events to the aligned picture and audio timeline. Display both traces in the player and export the same evidence from the CLI.
3. Test remuxes, changed PIDs, splices, packet loss, clock resets and unmatched sections using generated fixtures. Compare against the pinned analyzer. Mark live-only features separately. Arrival jitter requires arrival timestamps and cannot be recovered from ordinary TS bytes.

#### Beta 11 · 0.2.0-beta.11

**Install and recover.** Build all five projects together and verify the release image on ARM64 and AMD64 with Docker, Compose and Podman.

**Release check**

1. Install on clean systems. Check the browser and desktop manifests against the shared player. Verify Homebrew, Cargo, CLI builds, filters and demos.
2. Compare frame maps and VMAF, CAMBI, PSNR and SSIM reports from eligible controls. Exercise queue limits and configurable concurrency. Measure startup time and peak memory.
3. Test malformed inputs, timeouts, cancellation, upgrades and rollback. Repeat the saved experiment after reinstalling. Check public downloads against the approved artifacts.

#### RC1 · 0.2.0-rc.1

Freeze all five revisions, browser matcher, settings, command options, filter graphs, report formats and scoring rules. Only then open the two reserved sources for independent review.

**Release check**

Rebuild on clean machines. Publish results, limits and supported formats. Investigate any lost or incorrect pair. Resolve release blockers before promotion. A code change requires a new candidate.

#### Stable · 0.2.0

Ship one verified set for short clips. Publish supported workflows, reproducible examples, performance bounds, abstentions, installation and rollback instructions. Verify all five release tags, packages, downloads and the live player.

**After stable** · Add matched full-reference quality reports to saved runs, cross-run comparisons, blind randomized review and wider playback profiles. Test constrained encoder recommendations on independent content after those steps. Keep size, quality, encoding time and coverage visible. Never rank missing data as a win. Continuous live matching, automatic feed switching, commercial-break detection and CDN deployment remain separate projects.

### Broadcast input and production roadmap

[Sixteen broadcast checks](tests/broadcast/BROADCAST.md) cover high-chroma H.264, HEVC, MXF and ProRes. On the tested build both native paths matched all 308 expected pictures across fourteen decodable clips. The Rust-backed FFmpeg output was 8-bit 4:2:0. The other two cases needed an external decoder. These are separate compatibility tests.

* **Native fidelity.** Test direct 8-bit and 10-bit 4:2:2 and 4:4:4 regional matching. Keep original samples, frame timestamps, field order, range and HDR metadata on the output pads. Compare checksums against selected source frames with automatic conversion disabled.
* **Broadcast files.** Include ProRes and DNxHD decoders in builds. Test MXF timecode, interlace and multiple audio tracks. Offer browser previews through a local helper with a map back to the original pictures.
* **Live ingest.** Test RTP, RTSP and SRT with an opt-in local gateway, including libsrt builds, loss, reconnects, clock resets, latency and buffer limits. Keep source credentials local. Long-running live comparisons require a rolling matcher.
* **After stable.** Pilot a [Bunny pull zone](https://bunny.net/docs/cdn/quickstart) for the static player. Keep the page, worker and WebAssembly on one origin. Version the scripts and matcher together. Revalidate HTML, check cold and warm loads, origin traffic and purge or rollback before moving public traffic. Keep media and queue operations off the CDN. [Measure public transfers](tests/ui/traffic.cjs) with Node, Playwright and Chrome.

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

## Publishing the static player

A source push, a container release and a live website update are separate steps. The commands below cover the player on an existing Labs installation. Keep the previous verified checkout and its rollback ZIP outside the public web directory. The host preserves ZIP permission bits. A default private archive can leave the page returning HTTP 403.

1. From the last verified checkout, run the pack command below with a distinct rollback filename. Check it and run the live comparison before changing the site. Stop if the current page differs from the known-good build.
2. From the intended release checkout, run the offline checks and prepare a new player archive outside the repository. The packer opens the ZIP again and checks each byte, the exact player paths, file order, timestamps and Unix mode 0644. Both release workflows test for a private index, a symlink, a path escape, an altered file and a missing file.
3. Upload only the checked archive to the private hosting folder. Extract into the correct website root, keeping the included lab/videobench/ prefix. Use the Labs packer for changes spanning multiple sections of the site.
4. Immediately run the live check below from the same release checkout. Require HTTP 200 with the expected bytes for the player directory and each of its assets. In a fresh browser run the demo with **Loop** and **Play**. Load a local file longer than two minutes. Verify the timeline extends beyond 120 seconds and **Set starts here** cues the expected clocks. Check a selected analysis interval and a full short clip.
5. On a failed check restore the checked rollback ZIP immediately, switch to the previous checkout and rerun the live check. Record the commit, archive digest, public URL and check results. Promote the deployment record only after all checks pass.

Offline commands

```sh
python3 -B tools/verify.py
python3 -B tools/test_deploy_zip.py
python3 -B tools/deploy_zip.py "$ARCHIVE"
python3 -B tools/deploy_zip.py --check "$ARCHIVE"
shasum -a 256 "$ARCHIVE"
```

Public check

```sh
python3 -B tools/verify.py --live
```
