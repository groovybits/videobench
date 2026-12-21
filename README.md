# VideoBench

**Ensomnia Labs video tools · Alpha 1** · [Coordinated release](RELEASE.md) · [Versions](suite.json) · [Privacy and security](SECURITY.md) · [Engineering notes](https://ensomnia.net/lab/news/videobench/)

[Open the workbench](https://ensomnia.net/lab/videobench/) · [Changelog](CHANGELOG.md) · [FrameAlign](https://github.com/groovybits/framealign) · [FFmpeg integration](https://github.com/groovybits/ffmpeg-phalign)

Compare two short videos, find where they diverge, and inspect corresponding pictures on a common timeline. The browser runs the Rust FrameAlign matcher in WebAssembly. VideoBench is a research preview from [Christi Kennedy at Ensomnia Labs](https://ensomnia.net/lab/about/).

![Two sequences with one missing picture](lab/videobench-v1.jpg)

[Run at home](HOME.md) · [Explore the graphs and CAMBI](SIGNALS.md)

## Try a missing frame

Open the demo and step back one pair, then forward again. The reference advances from sample 9 to 11 while the encode advances from 9 to 10. Drag the wipe, switch to the amplified difference view or compare the waveform and vectorscope. Select Loop and Play, then switch the speaker between A and B to hear two test tones.

For your own material, drop the reference into A and the encode into B. Select **Compare clips** and keep the tab visible. Local MP4, MOV and WebM files can be up to 256 MiB and 4K UHD. VideoBench automatically compares the first four seconds or 240 presented pictures of each file, whichever comes first. Original files stay intact. The page and printout identify trimmed decks. The CSV fields `a_truncated` and `b_truncated` flag that cutoff separately from playback problems. Use similar framing and the same display aspect ratio. The browser must support the codecs.

**Identical files** appear in both decks after one decode. VideoBench verifies every byte of equal-sized local files before reusing a preview. The matcher still runs. CSV `identical_files=1` records that both decks share one decode. This is a self-comparison and cannot test whether independent decodes dropped different pictures.

If playback stalls, VideoBench keeps the completed deck. It can keep a usable partial excerpt or retry only the affected deck by seeking. If the browser also blocks paused seeks, tap **Tap to play A** or **Tap to play B** on the monitor to continue. Cancel works while waiting.

**Seek preview** limits the comparison to ten samples per second on each side. The completed side keeps the nearest captured picture per time slot and its original timestamp. The recovered side uses seek targets or the playback clock. The CSV sets `seek_preview` to 1. Treat timing as approximate. **Partial preview** marks early stops on screen, in print and in CSV (`a_partial`, `b_partial`). Inspect these results visually and use native FrameAlign or FFmpeg for frame counts, edits and precise timing.

* Local files stay in the tab. No video goes to an analysis server. **Clear** releases both sources.
* The optional URL loader contacts the selected host from your browser. Use trusted public HTTPS links with CORS access. The URL limit is four seconds, 20 MiB, 1080p and 240 samples. It accepts MP4, WebM or one 1–4 second fragmented MP4 segment from an unencrypted HLS media playlist. The host sees the request. Redirects, credentials, master playlists and continuous streams are unsupported.
* Matching uses video only. The speaker follows the selected clip's timestamps. A gap can cause an audible jump. The browser can skip presentations, so inspect a gap before classifying it as an edit.
* The CSV and printable report describe matched browser samples. A value of 1 in `a_capture_warning` or `b_capture_warning` means the browser reported missed or uncaptured pictures on that deck. A zero cannot establish a complete decode. The preview score pools RGB error on scaled pictures. Independent FFmpeg tests work on full-resolution pairs.

## Run locally

[Home installation and queue settings](HOME.md) · [Docker and Podman Compose](compose.registry.yaml) · [Offline FFmpeg reports](HOME.md#offline-analysis)

From the source folder, run `python3 tools/serve.py --open` with Python 3.11 or later. Or run `docker compose up --build` or `podman compose up --build` and open [the local bench](http://127.0.0.1:8080/). One comparison runs at a time by default. **Player setup** generates a command for 1–4 simultaneous comparisons. No footage goes to the queue.

## Full-resolution quality

Choose any combination of VMAF, PSNR, SSIM and full-reference CAMBI. With all four off, the command aligns and logs pairs only. Put `reference.mp4` and `encode.mp4` in an empty working directory. Copy the command from the page and run it there with the [patched FFmpeg build](https://github.com/groovybits/ffmpeg-phalign) on your PATH. It writes or replaces `alignment.log` and, when scoring, `quality.json`. See [Align before VMAF](https://ensomnia.net/lab/news/align-before-vmaf/).

Use **Open quality.json** to inspect the resulting report. The browser cannot verify which clips generated an imported report. Check coverage and the frame map alongside the scores. FFmpeg logs use zero-based positions, while the browser displays one-based sample numbers.

## Explore the instruments

Six preview graphs follow the monitor. For full-resolution traces, select **Metrics** and then **Sample with CAMBI** or **Sample signals**. The samples use an independent FFmpeg test pattern. [Read the signal guide](SIGNALS.md) to import your own measurements, inspect original timestamps and interpret the limits of bit-usage and blockiness measurements.

## Verify the release

Run from the repository root. The offline tests use generated media. Only the explicit `--live` check requests the published web files.

```sh
# Standard libraries only, Python 3.11 or later and Node.js 24
python3 tools/verify.py
node tests/privacy.mjs
node tests/matcher/stress.mjs
python3 tools/verify.py --live

# Rust 1.100.1 with wasm32-unknown-unknown installed, Node.js 24 and a POSIX shell
sh matcher/build.sh
cmp matcher/framealign.wasm lab/videobench/engine/framealign.wasm
sh matcher/verify.sh ../lab/videobench/engine

# FFmpeg with libx264, libvpx-vp9 and AAC, plus ffprobe and Node.js 24
sh tests/feed/test-feed.sh

# Also needs ffmpeg-phalign with framealign and libvmaf on PATH
node tests/quality/check.mjs

# Playwright with a Chrome or Chromium build that decodes H.264 and AAC
npm install --ignore-scripts
export CHROME_PATH="/path/to/chrome"
npm run test:browser
node tests/ui/stress.cjs
```

To test a stalled second deck, denied playback, cancellation and reset with generated 24-second MOV files in desktop WebKit, install the Playwright WebKit browser and run these commands. The HEVC case requires libx265 and platform HEVC decoding. The mobile viewport does not emulate iPhone hardware.

```sh
VIDEOBENCH_WEBKIT=1 node tests/ui/identical.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/resume.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/stall.cjs
VIDEOBENCH_WEBKIT=1 VIDEOBENCH_HEVC=1 node tests/ui/stall.cjs
```

With Playwright's Chromium installed and suitable codec support, omit `CHROME_PATH`. Browser tests use temporary profiles and intercept media requests locally. To generate the example clips for manual testing, run `sh tests/ui/fixtures.sh`. The printed temporary folder contains `sound-a.mp4` and `sound-b.mp4`. Delete the folder after the comparison.

## Source map

| Component | What to look for |
| --- | --- |
| [Browser interface](lab/videobench/) | Tape decks, sampled decoding, pair navigation, CSV and print |
| [Monitor and scopes](lab/videobench/scopes.js) | Transport, A/B audio, waveform, vectorscope and difference |
| [HTTPS loader](lab/videobench/feed.js) | Bounded worker requests and HLS parsing |
| [FFmpeg panel](lab/videobench/quality.js) | Filter graph generation and local report validation |
| [Rust adapter](matcher/web.rs) | Bounded buffers and WebAssembly entry points |
| [FrameAlign sources](matcher/framealign-0.3.0-alpha.9-bridge.12/) | Pinned snapshot of the [published crate](https://crates.io/crates/framealign/0.3.0-alpha.9-bridge.12) |
| [Tests](tests/) | Generated media, URL policy, browser controls and native scoring |

The [corresponding source bundle](lab/videobench/engine/source.zip) combines `matcher/` with the two JavaScript files and notices from [engine/](lab/videobench/engine/). Its [build notes](matcher/README.md) explain how to replace the matcher independently. Keep algorithm development in the upstream Rust project so the CLI, FFmpeg and browser can share improvements.

## Notices

Copyright © 2026 Christi Kennedy. The Rust matcher and its WebAssembly adapter are LGPL-2.1-or-later. See the [license and notices](lab/videobench/engine/NOTICE.txt) and [Rust third-party notices](matcher/rust-notices/). This release preserves the existing terms. No additional license is granted here for the separate site interface, branding or artwork.
