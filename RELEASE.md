# Ensomnia Labs video tools · Alpha 2

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Read the engineering note](https://ensomnia.net/lab/news/videobench/) · [Get the release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-alpha.2) · [Manifest](suite.json)

One tag, `suite-v0.2.0-alpha.2`, identifies this test set across five repositories. The version belongs to the set. Individual packages keep their own version numbers. VideoBench hosts the single GitHub prerelease. [Run the player at home](HOME.md) with Python or the Docker and Podman image `ghcr.io/groovybits/videobench:0.2.0-alpha.2`. The `edge` tag tracks development. The two custom FFmpeg builds are separate. No system FFmpeg replacement is required.

| Code at the release tag | Role |
| --- | --- |
| [VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-alpha.2) | Browser workbench for inspecting individual decks and pairs, monitoring sound and importing local quality reports |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-alpha.2) | Rust library, standalone CLI and browser matcher input, [crate 0.3.0-alpha.9-bridge.12](https://crates.io/crates/framealign/0.3.0-alpha.9-bridge.12) |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-alpha.2) | Rust-backed `framealign`, native `phalign`, `audioalign` and `avalign`. The [0.1.0-alpha.5 crate](https://crates.io/crates/ffmpeg-phalign/0.1.0-alpha.5) builds graphs and reads their output |
| [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-alpha.2) | Separate FFmpeg filter for one- or two-picture interruptions |
| [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-alpha.2) | Version 1.5.2, delivery and quality inspection |

## What changed

[Choose start times](README.md#choose-a-start-for-each-deck) separately for local sources. Inspect one or both decks and save independent signals, including when a comparison yields zero pairs. Use the [instrument guide](SIGNALS.md) for browser previews and full-resolution FFmpeg reports. The home player adds a shared queue with one active job by default. The [optional offline analysis image](HOME.md#offline-analysis) runs on the operator’s machine. The Rust matcher and published crate versions stay unchanged.

## Measurements

These results come from controls generated for specific tasks. They have different denominators. They do not estimate how often the system will choose the correct picture in arbitrary footage.

| Test | What we observed |
| --- | --- |
| [Rust and FFmpeg packaging](https://github.com/groovybits/ffmpeg-phalign/tree/080b9c2310f85ce6d253561f130b72ffd25567e1/crate-test) | 107 library, 127 CLI and 1 documentation test passed. The graph helper passed 2 unit and 2 documentation tests. Both Clippy runs passed with warnings treated as errors. |
| Five-second known edit | 119/119 expected pairs on each of 12 paths covering two filters, three metrics and both input orders. The CLI and Rust library agreed on the map. |
| [Cadence and gap recovery](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v0.2.0-alpha.2/test_bridge.py) | 510/870 eligible pairs without relock and 870/870 with relock enabled, counted once across input orders. Includes a 1,200-picture insertion, 600-picture lead-in, rate changes and repeated frames. The scene check detected 60/60 generated cuts with no extra cuts. It recovered 1,326/1,328 eligible unique pairs, with 80 ambiguous copies counted separately. |
| [VMAF](tests/suite/metrics.sh) | 136/136 shared pictures on another edit. Both filters matched the known map in both orders. VMAF was 98.12 on the aligned pairs and 44.80 on the same delivery pictures by timestamp. Enabling gap traces preserved all seven scores and left 42 hints unscored on a separate control. Both directions withheld all three known blends on the blend control. |
| [Sound](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v0.2.0-alpha.2/test_audioalign.py) | 32 PCM and 6 AAC offsets in both orders. Three A/V cases returned 57, 59 and 60 pairs with sample and picture bytes checked. Silence, periodic audio and unrelated audio withheld. |
| [Filter boundaries](tests/suite/bounds.py) | 10 valid cases with packet checks and 16 expected refusals without output. Tested 2,048 vs 2,049 pictures, half a second and 12 seconds of audio and adjacent sample counts, PHAlign options and invalid relock values. The combined pixel ceiling was not exercised. |
| Native PHAlign and RogueDetect | PHAlign signed color-difference checks and 20 formats. RogueDetect passed 21 native checks, three edge cases, 20 formats, 30,000 picture decisions in 12 configurations and the alignment event tests. |
| HLS Video Gallery | Local quality renderer, VMAF smoke and explorer passed. The Mac passed 82/91 Python tests and skipped nine requiring PHP. [Linux CI](https://github.com/groovybits/hls-video-gallery/actions/runs/50754783435) passed 91/91 and skipped the VMAF smoke. HDR normalization still needs a combined libvmaf and zscale build. |
| [WebAssembly](tests/matcher/stress.mjs) | 80 synthetic batches of 240 or 300 samples, 12,928/12,928 expected pairs with zero extras. Flat and unrelated controls emitted no pairs. All 96 workers exited, including 16 cancelled after start. The page caps inputs at 240. |
| [Independent inspection](tests/ui/solo.cjs) | Tests cover A alone, B alone, separate playheads, sound switching, loop and returning to the 23-pair demo. Generated unrelated portrait clips of 24 and 25 seconds exercise the zero-pair path. |
| [Local start times](tests/ui/starts.cjs) | Two 10 Hz seek-preview runs found zero pairs at the opening and 40 and 39 pairs after setting A to 1.125 s and B to 6.125 s. Every exported pair retained the five-second difference. Independent exports also covered two starts beyond 60 seconds in the same file. |
| [Playback](tests/ui/stress.cjs) and [sampling](tests/ui/check.cjs) | Tests cover repeated demo resets, cancellation, speaker changes, missed presentations and resource cleanup. Handle counts cannot establish peak memory use. Desktop WebKit at a phone viewport leaves physical iPhone behavior unverified. |
| [Quality](tests/quality/check.mjs) | 16 on/off combinations, each with the known 47-pair map. Full means and the first worst value of each selected metric matched the generated native JSON. |
| [Media loader](tests/feed/test-feed.mjs) and [page controls](tests/privacy.mjs) | 133 offline checks, 115 mocked GET requests, 94 terminated loader workers, 48 decoded HLS pictures, 25 imports of 2,048 generated report rows and checks of the page policy and command isolation. |

## Repeat the tests

Use a fresh folder with Git, Python 3.11+, NumPy, Rust and Cargo with Clippy, Node.js 24, Make, a C and C++ toolchain, pkg-config, libvmaf, a general FFmpeg and ffprobe with H.264, AAC, FFV1, VP9 and test sources. PHP runs the Gallery access tests. Run the checks as an ordinary user. The start commands below retrieve source and the native build scripts download FFmpeg 9.0.1. The application never installs system packages.

```sh
tag=suite-v0.2.0-alpha.2
for repo in videobench framealign ffmpeg-phalign ffmpeg-roguedetect hls-video-gallery
do
    git clone --branch "$tag" --depth 1 "https://github.com/groovybits/$repo.git" "$repo" || exit 1
done
git clone https://github.com/groovybits/ffmpeg-phalign.git ph-checks
git -C ph-checks switch --detach 080b9c2310f85ce6d253561f130b72ffd25567e1
export core="$PWD/framealign" filter="$PWD/ffmpeg-phalign" ph="$PWD/ph-checks"
export rog="$PWD/ffmpeg-roguedetect" gallery="$PWD/hls-video-gallery"
cargo build --manifest-path "$core/Cargo.toml" --release --locked
export cli="$core/target/release/framealign"
sh "$filter/build-bridge.sh" "$core" --enable-libvmaf --enable-filter=libvmaf,testsrc2 --enable-muxer=framecrc
(cd "$rog" && sh build.sh)
export rd="$rog/ffmpeg-rogue"
```

Set `ff` to the absolute executable path printed by `build-bridge.sh`. Use a build with the four alignment filters, libvmaf and its CAMBI and float SSIM features, testsrc2 and framecrc. Keep the general FFmpeg on PATH for fixture generation. Make the patched program available to the quality command under the name `ffmpeg-phalign`, for example with a local symlink in this fresh folder.

```sh
export ff=/absolute/path/printed/by/build-bridge/ffmpeg
mkdir -p local-bin
ln -s "$ff" local-bin/ffmpeg-phalign
export PATH="$PWD/local-bin:$PATH"
cd videobench
sh tests/suite/native.sh
npm test
node tests/quality/check.mjs
```

Follow [the browser and WebAssembly instructions](README.md#verify-the-release) for independent decks, paired controls, queue contention, signal charts, stress and WebKit tests. Use [the container checks](HOME.md#boundaries-and-checks) on an idle home instance and [test offline analysis](HOME.md#test-without-personal-footage) with generated media. Test equipment affects presentation counts. The native helper checks require Python assertions and Cargo offline mode after dependencies have been fetched. See [known limits](SECURITY.md).

After publication, `python3 tools/suite.py --remote` checks the five public GitHub tag targets from a Git checkout of this release. `python3 tools/verify.py --live` compares the 22 deployed files to the checkout. A later website deployment may legitimately differ.

## Release policy and roadmap

Every alpha, beta, release candidate and stable milestone gets one shared tag across all five projects, a version manifest, release notes, evidence and a list of exceptions. Unchanged packages keep the same commit and Cargo version. The suite manifest also pins the standalone package-test harness separately. Development commits can proceed independently between coordinated releases.

[Public roadmap](https://ensomnia.net/lab/roadmap/)

* **Next alpha** — Test how compression, overlays, repeats and weak blends affect the first reliable match and recovery after a gap. Compare maps across the standalone and FFmpeg paths. Track correct pairs lost alongside new recoveries.
* **Beta** — Run independent compressed holdouts with known edits and an equal search budget for video-only and audio-assisted candidates. Count wrong matches, correct matches lost, unresolved pictures and time to recover after cuts. Cover blends, loops, silence, replaced audio, low motion, ticker graphics, long gaps, frame-rate and bit-depth conversions. Add real-device Safari, Firefox and mobile checks and finish HDR validation.
* **Release candidate** — Freeze graph options, CLI and report formats. Rebuild from clean machines. Measure peak process memory and decoder use, verify full pixel budgets, complete an independent security review, and rehearse upgrades and rollback.
* **Stable** — Publish the supported format matrix, end-to-end installation and demo instructions, and a signed-off regression report for the exact set. Require no unexplained new false matches or lost correct pairs on frozen controls. Document remaining ambiguity.
* **Separate research** — Continuous live playback and recovery with bounded memory. The first stable target is bounded clips.

### Perceptual frame sync for primary and secondary feeds

This [planned operator workflow](https://ensomnia.net/lab/roadmap/#feed-sync) would help a broadcaster line up two paths carrying the same program before switching feeds. First compare short recordings. Then test continuous tracking with a bounded buffer. The initial goal is a delay recommendation for the operator. VideoBench does not switch live feeds.

* Match distinctive picture sequences across different encodes and independent timestamp origins. Report the leading feed, offset in milliseconds, the frame equivalent at the stated rate, drift and confidence. Use actual presentation times when cadence varies.
* Check audio independently when both feeds carry the same sound. Keep a soundtrack change or A/V offset visible separately. A timing estimate alone never qualifies a pair for picture quality scoring.
* Withhold the recommendation when the match is ambiguous or the feeds diverge. Require fresh evidence after local inserts, gaps, frozen pictures and source changes.

For a first test, delay the secondary by nine frames at 30 fps. Expect a recommendation to delay the primary by 300 ms. Swap the inputs and verify that the indicated side reverses. Add a one-sided ad break and measure false locks, time to regain sync, residual timing error, added latency and peak buffer use.
