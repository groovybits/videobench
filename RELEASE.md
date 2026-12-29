# Perception Studio · 1.8.10

Use the [1.8.10 release notes](RELEASE-NOTES.md) and [installation guide](INSTALL.md#run-from-source) for VideoBench and its Linux container. The [manifest](suite.json) pins the other three projects to their existing 1.1.0 versions and source revisions. The suite tag is `suite-v1.8.10`.

For a source package check, [verify the ZIP and companion files](tools/RELEASE-SYNC.md#check-the-source-downloads) against the exact release commit. Follow the [release checklist](RELEASE-CHECKLIST.md) to check each distribution channel separately.

## Previous release · 1.1.0

The instructions and results below describe the [1.1.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.1.0). Use the [archived guide](https://github.com/groovybits/videobench/blob/suite-v1.1.0/RELEASE.md) to reproduce those checks with their original links.

**Release build** · Reproduce the browser player and Mac build 27.0 from the same clean `suite-v1.1.0` checkout. Run `export VIDEOBENCH_REVISION="$(git rev-parse HEAD)"` before staging and verifying. The player badge adds the first eight characters of that commit to `1.1.0`. Reserve `tools/bump_player.py` for subsequent player updates.

**Light, sound, context.** By [Ensomnia Labs](https://ensomnia.net/lab/) · The lab that never sleeps.

**[Roadmap to 1.1.0](ROADMAP.md#road-to-110)** · [Install the suite](INSTALL.md), [inspect a recording](ANALYZERS.md#follow-a-finding) and [reopen an experiment](tools/QUEUE-TAPE.md).

[Upgrade and reopen a saved experiment](INSTALL.md#upgrade-the-player-and-reopen-an-experiment). [Capture a feed](HOME.md#capture-a-feed) in the player container or [Mac build 27.0](https://github.com/groovybits/videobench/blob/suite-v1.1.0/desktop/macos/README.md). Rehearse a handoff with two recordings and save a verified archive in TapeDeck.

[Browser preview and limits](tests/ui/PREVIEW.md) · [0.4 native comparison results](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md)

**Suite 1.1.0.** The [manifest](suite.json) pins FrameAlign 1.1.0, FFmpeg PHAlign 1.1.0 and [native TapeDeck 1.1.0](https://github.com/groovybits/tapedeck/tree/b595cff11278b29c318427f9d753b1d0e817e211). The WebAssembly matcher uses the same FrameAlign revision as the native build. The [published release](https://github.com/groovybits/videobench/releases/tag/suite-v1.1.0) includes the source ZIP, checksums, manifest and Compose file. [Downloads](https://ensomnia.net/lab/#downloads) links to the web player, container and command-line tools. The Mac and iOS projects build separately. Check [native distribution](STORE-READINESS.md) for shipping versions.

For [rollback](INSTALL.md#upgrade-the-player-and-reopen-an-experiment), keep the [1.0.0 suite](https://github.com/groovybits/videobench/releases/tag/suite-v1.0.0), your previous Mac bundle and independent tape backups.

[Install and recover](INSTALL.md) · [Manifest](suite.json) · [Changelog](CHANGELOG.md) · [Run at home](HOME.md) · [Roadmap](https://ensomnia.net/lab/roadmap/)

All four projects use `suite-v1.1.0`. The [release workflow](.github/workflows/suite.yml) checks all four tags before publishing the coordinated suite archive. Native package versions below identify the source builds. Use the pinned sources to reproduce the release checks. The home player image is separate from the [offline analysis build](HOME.md#offline-analysis).

| Project | Scope |
| --- | --- |
| [VideoBench](https://github.com/groovybits/videobench/tree/suite-v1.1.0) | Browser player and queue. The WebAssembly matcher uses [FrameAlign 1.1.0](matcher/README.md). |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v1.1.0) | Rust CLI and library, source version `1.1.0` |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v1.1.0) | Patched FFmpeg with `framealign`, `phalign`, `audioalign` and `avalign`. Graph helper source version `1.1.0` |
| [TapeDeck](https://github.com/groovybits/tapedeck/tree/suite-v1.1.0) | Version 1.1.0, local Rust library, review exchange and optional remote storage |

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

For long recordings, begin with a short aligned excerpt. A 1280 × 720 input fits up to 145 pictures at this pixel limit. If either file exceeds the limit, use a shorter excerpt or prepare equal-sized smaller pictures. Resizing changes the evidence. Record the working dimensions with the result.

## Half and double rate video

When three consecutive accepted picture pairs establish two intervals at the same 1:2 or 2:1 rate, the native regional pass can now check unfilled positions inside those intervals. For example, three confirmed pairs at A0/B0, A4/B2 and A8/B4 suggest looking at A2/B1 and A6/B3. Each proposal must pass picture checks before the tools emit a new pair.

The [shared Rust implementation](https://github.com/groovybits/framealign/blob/bd44a4128a650e6389f4ae52dde1ddaad06b7be9/CRATE.md#filling-gaps-at-double-or-half-rate) checks both neighboring pictures on each input. At least five of nine moving regions must agree, together with the whole picture and color checks. Shared black side bars can change where the regions fall. Both FFmpeg outputs retain their original pixels. An added pair cannot authorize another search.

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

Open **Encode**, select **Balanced** and make a short copy in B. Then choose a preset under **Advanced settings · Broadcast & streaming**. Check the [direct B limits](ENCODER-PLAN.md#delivery-editor), save any existing work and select **Replace B**. A failed playback check should leave the old copy in place.

**Ratings** collects personal scores and blind comparisons. **Report** shows the measurements. Choose Scopes, Streams, Picture, Cadence, Audio or A/V sync to inspect the current clips. [Tools & setup](https://ensomnia.net/lab/videobench/tools.html) opens separately for launch commands, native reports and FFmpeg recipes.

**Play** opens one or two local clips from your chosen starts. Scrub, drag the wipe or switch speakers. A shorter deck holds its final picture while the other continues. This view follows elapsed time and produces no matches or scores. Pause or scrub and press **Play** to resume. **↺** returns to the chosen starts.

Local playback runs to the end by default, including on Labs. To limit playback on a self-hosted copy, change `<body data-playback-limit-seconds="0">` in [index.html](lab/videobench/index.html) to use a positive whole number such as `120`. This caps each local deck from its selected start. Zero disables the cap. Set the analysis interval separately.

**Compare clips** and **Inspect separately** analyze the rest of each local file. Set **Analysis length** in seconds for a shorter selection. For long intervals, **Overview** samples across the selection. The browser can miss presentations. Only accepted pairs receive comparison scores. [URL limits](SECURITY.md) remain four seconds, 240 pictures, 20 MiB and 1080p per deck.

**Run VMAF** scores matched pictures from completed local files of different sizes. The [picture guide](PICTURE-QUALITY.md#offline-vmaf-in-the-browser-and-mac-app) explains the 8-bit scoring limits and how the reference size affects the frame budget.

**Test Tapes → Quick test card → Run reel** includes a missing picture and two tones. Choose **Loop** and **Play** to repeat the same 23 scored pairs. The graphs, printout and CSV describe one sample.

On the tools page, **Filters** includes the FFmpeg command for an audio-assisted comparison with avalign. **Quality** generates a picture-only command with regional recovery. Neither command uploads footage. The [offline helper](HOME.md#offline-analysis) also enables regional checks. Full-resolution results can differ from the browser.

## Verification scope

**1.1.0 checks** · Compare a saved pair and gap, [reopen the audio](tools/QUEUE-TAPE.md#reopen-saved-audio) and [check the replay](tools/QUEUE-TAPE.md#check-a-replay). Interrupt one of two workers and resume it. Restore the source tape and both reviewed encodes in a fresh library. Verify each source link and separately imported outlet decision. A local eligibility check does not enforce viewer access.

The earlier benchmark results below describe their named versions.

The [Beta 3 benchmark design](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/FIELDS.md) contains 386 comparisons. The [case manifest](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/release-scope.json) pins each source, transformation, input digest, timeline and set of targets. Compare exact pairs from the Rust CLI and Rust-backed FFmpeg filter in both input orders. The evaluation uses 210 comparisons. The other 176 are for development. The browser uses smaller pictures and a separate verification procedure.

| Native evaluation | Correct / eligible | Coverage | Wrong time | Ambiguous outputs | Empty with targets |
|---|---:|---:|---:|---:|---:|
| Beta 2 | 7,556 / 18,354 | 41.17% | 3 | 50 | 59 |
| Beta 3 | 7,934 / 18,354 | 43.23% | 0 | 0 | 54 |
| Beta 4 | 8,304 / 18,354 | 45.24% | 0 | 0 | 39 |
| Beta 5 | 8,884 / 18,354 | 48.40% | 0 | 0 | 39 |
| Beta 6 | 10,675 / 18,354 | 58.16% | 0 | 0 | 35 |
| [RC1](tests/suite/RC1.md) | 10,675 / 18,354 | 58.16% | 0 | 0 | 35 |
| [0.4 native comparison](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md) | 11,704 / 18,354 | 63.77% | 0 | 0 | 28 |

**How to read the 0.4 result.** The 210 evaluation cases gained 1,029 pairs. Of the 172 evaluation cases containing targets, 28 still produced no matches. The 176 development cases gained 1,399 pairs, reaching 11,136 of 15,365. Both native tools agreed on the pair indices, timestamps, distances, steps and decoded output in both input orders.

Across the full set, 22,840 of 33,719 pairs matched (67.74%). Both tools kept every previous match. All 70 cases with no targets produced an empty map. At least 1,440 of the 10,879 misses would conflict with the retained order. At most 9,439 can fit alongside the accepted pairs. A place on the timeline alone cannot confirm a picture.

Across both input orders, the CLI used 214.24 CPU seconds compared with 202.43 for the baseline. The FFmpeg runs used 184.45 compared with 170.94. These totals measure workload on the test machine. They do not measure real-time playback speed. [See each condition](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md) and [repeat the native checks](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/README.md#review-the-fixed-comparisons).

**Earlier results**

[Reproduce the fixed Beta 6 replay](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/RESULTS.md). Both native paths retained all 8,884 previous matches and recovered 1,791. Picture changes contributed 895, compression 264, field processing 422 and edits 210. The two quiet sources contributed 1,012 of that total. The development split gained 976 pairs to reach 9,737/15,365.

Separate checks resolved all four file-boundary errors. Two errors remain where a color crawl changes timing inside a clip. Automatic cropping failed on four added examples. Supplying the transforms restored 60/60. The [sample checks](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/format.json) used normalized analysis copies and verified selection from 10-bit originals. The regional inputs are still 8-bit 4:2:0.


[Reproduce the fixed Beta 5 replay](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/RESULTS.md). Both native paths kept all 8,304 previous pairs and recovered 580 of the 808 proposed positions. Coverage rose from 45.24% to 48.40% with no wrong or lost pairs across the fixed comparisons.

The [Beta 4 replay](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/beta4/RESULTS.md) supplies an earlier pair map. Its [later field checks](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/beta4/FIELDS.md) remain separate. These familiar clips informed development. [RC1 evaluated the two independent sources separately](tests/suite/RC1.md).

**Transport checks.** On [four generated comparisons](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/TRANSPORT.md) with missing HLS segments or MPEG-TS clock jumps and resets, both native tools retained all 172 previous pairs and recovered 18, reaching 190 of 210. All four use the same source. They test captured transport files, outside the fixed benchmark.

**Edited quality checks.** Across [seven 24 to 30 fps examples](https://github.com/groovybits/ffmpeg-phalign/blob/28118a8fb3584fe6400ef49eebe9a4f78ae50709/benchmark/experiments/beta5/EDITED_QUALITY.md) both versions scored the expected 328 of 328 pairs, including all ten edit edges. The VMAF inputs excluded 82 second copies and 11 inserted pictures. All per-picture VMAF scores matched direct selection from the known edit map. A separate 48 fps master exposed one unresolved omission in both builds, with 47 of 48 expected pairs returned.

**Audio controls.** None of the seven evaluation sources has an original soundtrack. Measure the effect of audio separately with the same generated pictures in both runs. Compare the exact pairs, including any lost or wrong matches. On a [generated 30 to 15 fps conversion with 400 ms missing](https://github.com/groovybits/ffmpeg-phalign/blob/d316034349b1aa662f8d1d824a7a7e11cf614cb9/benchmark/experiments/audio-assist/RECOVERY.md), matching sound raised coverage from 3 to 24 of 39, including the same 21 gains with AAC. Silence, independent noise or a one-frame timing error added nothing. Unrelated video with the same sound returned zero matches. The clock-stretch test checks the matcher under drift. It does not estimate a drift curve.

**Browser checks.** Native and WebAssembly thumbnail matching agreed on 832 rows across 20 comparisons. The activity display matched native hashes on 660 planes. The browser stress test checked 12,928 pairs in 80 batches. The [playback test](tests/ui/playback.cjs) exercises two 126-second files and different starts. The [loop test](tests/ui/replay.cjs) also checks a one-second playback limit. A mobile WebKit viewport covers layout in a desktop browser.

These results apply to repeatedly tested short samples. See [signals](SIGNALS.md), [limits](SECURITY.md) and the [Beta 4 evidence](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/RELEASE.md#verification-scope).

## Repeat the tests

For the native frame tests, [repeat the 386 comparisons](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/README.md#review-the-fixed-comparisons). To check the studio workflow, start with [one recorded program and two workers](INSTALL.md#test-a-recorded-program-on-two-workers). Repeat the [receiver and model recovery checks](ANALYZERS.md#repeat-the-recording-checks) using only generated pictures.

Use a fresh folder with Git, Python 3.11+, NumPy, Rust and Cargo with Clippy, Node.js 24, Make, a C and C++ toolchain, pkg-config, libvmaf, a general FFmpeg and ffprobe with H.264, AAC, FFV1, VP9 and test sources. Run the checks as an ordinary user. The commands below retrieve source and the native build scripts download FFmpeg 9.0.1. The application never installs system packages.

```sh
tag=suite-v1.1.0
for repo in videobench framealign ffmpeg-phalign tapedeck
do
    git clone --branch "$tag" --depth 1 "https://github.com/groovybits/$repo.git" "$repo" || exit 1
done
git clone https://github.com/groovybits/ffmpeg-phalign.git ph-checks
ph_revision=$(python3 -c 'import json; print(json.load(open("videobench/suite.json"))["test_support"]["ph"]["revision"])')
git -C ph-checks switch --detach "$ph_revision"
export core="$PWD/framealign" filter="$PWD/ffmpeg-phalign" ph="$PWD/ph-checks"
export gallery="$PWD/tapedeck"
cargo build --manifest-path "$core/Cargo.toml" --release --locked
export cli="$core/target/release/framealign"
sh "$filter/build-bridge.sh" "$core" --enable-libvmaf --enable-filter=libvmaf,testsrc2,setfield --enable-muxer=framecrc --enable-demuxer=yuv4mpegpipe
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

From the tagged checkout, `python3 tools/suite.py --remote` checks the four public GitHub tag targets. `VIDEOBENCH_REVISION="$(git rev-parse HEAD)" python3 tools/verify.py --live` compares each deployed file with that revision, including the separate tools page. The Beta 6 check covered 33 files and the player directory URL. A later website deployment may legitimately differ.

## First use and community

For 1.1.0, test the published pages as a new reader on narrow and wide screens.

- [ ] VideoBench opens from its README. Run the test card and find 23 pairs and one gap. Check the current screenshot against what appears. Start from a clean checkout and verify the local launcher and a private GitHub Codespace separately.
- [ ] TapeDeck shows how one master connects to multiple encodes and reviews. Add, verify and reopen a generated tape in a disposable library.
- [ ] FrameAlign and FFmpeg PHAlign show where a program resumes after an insert. Run both documented examples and compare the printed frame indices with each diagram.
- [ ] For each project, verify the release version, features, prerequisites, links, image descriptions, wiki, bug form and discussion links. Make supported and experimental features easy to distinguish. Remove duplicated history and outdated commands.
- [ ] From a fresh fork, follow the developer guide and run a focused check. Make it easy to propose an improvement without publishing private recordings or credentials.

## Release policy and roadmap

Every alpha, beta, release candidate and stable milestone gets one shared tag across all four active projects starting with Beta 8, a version manifest, release notes, evidence and a list of exceptions. Unchanged packages keep the same commit and Cargo version. The suite manifest also pins the standalone package-test harness separately. Changes land on main. Decimal steps are tasks within one beta. Release the complete set once at the numbered milestone.

[Public roadmap through 1.1.0](https://ensomnia.net/lab/roadmap/#road-to-1-0) · [Field checks and limits](ROADMAP.md#06--field-testing-and-everyday-reliability)

Beta 1 included file recovery and optional audio evidence. Beta 2 added [perceptual frame activity](#perceptual-frame-activity). Beta 3 fixed the comparison set. Beta 4 added first matches in low-motion footage and audio support across cuts. Beta 5 checks gaps inside a verified half- or double-rate sequence and adds full-length local playback and selectable analysis intervals.

### Check the installed and published versions

Keep [Downloads](https://ensomnia.net/lab/#downloads) current on every player and suite update. Link it from release notes. Label each install channel with its actual version. Follow [Developer ID packaging](tools/DEVELOPER-ID.md) before listing the Mac binary.

Apply the [release checklist](tools/RELEASE-SYNC.md) at every milestone. Generate the [Homebrew recipes](https://github.com/groovybits/homebrew-ensomnia/blob/main/RELEASING.md) from the approved suite manifest. Test both commands and the [recorded handoff](examples/README.md). Keep the stock FFmpeg command available. Verify the matching crates.io archives, four tags, website and installed app before reporting that the set is synchronized. A missing signed desktop package must be called out separately.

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

[Complete roadmap and exit checks](ROADMAP.md)

#### Beta 7 · 0.2.0-beta.7

**Review the same moment**

Use one player for the browser and Mac. Load the master in A and up to six local encodes in B, keep each start time and reuse a verified reference. Compare, wipe, loop, step, zoom, switch audio and inspect the report. Unrelated clips still play independently. Keep the graphs tied to presentation time, show gaps and export personal ratings separately from measured data. Try a short local encoding experiment on the Mac or through the companion CLI.

This is a testing release. The experimental AVC reader is optional. WebKit can report inconsistent capture warnings. Keep original timestamps and limitations in the report.

#### Beta 8 · 0.2.0-beta.8

**Functional repairs and clear results**

**Verified · 8.3** · The [Rust CLI](https://github.com/groovybits/framealign/blob/1102fe8d54f566ca561d9726872af10450d6786f/README.md#read-the-clocks-and-field-order) and [FFmpeg checks](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_clock_runs.py) covered 583 decoded timestamps, eight fixed rates, variable timing and changes in field order. Reporting preserved the tested output hashes and timestamps.

**Tape archive preview** · [TapeDeck](https://ensomnia.net/hls-video-gallery/) is the streaming front end for the public test tapes. Open both renditions, save local decks and preview data, and reopen them in another [bench window](https://ensomnia.net/hls-video-gallery/bench.html#shelf). TapeDeck presents the two native maps separately when they disagree. Beta 9 covers storage failures and desktop integration. Carry saved tapes into the Beta 10 experiment workflow. From Beta 8 the coordinated set is VideoBench, FrameAlign, FFmpeg PHAlign and TapeDeck. Historical tags keep their original names and components.

| Step | Deliverable | Acceptance check |
| --- | --- | --- |
| 8.1 · Closed | Keep the existing regression cases fixed. | Completed 386 comparisons in both directions. No new wrong pairs or lost correct pairs. The fixed suite now checks for regressions. |
| 8.2 · Passed · Output controls and gaps | Let the user limit the number of emitted pairs independently of input length. Show missing sections, repeats, lead-ins, possible substitutions and discontinuities. | The CLI and both filter outputs agree. A limit of 37 on 60 available matches emits the first 37. Show omitted matches separately from gaps. Leaving the limit off preserves output. |
| 8.3 · Passed · Cadence and clock reporting | Explain field order, rate conversions, timestamps, repeats, inserted and dropped frames using existing matches. | Verify reports against known timestamps for standard broadcast rates and variable-rate video. Keep generated pictures separate from original source frames. |
| Output fix · Passed | Keep independent filter consumers running. | [74 checks](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_drain.py) covered downstream trims, empty maps and frame limits. A seven-frame trim leaves all 60 frames on the untrimmed branch. |

The existing regression suites protect working behavior. A new feature that breaks it must be corrected or held back. Known misses stay visible, with no percentage target for moving on. The two independent sources were opened once for the RC1 review.

#### Beta 9 · 0.2.0-beta.9

**Playback and reliability**

**Beta 8.1 · Player repairs** · Stabilize graphs and loaded decks, follow the selected sound, and restore each completed local comparison on switching encodes. Save individual results in the browser by choice. The Mac preview keeps them for the current window. The native engine and both crate versions stay on Beta 8.

**Checked · 9.1** · Tested buffer limits, cancellation and [incomplete reports](https://github.com/groovybits/ffmpeg-phalign/blob/e4816163b2a0b3d00893fae4578358ee0384f6fd/verify_delivery.py). The [VMAF preview](https://github.com/groovybits/videobench/blob/4d0d73497e52db23be827860796645d027e8c8f4/NATIVE-VMAF.md) scores short matched SDR clips in development.

**Checked · 9.2** · Controlled playback, retry and export tests passed. The browser can still miss pictures under load.

**Checked · 9.3** · Chrome and Mac tests reopened local tapes. Both Mac launches returned the same 18 pairs on generated clips. The test supplied the file choices.

**Checked · 9.4** · The [Mac decoder tests](https://github.com/groovybits/videobench/blob/e24541c58827f7dae054f91bca774ff800f9182d/desktop/macos/README.md#empty-edits-and-real-black-pictures) preserved all 45 timestamps in each of four generated clips and kept recorded black frames. The SDR profile rejected PQ and HLG inputs on either deck.

**Beta 9 · Released** · [Matched VMAF](NATIVE-VMAF.md), playback, local tape recall and decoder timing are in the [four-project prerelease](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.9). The fixed regression retained all prior pairs across 386 comparisons in both input orders. Native coverage stayed at 10,675 of 18,354 eligible evaluation pairs. The [test scope](RELEASE.md#verification-scope) explains the remaining misses.

| Step | Workflow | Acceptance check |
| --- | --- | --- |
| 9.1 | Stop or interrupt a comparison | Confirm both input orders, pixel limits, peak memory and safe cleanup. |
| 9.2 | Play, switch and export | Verify long playback, WebKit warnings, Firefox fallback, background operation, source changes and exports. |
| 9.3 | Reopen tapes | Exercise explicit local saves, quota errors, source replacement and the shared web and Mac player. |
| 9.4 | Check decoder timing and exports | Skip empty edits, keep recorded pictures and compare both input orders against known timestamps. |

**Distribution** · [Synchronize the active channels](tools/RELEASE-SYNC.md) at every numbered suite beta, release candidate and stable release. Continue direct Mac and browser updates.

#### Beta 10 · 0.2.0-beta.10

**Run and save experiments**

**Beta 10 · [Encoding experiments](EXPERIMENTS.md)** · Use a local master and save each run in its own directory. Repeat with different settings. Compare signal changes only when the underlying picture pairs and times agree.

Open a master, plan a set of encodes, choose a clip or the full file and run a queue. Use the same versioned settings and job runner from the Mac interface, standalone command line, batch files and scripts. Support explicit codec, quality, bitrate, speed, GOP, B-frame, pixel format, scale, rate and audio choices as available. Show unsupported settings before encoding.

Keep the sources, actual commands, tool and model versions, settings, frame maps, warnings, timing, size, scores and notes together. Reopen a saved run, change one variable and compare a second run without overwriting the first. Cache by source identity, interval and decoding settings. Include generated fixtures for every supported playback path. Local tape recall is available. Optional S3 archives remain future work.

**Exit check** · Reproduce the same measurements from the GUI and a clean CLI run. Exercise interrupted runs, insufficient disk, file changes, zero matches and partial coverage.

#### Beta 11 · 0.2.0-beta.11

**Synchronized MPEG-TS inspection**

**Beta 11 · [Recorded transport](transport/COMPARE.md)** · Open a local comparison report in **Streams**. Select a packet or paired picture to inspect the original clocks, program tables, splices, video metadata and supported captions. Unpaired pictures stay visible.

The [native analyzer](transport/BUILD.md) handles short, trusted recordings. A file cannot establish live arrival jitter. A splice cue alone cannot establish which ad aired. See [what a recording can establish](transport/FILE-EVIDENCE.md) for the supported checks and limits.

Use [ltntstools](https://github.com/LTNGlobal-opensource/ltntstools/tree/00a42be5ee9fb55d05c23d8333f7e5ae11722d56) and [libltntstools](https://github.com/LTNGlobal-opensource/libltntstools/tree/c0dbb901915c175ed24d37019e729dbde360cacd) through the existing [Rust bindings](https://github.com/LTNGlobal-opensource/libltntstools/tree/c0dbb901915c175ed24d37019e729dbde360cacd/rust) to compare two recordings at the same point in the program. Show which transport events coincide with a picture or sound change.

Inventory the public nic_monitor functions. Classify each as available from TS packets, requiring capture timestamps or requiring a live input. For files, expose program and PID inspection, PSI and SI tables, PAT and PMT changes, continuity and transport errors, per-PID and multiplex rates, PCR, PTS and DTS, discontinuities, clock wrap, SCTE-35 events and applicable TR 101 290 checks. Link each finding to its packet position and decoded program time. Preserve both raw clocks.

| Phase | What the operator can check | Test before enabling |
| --- | --- | --- |
| 11.1 · Transport | Compare programs, PIDs, table changes, error counters, bitrate and clocks on the same timeline. | Use known remuxes, PID changes, transport errors, wrap and clock resets. Separate file evidence from live arrival data. |
| 11.2 · Splices | Compare SCTE-35 commands, descriptors, event IDs, adjusted splice times, durations, cancellations and returns. Evaluate [libklscte35](https://github.com/stoth68000/libklscte35). | Test missing, duplicated, shifted and cancelled cues across A and B. Label a cue as signaling. It cannot prove what actually aired. |
| 11.3 · Video metadata | Inspect AVC and HEVC SEI messages, including registered and unregistered user data. Associate each event with a decoded picture where possible. | Preserve unknown payloads as typed, bounded records. Test reordering and metadata dropped or altered by a transcode. |
| 11.4 · Closed captions | Start with CEA-608, then verify CEA-708 services separately. Select a service, overlay captions on each deck, step through cues and compare text, timing, placement, style and missing intervals. Evaluate teletext and OP-47 carriage separately where present. | Check roll-up, pop-on, erase, service changes, delayed cues, missing captions and discontinuities. Keep raw timing, decoded text and rendered appearance distinct. |

Start from the public [caption analyzer](https://github.com/LTNGlobal-opensource/ltntstools/blob/00a42be5ee9fb55d05c23d8333f7e5ae11722d56/src/caption_analyzer.c). Record support by codec, carriage, service and decoder. Distinguish a missing service from a service we cannot decode. Evaluate [libklvanc](https://github.com/stoth68000/libklvanc) for ancillary data where applicable.

**Exit check** · Run known remuxes, PID changes, packet loss, splices and clock resets. Compare A and B by program, track and aligned frame. A click on a graph seeks the corresponding pictures. Export the same evidence from the CLI. Show unavailable measurements when arrival timestamps are absent.

#### Beta 12 · 0.2.0-beta.12

**Picture and audio instruments**

**Beta 12 · [Picture and audio instruments](PICTURE-QUALITY.md)** · Check field timing, scaling and color range before comparing measurements.

**12.1 · Development verified** · [Mac and CLI field preparation](PICTURE-QUALITY.md#compare-interlaced-and-progressive-video) keeps source times and field identity. Progressive inputs bypass deinterlacing. Repeated fields need separate telecine review.

**12.2 · Development verified** · [Mac and CLI picture preparation](PICTURE-QUALITY.md#compare-different-picture-sizes) fits both decks to the reference display or a chosen size. Check crop, borders and range for each input. The CLI records original luma excursions. VMAF still checks the original files separately.

**12.3 · Development verified** · [CLI precision and pair replay](PICTURE-QUALITY.md#measure-precision-before-conversion) measures Y, Cb and Cr at the higher working depth and flags possible precision loss. [Offline VMAF](PICTURE-QUALITY.md#offline-vmaf-in-the-browser-and-mac-app) in the browser and Mac app fits B to A with bicubic scaling by default. Try the 192-frame Alpine Light 360p and 180p MP4s.

**12.4 · CLI development verified** · [Review frame rates and gaps](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) on a shared clock. Exact and nearest-time views report elapsed coverage, expected rate omissions and reuse without changing the scoring map.

**12.5 · Picture defects** · [Locate picture defects](PICTURE-QUALITY.md#locate-picture-defects) on each deck. Review near-black and still intervals, precision, levels, blockiness and motion. Keep unmatched positions separate from evidence of an added defect. Check the [format matrix](tests/broadcast/BROADCAST.md) and native measurements when interpreting results.

On Mac, trace selected SPTS and MPTS services to the original video packet in **MPEG-TS**. Check the program, video PID, audio PID when present, and 90 kHz clock. Positions require a verified packet header, unique timestamps and one clock translation. Unverified positions remain unavailable. Use the [separate recording report](transport/COMPARE.md) for supported caption and splice details.

Run VMAF on completed files only, on request. Keep live monitoring independent. For browser scoring, [replay the matched picture list](tests/quality/REPLAY.md) from both local originals and compare full-resolution results with native scoring. Check browser encoding separately using the [offline MP4 experiment](tests/browser-encode/README.md).

Keep Report first and offer per-stream and aligned graphs with exact values, units, zoom, cursor, keyboard navigation, missing intervals and CSV or JSON export. Make filters individually selectable. Include VMAF and its model settings, CAMBI, PSNR, SSIM, blockiness, banding, black and frozen intervals, luma and chroma differences, color shifts, whole-frame and 3×3 perceptual activity, cadence, frame rate changes, field order and precision warnings.

Support SD, NTSC and PAL forms, odd dimensions, scaling, crop, letterbox and pillarbox, progressive and interlaced sources, deinterlaced output and residual combing. Test 4:2:0, 4:2:2 and 4:4:4 at 8 and 10 bits, range conversion, SDR, HDR transfer and luminance handling, and MXF through native decoding. Retain the source pixels and label the working space. Publish the tested format matrix, including unsupported browser paths.

Use AudioAlign and AVAlign to compare fingerprints, channel layout, levels, silence, clipping, sample rate, offset and relative A/V drift. Show confidence, discontinuities and unmatched spans. Missing, dubbed or unrelated sound must leave video-only operation available.

**Exit check** · Match graphs to native measurements and known synthetic defects. Distinguish browser previews from native, full-resolution analysis. Preserve both audio tracks and active speaker selection during review.

#### Beta 13 · 0.2.0-beta.13

**Decks, analysis and experiments**

**Available in Beta 13** · Follow [measured notes](ANALYZERS.md) to a picture or packet interval and [test two bitrates](EXPERIMENTS.md#test-two-bitrates). Save a proposal with both clocks, paired samples and clips in TapeDeck. Optional local models can classify packet error patterns or prioritize an existing note. The measurements work independently.

**13.1 · Analyzers** · [Select optional measurements](ANALYZERS.md), inspect program PIDs, review ten-second thumbnails and try local LLM AI 🧠 hints. Test bounded command-line feed samples. Keep offline scoring separate from live work.

**13.2 · Scene review** · [Inspect cuts, flashes, brief changes, repeats and possible breaks](ANALYZERS.md#review-markers). Keep unpaired samples on their own clock. Save the marker evidence and available partner times as CSV. The generated controls exercise short sampled sequences. No automatic cuts or changes to matching.

**13.3 · LLM AI 🧠 reports and experiments** · Inspect the largest paired preview difference with its sample coverage. Change the suggested rates, review before encoding and reopen the test from a tape. The initial proposal uses a fixed rule. The cause remains uncertain until you check the pictures and test a change.

**13.4 · Start with the decks** · The idle Report shows which source is loaded and offers the next action. For a multiplex, jump to the video selector for the missing deck. Choose **TapeDeck** to reopen a saved test. [Run the deck checks](tests/ui/deck-guide.cjs) and [compare two programs](tests/ui/ts-video.cjs) using generated clips.

**Release check** · Load, eject and replace a source, choose each program independently and compare the intended pictures. Review an unpaired picture without adding it to the score. Open the evidence behind a proposed test and approve the settings before encoding.

#### Beta 14 · 0.2.0-beta.14

**Saved experiments and exports**

**14.1 · Keep both results in TapeDeck** · [Development build and checks](EXPERIMENTS.md#keep-both-encodes-in-tapedeck). Save a master and two encodes with their settings, sizes, versions, measurements and unpaired counts. Reopen either copy at its saved start, then save a new tape without overwriting the original.

**14.2 · Compare blind** · [Rate two encodes](EXPERIMENTS.md#compare-blind) at shared reference positions. Randomize X and Y, repeat a round, reveal the identities and save individual votes and notes. Review scene coverage and preview error separately from whole-file size, rate and runtime. Check a proposed setting against the measured result and leave missing evidence unknown.

**14.3 · Reversible edits** · [Review ranges on the reference clock](EXPERIMENTS.md#review-a-cut-without-changing-the-master). Check repeats, candidate breaks and possible coverage of gaps by another tape. Keep, remove or reorder with approval and undo. Preview silently, export the decision list and render supported local originals with aligned sound using the CLI.

**14.4 · Local renditions** · [Check two finished copies](EXPERIMENTS.md#check-an-export) for framing, size, audio, separate caption tracks, preview error and coverage. LLM AI 🧠 uses local rules to suggest settings and draft text from measured facts. Review and approve the chosen MP4 and text before saving locally. Future posting requires approval of the exact media, text, account and audience.

**Exit check** · Reopen a saved test, compare the two outcomes blind, undo a cut and verify a locally exported rendition. Confirm that cancelling sends nothing and changing the draft clears approval.

#### Beta 15 · 0.2.0-beta.15

**Live inputs and archive storage**

**15.1 · File or Live** · [Start a bounded UDP, multicast or RTP capture](desktop/macos/README.md#monitor-a-live-transport-stream). Inspect datagram arrivals in 250 ms windows and separate continuity errors, transport flags and RTP skips. Reopen the sample to read PCR spacing or play a compatible program. A recording alone cannot recover network timing. Generated loopback tests check the [receiver](desktop/macos/tests/live-receiver/) and [Mac controls](desktop/macos/tests/live-panel/).

**15.2 · Receivers and load** · Use the [same player image](HOME.md#capture-a-feed) for a bounded HLS, RTSP, SRT, UDP or RTP recording. The Mac app includes the SRT caller. Check overload, timeouts and an optional reconnect. Only UDP and RTP report datagram timing. Run VMAF offline.

**15.3 · Primary and spare** · [Rehearse on recordings](README.md#rehearse-a-handoff) using picture timing and optional audio evidence. Preview each feed and check the suggested hold. No automatic switching.

**15.4 · TapeDeck storage** · [Save a completed recording or tape folder](https://github.com/groovybits/hls-video-gallery/blob/suite-v0.2.0-beta.15/tools/tape-archive/STORAGE.md) locally, with on-demand MinIO or to an explicit external S3 destination. Restore verifies every file against the inventory. Plan HLS intervals across discontinuities without assuming every TS chunk is independently playable.

**Exit check** · Rehearse a handoff with two feeds. Check both clocks, audio continuity, stale input, lost packets, quiet content, latency and memory limits. Save a bounded recording and restore it with the same timestamps. Automatic on-air switching stays separate.

#### Beta 16 · 0.2.0-beta.16

**Install, upgrade and roll back**

**16.1 · Install Perception Studio** · [Install the suite](INSTALL.md) and list the four component versions directly from the manifest.

**Final brand and workflow check** · Use the same names, artwork and version labels in VideoBench, TapeDeck, Labs, the direct Mac build, demos and downloads. Follow the path from opening a tape through playback, comparison, export and reopening. Fix confusing controls and broken links before the freeze.

**16.2 · Protect saved work** · [Reopen both encodes](INSTALL.md#upgrade-the-player-and-reopen-an-experiment) with their selected cues and results. Cancelling a pending **Delete all** now aborts the write up to the point where the browser commits it.

**16.3 · Package and restore** · Verify Docker, Compose, Podman and GHCR images on ARM64 and AMD64, default one-at-a-time jobs, queue progress and configurable concurrency. Keep local files on the device in the web player. Confirm bounded resource use, malformed-input handling, interrupted jobs and isolated local services. Check desktop browsers, mobile layouts, Mac builds, Homebrew, Cargo, FFmpeg aliases and reproducible demos. Keep a matching rollback set.

**Exit check** · Install the current suite, recover a saved tape and reopen an experiment. Compare output maps, quality models, resource hashes and public release notes to the installed binaries.

#### RC1 · 0.2.0-rc.1

**RC1 · [Reproduce the review](tests/suite/RC1.md)** · The fixed 386 comparisons reproduced the saved traces. Two held-out sources contributed a separate 68 comparisons. Neither input order produced a wrong or extra pair. Coverage and the number of comparisons with no answer are reported separately for each group.

#### Stable · 0.2.0

**Released · Stable 0.2.0** · [Install the suite](INSTALL.md) and [reopen saved work](INSTALL.md#upgrade-the-player-and-reopen-an-experiment). The release uses the [RC1 frame matching results](tests/suite/RC1.md). Capturing a feed creates a bounded sample. VMAF runs on completed local files.

See [supported formats and scoring limits](NATIVE-VMAF.md), [run a repeatable experiment](EXPERIMENTS.md) or [start a home container](HOME.md).

#### After stable

The [1.1.0 checks](ROADMAP.md#steps-to-100) cover first use, access, backup, installation and recovery. The [iPhone and iPad pilot](ROADMAP.md#iphone-and-ipad-pilot-at-100) is separate from store distribution.

The [broadcast and streaming plan](ROADMAP.md#one-media-library-for-broadcast-and-streaming) puts station scheduling, private playout rehearsals and the full two-way bridge between MPEG-TS and adaptive streaming after 1.1.0.

The [AWS cloud encoding phase](ROADMAP.md#aws-cloud-encoding) is a proposal for optional temporary EC2 encoder fleets. Start only after approval of the inputs, recipe and limits. Bring renditions and measurements back into TapeDeck and stop the workers after completion or cancellation.

Keep edge-case recovery research and new matching methods on separate branches after MVP. Explore a full multitrack editor after the first release. Measure cold and repeat bandwidth before a Bunny CDN trial for public player assets. Test cache invalidation, rollback and cost separately from the local media workflow. Keep production automatic switching and any upstream FFmpeg submission subject to their own engineering review.

### Broadcast input and production roadmap

[Sixteen broadcast checks](tests/broadcast/BROADCAST.md) cover high-chroma H.264, HEVC, MXF and ProRes. On the tested build both native paths matched all 308 expected pictures across fourteen decodable clips. The Rust-backed FFmpeg output was 8-bit 4:2:0. The other two cases needed an external decoder. These are separate compatibility tests.

* **Native fidelity.** Test direct 8-bit and 10-bit 4:2:2 and 4:4:4 regional matching. Keep original samples, frame timestamps, field order, range and HDR metadata on the output pads. Compare checksums against selected source frames with automatic conversion disabled.
* **Broadcast files.** Include ProRes and DNxHD decoders in builds. Test MXF timecode, interlace and multiple audio tracks. Offer browser previews through a local helper with a map back to the original pictures.
* **Live ingest.** [Capture a bounded sample](HOME.md#capture-a-feed) using UDP, multicast, RTP, SRT, HLS or RTSP. Check delivery, reconnects and clock changes before comparing the saved files. Keep source credentials local. Long-running live comparisons require a rolling matcher.
* **Optional hosting trial.** Evaluate a [Bunny pull zone](https://bunny.net/docs/cdn/quickstart) for the static player. Keep the page, worker and WebAssembly on one origin. Version the scripts and matcher together. Revalidate HTML, check cold and warm loads, origin traffic and purge or rollback before moving public traffic. Keep media and queue operations off the CDN. [Measure public transfers](tests/ui/traffic.cjs) with Node, Playwright and Chrome.

### Perceptual frame activity

Compare successive pictures **within each deck**. Try the quick test card, scrub to a peak, then switch off **Whole** to isolate **Peak 3×3**. The latter shows the largest change among usable regions. A ticker can move in one region while most of the picture stays still. Each trace counts changed bits in a 64-bit mean hash. Four changed bits give 6.25% regardless of the clip. This percentage measures hash distance. It cannot tell you what percentage of pixels moved.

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
4. Immediately run the live check below from the same release checkout. Require HTTP 200 with the expected bytes for the player directory and each of its assets. In a fresh browser select **Test Tapes → Quick test card → Run reel** with **Loop** and **Play**. Load a local file longer than two minutes. Verify the timeline extends beyond 120 seconds and **Play** resumes from a scrub without changing the deck starts. Check a selected analysis interval and a full short clip.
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
