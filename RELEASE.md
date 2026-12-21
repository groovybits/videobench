# Ensomnia Labs video tools · Alpha 1

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Read the engineering note](https://ensomnia.net/lab/news/videobench/) · [Get the release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-alpha.1) · [Manifest](suite.json)

One tag, `suite-v0.2.0-alpha.1`, identifies this test set across five repositories. The version belongs to the set. Individual packages keep their own version numbers. This is a source release with a ready-to-run static web app. The two custom FFmpeg builds are separate. No system FFmpeg replacement is required.

| Code at the release tag | Role |
| --- | --- |
| [VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-alpha.1) | Browser workbench for inspecting pairs, monitoring sound and importing local quality reports |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-alpha.1) | Rust library, standalone CLI and browser matcher input, [crate 0.3.0-alpha.9-bridge.12](https://crates.io/crates/framealign/0.3.0-alpha.9-bridge.12) |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-alpha.1) | Rust-backed `framealign`, native `phalign`, `audioalign` and `avalign`. The [0.1.0-alpha.5 crate](https://crates.io/crates/ffmpeg-phalign/0.1.0-alpha.5) builds graphs and reads their output |
| [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-alpha.1) | Separate FFmpeg filter for one- or two-picture interruptions |
| [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-alpha.1) | Version 1.5.2, delivery and quality inspection |

## Measurements

These results come from controls generated for specific tasks. They have different denominators. They do not estimate how often the system will choose the correct picture in arbitrary footage.

| Test | What we observed |
| --- | --- |
| [Rust and FFmpeg packaging](https://github.com/groovybits/ffmpeg-phalign/tree/dad2b3304bba30dedfffd3c1ae217436fa3c4670/crate-test) | 107 library, 127 CLI and 1 documentation test passed. The graph helper passed 2 unit and 2 documentation tests. Both Clippy runs passed with warnings treated as errors. |
| Five-second known edit | 119/119 expected pairs on each of 12 paths covering two filters, three metrics and both input orders. The CLI and Rust library agreed on the map. |
| [Cadence and gap recovery](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v0.2.0-alpha.1/test_bridge.py) | 870/870 eligible pairs with relock enabled, counted once across input orders. Includes a 1,200-picture insertion, 600-picture lead-in, rate changes and repeated frames. The scene check detected 60/60 generated cuts with no extra cuts. |
| [VMAF](tests/suite/metrics.sh) | 136/136 shared pictures on another edit. Both filters matched the known map in both orders. VMAF was 98.12 on the aligned pairs and 44.80 on the same delivery pictures by timestamp. Enabling gap traces preserved all seven scores and left 42 hints unscored on a separate control. |
| [Sound](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v0.2.0-alpha.1/test_audioalign.py) | 32 PCM and 6 AAC offsets in both orders. Three A/V cases returned 57, 59 and 60 pairs with sample and picture bytes checked. Silence, periodic audio and unrelated audio withheld. |
| [Filter boundaries](tests/suite/bounds.py) | 10 valid cases with packet checks and 16 expected refusals without output. Tested 2,048 vs 2,049 pictures, half a second and 12 seconds of audio and adjacent sample counts, PHAlign options and invalid relock values. The combined pixel ceiling was not exercised. |
| Native PHAlign and RogueDetect | PHAlign signed color-difference checks and 20 formats. RogueDetect passed 21 native checks, three edge cases, 20 formats, 30,000 picture decisions in 12 configurations and the alignment event tests. |
| HLS Video Gallery | Local quality renderer, VMAF smoke and explorer passed. The Mac passed 82/91 Python tests and skipped nine requiring PHP. [Linux CI](https://github.com/groovybits/hls-video-gallery/actions/runs/50754783435) passed 91/91 and skipped the VMAF smoke. HDR normalization still needs a combined libvmaf and zscale build. |
| [WebAssembly](tests/matcher/stress.mjs) | 80 synthetic batches of 240 or 300 samples, 12,928/12,928 expected pairs with zero extras. Flat and unrelated controls emitted no pairs. All 96 workers exited, including 16 cancelled after start. The page caps inputs at 240. |
| [Playback](tests/ui/stress.cjs) | 25 demo resets, 10 active decoder cancellations, one URL cancellation, 120 speaker switches, 147 object URLs and 30 workers. No observed decoder, audio source, worker or object URL remained active at the end. These are handle counts, not a total memory measurement. |
| [Browser sampling](tests/ui/check.cjs) | The same 1080p60 file presented 237, 239 or 240 of 240 pictures on different passes. The final run matched all 240 timestamps. Printed and CSV warning propagation was also checked with a simulated drop on B. |
| [Quality](tests/quality/check.mjs) | 16 on/off combinations, each with the known 47-pair map. Full means and the first worst value of each selected metric matched the generated native JSON. |
| [Media loader](tests/feed/test-feed.mjs) and [page controls](tests/privacy.mjs) | 133 offline checks, 115 mocked GET requests, 94 terminated loader workers, 48 decoded HLS pictures, 25 imports of 2,048 generated report rows and checks of the page policy and command isolation. |

## Repeat the tests

Use a fresh folder with Git, Python 3.11+, NumPy, Rust and Cargo with Clippy, Node.js 24, Make, a C and C++ toolchain, pkg-config, libvmaf, a general FFmpeg and ffprobe with H.264, AAC, FFV1, VP9 and test sources. PHP runs the Gallery access tests. Run the checks as an ordinary user. The start commands below retrieve source and the native build scripts download FFmpeg 9.0.1. The application never installs system packages.

```sh
tag=suite-v0.2.0-alpha.1
for repo in videobench framealign ffmpeg-phalign ffmpeg-roguedetect hls-video-gallery
do
    git clone --branch "$tag" --depth 1 "https://github.com/groovybits/$repo.git" "$repo" || exit 1
done
git clone https://github.com/groovybits/ffmpeg-phalign.git ph-checks
git -C ph-checks switch --detach dad2b3304bba30dedfffd3c1ae217436fa3c4670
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
python3 tools/suite.py
sh tests/suite/native.sh
npm test
node tests/quality/check.mjs
```

Follow [the browser and WebAssembly instructions](README.md#verify-the-release), then run `npm run test:stress` with the same Chrome path. Test equipment affects presentation counts. The native helper checks require Python assertions and Cargo offline mode after dependencies have been fetched. See [known limits](SECURITY.md).

After publication, `python3 tools/suite.py --remote` checks the five public GitHub tag targets from a Git checkout of this release. `python3 tools/verify.py --live` compares the 18 deployed files to the checkout. A later website deployment may legitimately differ.

## Release policy and roadmap

Every alpha, beta, release candidate and stable milestone gets one shared tag across all five projects, a version manifest, release notes, evidence and a list of exceptions. Unchanged packages keep the same commit and Cargo version. The suite manifest also pins the standalone package-test harness separately. Development commits can proceed independently between coordinated releases.

* **Beta** — Run independent compressed holdouts with known edits and an equal search budget for video-only and audio-assisted candidates. Count wrong matches, correct matches lost, unresolved pictures and time to recover after cuts. Cover blends, loops, silence, replaced audio, low motion, ticker graphics, long gaps, frame-rate and bit-depth conversions. Add real-device Safari, Firefox and mobile checks and finish HDR validation.
* **Release candidate** — Freeze graph options, CLI and report formats. Rebuild from clean machines. Measure peak process memory and decoder use, verify full pixel budgets, complete an independent security review, and rehearse upgrades and rollback.
* **Stable** — Publish the supported format matrix, end-to-end installation and demo instructions, and a signed-off regression report for the exact set. Require no unexplained new false matches or lost correct pairs on frozen controls. Document remaining ambiguity.
* **Separate research** — Continuous live playback and recovery with bounded memory. The first stable target is bounded clips.
