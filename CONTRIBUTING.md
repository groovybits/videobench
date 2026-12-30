# Help build VideoBench

Use the [release checklist](RELEASE-CHECKLIST.md) to scope a change and [leave a handoff](RELEASE-CHECKLIST.md#handoff) when another person or agent will continue.

If you can describe the picture you expected and the one you saw, you can help. Try **Test Tapes → Quick test card → Run reel** in the [live player](https://ensomnia.net/lab/videobench/). Check for 23 pairs. Turn on **Gaps** and look at the extra picture on A.

* [Ask for help](https://github.com/groovybits/videobench/discussions/categories/q-a) or [suggest an improvement](https://github.com/groovybits/videobench/discussions/categories/ideas). Tell us which tool you used.
* [Report a bug](https://github.com/groovybits/videobench/issues/new/choose). Include the version next to VideoBench, how you launched it, and the signal, panel and actions that led to the first unexpected reading. What did you expect to see? Leave out private clips, stream addresses, credentials and identifying details. For security concerns, use a private channel with the maintainer.
* Looking for a first patch? Improve an unclear control label, explain a reading in [the player guide](PLAYER.md) or add a small test with a known missing picture. For larger changes, discuss the intended result first.

## Make a change

Fork the repository, clone your fork and create a topic branch. With Python 3.11+ installed, run `./start` at the root on macOS or Linux. On Windows use `py -3 tools/serve.py --open`. Reload the page to try changes after restarting the server. A new [Codespace](https://codespaces.new/groovybits/videobench?quickstart=1) offers a private static preview on port 8080. Rebuild the dev container to refresh its in-memory assets.

## From clip to report

1. [bench.js](lab/videobench/bench.js) owns deck selection, analysis and the active pair. [preview.js](lab/videobench/preview.js) prepares preview measurements.
2. The [worker](lab/videobench/engine/worker.js) calls the compiled [Rust matcher](matcher/README.md). Change the algorithm upstream in [FrameAlign](https://github.com/groovybits/framealign). Keep the browser adapter small.
3. [console.js](lab/videobench/console.js) draws the traces and coordinates the selected time. [quality.js](lab/videobench/quality.js) links verified full-file scores. [result-store.js](lab/videobench/result-store.js) owns saved browser results.
4. [tools/serve.py](tools/serve.py) serves the packaged player locally. [The Mac bridge](desktop/macos/Sources/) connects the same interface to native capture and file tools.

## Check a small patch

With Python 3.11+ and Node.js 24, run the checks that cover your change. These examples need no private recordings.

```sh
python3 -B tools/verify.py
node tests/privacy.mjs
node tests/ui/presentation-race.cjs
node tests/quality/vmaf-playhead.mjs
```

For file inspection, run `node tests/ui/stream-monitor.cjs` and `node tests/ui/local-playlist.cjs`. Repeat each with `VIDEOBENCH_WEBKIT=1`. These checks cover independent chart cursors during playback and deck preservation on unsupported local HLS selections.

To check **Stream info → Download**, run the following with FFmpeg, ffprobe, libx264 and libsvtav1 available. The cases exercise the exact file, AAC audio, restored takes, transport programs, preview refusals and a simulated Mac file grant. WebKit uses a narrow browser viewport.

```sh
for engine in 0 1
do
    for test in stream-download-boundary stream-download-restore stream-download-original stream-download-refuse stream-download-ts2 tape-set-url
    do
        VIDEOBENCH_WEBKIT=$engine node "tests/ui/$test.cjs" || exit 1
    done
done
```

For transport stream input, run `node tests/ui/ts-terminal-guard.cjs` and repeat with `VIDEOBENCH_WEBKIT=1`. The test checks terminal commands with generated recordings, reversed program order and a local movie.

For browser presets, run `node tests/ui/delivery-presets.cjs` in Chromium and repeat with `VIDEOBENCH_WEBKIT=1` for WebKit. Both runs use temporary browser storage and skip encoding.

With Playwright, FFmpeg and FFprobe installed, run `npm run test:streams` and `node tests/ui/apple-record.cjs`. Repeat with `VIDEOBENCH_WEBKIT=1` on macOS. The tests generate local movies and simulate the Apple recording bridge. See the [native build checks](desktop/ios/README.md) for the encoder itself.

For scene sections, run `node tests/ui/graph-scene-sections.cjs`. Add `--encode-b` on a host with H.264 WebCodecs and ffprobe to encode the generated clip at 24 fps, reopen the saved movie on B and check both cuts. Repeat with `VIDEOBENCH_WEBKIT=1` where supported.

For local MP4 rate changes, use a browser with WebCodecs and support for the selected output. Run each check without a flag for H.264. Repeat with `--hevc` and `--av1` where supported. The first checks all eight rates against a generated moving picture and the original AAC packets. The second exercises all four deck directions. The last reopens a downloaded MP4 and verifies the two scene cuts.

```sh
node tests/ui/record-rate.cjs --hevc
node tests/ui/advanced-directions.cjs --hevc
node tests/ui/graph-scene-sections.cjs --encode-b --hevc
```

For an AV1 input check, use the 480 × 288, 24 fps, three-second video-only MP4 from the browser writer and a short tagged AVC control. To test additional decode dependencies, generate the third clip below in an empty working directory. These commands used FFmpeg 9.0.1 with SVT-AV1 4.2.0. Other versions can choose a different frame layout. Run the Node command from the repository root with paths to the three generated files.

```sh
ffmpeg -v error -nostdin -n -filter_threads 1 -f lavfi -i testsrc2=size=640x360:rate=30 \
  -frames:v 6 -an -vf setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709,setsar=1 \
  -c:v libsvtav1 -preset 12 -crf 32 -svtav1-params lp=2:lookahead=0 -threads:v 2 \
  -pix_fmt yuv420p -colorspace bt709 -color_range tv -color_trc bt709 -color_primaries bt709 -f obu control.obu
ffmpeg -v error -nostdin -n -r 30 -f obu -i control.obu -c:v copy -movflags +faststart+write_colr control.mp4
node tests/ui/check-av1-decoder.cjs generated-av1.mp4 generated-avc.mp4 control.mp4
```

The check compares original YUV data and presentation times with FFmpeg, then rejects inconsistent headers and invalid display counts. The third file is optional. The test uses the decoder alone.

For an additional key picture with screen content tools, run the following in a fresh directory alongside the three generated controls. The test checks the fixture layout, compares every decoded picture and timestamp with FFmpeg and verifies that the Mac review output check still rejects this file. The fixed tee output requires a new filename. Only use an empty output directory.

```sh
ffmpeg -v error -nostdin -n -filter_threads 1 -f lavfi -i testsrc2=size=320x180:rate=25 \
  -frames:v 50 -map 0:v:0 -an -vf setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709,setsar=1 \
  -c:v libsvtav1 -preset 8 -b:v 1100k -g 25 -svtav1-params lp=2:scm=1 -threads:v 2 \
  -pix_fmt yuv420p -colorspace bt709 -color_range tv -color_trc bt709 -color_primaries bt709 \
  -flags:v -global_header -bsf:v extract_extradata -f tee '[f=mp4:movflags=+faststart]screen.mp4'
node tests/ui/check-av1-decoder.cjs generated-av1.mp4 generated-avc.mp4 control.mp4 screen.mp4
```

For chart navigation, run `node tests/ui/graph-navigation.cjs` and `node tests/ui/graph-audio-cursor.cjs` with Playwright installed. With FFmpeg and ffprobe installed, run `node tests/ui/rate-delivery.cjs` to check the stream table and service labels. Repeat the audio and stream checks with `VIDEOBENCH_WEBKIT=1`. Run `node tests/caption-delivery.mjs` with FFmpeg available. On macOS, run `sh desktop/macos/tests/arrival-alarms/check.sh` to check generated UDP and RTP reports offline.

For report changes, run the synthetic evidence checks from the repository root.

```sh
node tests/ui/gsi-audio-summary.mjs
node tests/ui/gsi-sync-summary.mjs
node tests/ui/gsi-section-evidence.mjs
node tests/ui/gsi-rate-answer.mjs
node tests/ui/measured-fallback.mjs
```

With Playwright installed, run `node tests/ui/apple-auto-summary.cjs`, `node tests/ui/apple-writing.cjs`, `node tests/ui/bitrate-preview.cjs` and `node tests/ui/review-stills.cjs`. Repeat with `VIDEOBENCH_WEBKIT=1`. The tests use simulated writers and intercepted requests. No provider account or private images are needed.

For a first browser check on macOS or Linux, run these commands at the repository root. Playwright starts its own local server. This test uses the built-in card and checks keyboard navigation, the graph clocks and all 23 exported pairs. It needs no FFmpeg or local clips.

```sh
npm install --ignore-scripts
npx playwright install chromium
node tests/ui/first-run.cjs
```

If you already have Chrome, set `CHROME_PATH` to its executable and skip the browser download. To refresh the two illustrated examples, run `GUIDE_SHOTS=docs node tests/ui/first-run.cjs` and inspect both PNGs before committing.

For a recording change, run `node tests/ui/record-routing.cjs` with Chrome, FFmpeg and FFprobe. The [routing test](tests/ui/record-routing.cjs) uses generated clips with different frame counts to check all four routes, cancellation, retry and automatic analysis. It also runs in `npm run test:browser`.

Open a pull request against main. Describe the visible effect, include a short reproduction or screenshot from generated signals and list the checks you actually ran. Say which browsers or builds remain untested. Don't include build directories or private measurements. [Review the terms](README.md#notices) before contributing.

## Source map

| Component | What to look for |
| --- | --- |
| [Browser interface](lab/videobench/) | Tape decks, sampled decoding, pair navigation, CSV and print |
| [Monitor and scopes](lab/videobench/scopes.js) | Transport, A/B audio, waveform, vectorscope and difference |
| [HTTPS loader](lab/videobench/feed.js) | Bounded worker requests and HLS parsing |
| [FFmpeg panel](lab/videobench/quality.js) | Filter graph generation and local report validation |
| [Rust adapter](matcher/web.rs) | Bounded buffers and WebAssembly entry points |
| [FrameAlign sources](matcher/framealign-1.1.0/) | [Pinned Rust source](https://github.com/groovybits/framealign/tree/bd44a4128a650e6389f4ae52dde1ddaad06b7be9) for this build |
| [Tests](tests/) | Generated media, URL policy, browser controls and native scoring |

The [corresponding source bundle](lab/videobench/engine/source.zip) combines `matcher/` with the two JavaScript files and notices from [engine/](lab/videobench/engine/). Its [build notes](matcher/README.md) explain how to replace the matcher independently. Keep algorithm development in the upstream Rust project so the CLI, FFmpeg and browser can share improvements.

## Verify the release

For [stable app updates](RELEASE-CHECKLIST.md#stable-app-updates), compare the exact candidate with the previous stable build. Include the tested devices, any regressions and the checks still outstanding in the handoff. Nightly builds and web fixes follow a separate schedule.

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

# Local MP4 delivery with generated media, FFmpeg, ffprobe and Playwright
node tests/ui/browser-hevc.cjs
node tests/ui/browser-hevc.cjs --av1
node tests/ui/browser-hevc.cjs --audio-check
node tests/ui/browser-hevc.cjs --av1 --audio-check
VIDEOBENCH_WEBKIT=1 node tests/ui/browser-hevc.cjs --av1 --audio-check
VIDEOBENCH_AV1_REORDER=1 node tests/ui/browser-hevc.cjs --av1 --1080 --cancel
VIDEOBENCH_WEBKIT=1 node tests/ui/browser-hevc.cjs --av1
npm run test:signals
npm run test:queue
node tests/ui/stress.cjs
```

The chart tests run on the built-in demo. Install the corresponding Playwright engines for the alternate browsers. The cadence check uses generated media. Set `HDR_FFMPEG` to a build with zscale and tonemap to exercise the optional HDR conversion.

```sh
VIDEOBENCH_FIREFOX=1 node tests/ui/activity.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/activity.cjs
npm run test:cadence
```

The demo, both chart switches, detail view, cursor and activity CSV passed in Chrome, desktop WebKit and Firefox. In the 30 fps portrait test, headless Firefox missed presentations even with slower playback. It fell below our target of 100 of 120 pictures. The player flags observed skips. For frame counts, use the native decode. Physical iPhone Safari remains unverified. A mobile viewport only exercises layout and desktop browser behavior.

To test a stalled second deck, denied playback, cancellation and reset with generated 24-second MOV files in desktop WebKit, install the Playwright WebKit browser and run these commands. The HEVC case requires libx265 and platform HEVC decoding. The mobile viewport does not emulate iPhone hardware.

```sh
VIDEOBENCH_WEBKIT=1 node tests/ui/playback.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/replay.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/solo.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/starts.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/identical.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/resume.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/stall.cjs
VIDEOBENCH_WEBKIT=1 VIDEOBENCH_HEVC=1 node tests/ui/stall.cjs
```

With Playwright's Chromium installed and suitable codec support, omit `CHROME_PATH`. Browser tests use temporary profiles and intercept media requests locally. To generate the example clips for manual testing, run `sh tests/ui/fixtures.sh`. The printed temporary folder contains `sound-a.mp4` and `sound-b.mp4`. Delete the folder after the comparison.
