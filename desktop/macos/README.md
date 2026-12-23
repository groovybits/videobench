# GroovyVideoBench Desktop for macOS

This development build wraps the [shared VideoBench player](../../lab/videobench/) in a Swift AppKit window. It uses system WebKit with native file selection and report saving. Local media stays on the Mac. Loading remote media or opening an external link uses the network.

## Development preview · Matched VMAF

The player can request a local measurement for two MP4s chosen in its own file pickers. This requires a Homebrew FrameAlign build with `--vmaf`, the matching FFmpeg filters, FFprobe, Homebrew Python 3 and libvmaf with the 3H model. Beta 8.1 ships without the new command. You can also open a quality JSON file without changing the selected decks.

Use self-contained files of up to 256 MiB each, with 1–64 progressive 1920×1080 frames per file at up to 30 fps, tagged limited-range BT.709 SDR in 8-bit 4:2:0. This command scores the whole file. For an excerpt, prepare separate files first. The app allows one native VMAF run across all windows. Changing a deck or closing the window cancels it. The bridge ignores shell settings and rejects paths supplied by the page. Work files are temporary. The native command has a five-minute deadline and the app accepts at most 4 MiB of validated JSON.

To check a development binary from this directory, use generated MP4s that meet the requirements above. The test runner takes an explicit trusted binary for testing only. Ordinary builds always use the fixed Homebrew installation.

A separate Apple silicon test target built with `VMAF_DEVELOPMENT` uses a development-only app identifier and title. It requires the CLI in `Contents/Helpers/framealign` to match the digest in the signed app metadata. That helper is outside the WebKit server. This test target still needs the local FFmpeg, Python and model dependencies. The ordinary build and its `--preview` option never enable it.

```sh
scratch=$(mktemp -d) || exit 1
xcrun swiftc -target "$(uname -m)-apple-macos14.0" Sources/VMAFJob.swift tests/vmaf/main.swift -o "$scratch/test"
"$scratch/test" /path/to/framealign reference.mp4 encode.mp4
```

## Beta 8.1 · Mac build 8.1

The Mac app bundles the same player files as suite `0.2.0-beta.8.1`. The picture monitor stays in place as the chart values change. The app retains its existing bundle identifier. Finder shows `0.2.0` with build `8.1`.

Use **Report** to export a comparison you want to keep on the Mac. The app chooses a new local server port at launch. WebKit treats different ports as separate storage origins, so browser saves cannot reliably carry over between launches.

## Beta 8 · Mac build 8.0

Build 8.0 packages the shared Beta 8 player and matcher from this checkout. The bundled manifest records the suite version `0.2.0-beta.8` and hashes for the player files. Finder shows `0.2.0` with build `8.0`. The standard build keeps the existing application identity. Use `--preview` for a separate installation.

The new timing reports and output controls are available through the matching FrameAlign and FFmpeg tools. The Mac app uses the shared browser player for comparison and installed tools for encoding experiments. The separate tape archive preview, physical Spaces testing and on-device iPhone checks remain outside this release.

## Earlier preview 7.3

Choose **File → New Encoding Experiment…** to [run a local sweep](../../EXPERIMENTS.md). The experiment uses installed tools. The comparison player is bundled. Keep the app open and the Mac awake. For background comparison use the native picker on both decks.

The native picker now recognizes WebKit’s rounded file timestamps while checking the original file identity. A hidden-window test with real local files retained 32/32 pairs, then 32/32 with a different encode and the same reference. Both directions retained 240/240 on a high-rate control and 228/228 after a 12-picture cut. A physical Spaces swipe still needs a separate check. This preview includes 37 shared player assets and uses a separate app identity.

## Earlier preview 7.1

The universal local preview includes the shared Beta 7 player. The package and loopback checks verified all 36 assets, both executable architectures, byte ranges and idle timeout. This ad hoc test build has its own app identity. Physical Intel operation and public distribution are unverified. Use the native picker for local media. The [optional browser experiment](../../tests/ui/PREVIEW.md) is separate.

## Background comparison in Preview 6.6

Use **Choose file** on each deck for a local MP4 or MOV. Choose **Compare** or **Inspect** and switch apps. You can cover or minimize the window. Leave VideoBench running and the Mac awake. Return to see the report or export CSV. **Stop** ends the job and discards incomplete results. The Streams panel identifies the Mac decoder and shows the decoded picture count separately from the retained sample count.

The app uses AVFoundation on a serial queue per window. The native picker authorizes each file for that window only. The page receives small batches of RGBA previews and original presentation times. It cannot pass an arbitrary path to the decoder. The application holds a macOS activity for the job and releases it when work ends, the page navigates or the window closes. It allows normal computer sleep. The shared player still handles alignment, the memory-limited timeline overview and the CSV.

For original playback, WebKit may stop rendering muted video while covered. The transport keeps time and lines up both decks when you return. This display clock never supplies comparison times. The original audio controls still select the listening deck.

The native path handles supported single-video-track MP4 and QuickTime files up to 4K UHD pixel count. Use the file picker for background access. URL clips, unregistered drops, WebM and files that require browser decoding still need a visible window during capture. Keep the regular website tab visible for browser analysis. The preview is 8-bit RGBA. Color and HDR fidelity require separate validation. Results below concern picture identity and timing.

### Measured on Apple silicon

* In a [native test window](tests/background/) the app was inactive and hidden. Cancellation exposed no partial result. A second comparison returned all 32 expected pairs without timing errors or capture warnings. Matched playback advanced and both original decks resumed together after the window returned.
* The same hidden-window test compared late four-second excerpts of [two numbered portrait files](../../tests/ui/IPHONE.md) at 60000/1001 fps. Both orders returned 240/240, then 228/228 after a real 12-picture cut, with exact source times and offsets. These are generated controls on a Mac. Physical phone and Intel hardware checks are still open.
* The [decoder checks](tests/movie-reader/check.py) compared 1,439 and 1,499 full-file timestamps and picture numbers separately against FFprobe and the encoded markers. They also cover rotations, variable frame rate, an optional 10-bit HEVC SDR input, exact excerpt boundaries and rejection of multiple video tracks. These counts describe decoding, not whole-file pair accuracy.

### Development revisions

* **6.6** includes the [capture counts](../../tests/ui/CAPTURE.md#what-the-browser-counted) and the [resume correction](https://github.com/groovybits/videobench/commit/6e739a6a48bba6003c0092c3087aeebbf464b98b). An earlier hidden-window trial left one deck 188 ms behind after returning. The player rechecks the muted deck against the audible one for the first 600 ms. Three fresh Apple silicon launches passed hidden comparison, cancellation and resumed playback. Both orders passed the late excerpt and cut checks above. Browser fallback reports the retained sample count separately from the browser total when they differ on a full capture. Missing presentation numbers and browser drops stay visible. The Mac decoder and the suite version are unchanged.

* **6.5** uses the shared player at `bd8aefc` and the native source at `924d1c3`. This local preview keeps the coordinated suite version at Beta 6. The full Beta 7 release still requires its other checks.

* **6.3** at `fdca3e3` reproduces the 33 player files from the hosted Beta 6 layout at `04ee177`.
* **6.4** includes the shared capture changes at `fbc35ed`. The suite version remains Beta 6 until the coordinated release. The experimental MP4 reader stays in the test harness. The native window uses WebKit playback.

## Build from a checkout or source archive

Use macOS 14 or later, Apple Command Line Tools with Swift, and Python 3.9 or newer. Start at the repository root. No player downloads, website credentials or Git history are needed.

```sh
python3 desktop/macos/tests/test_assets.py
python3 desktop/macos/build.py
python3 desktop/macos/scripts/test-server.py
python3 desktop/macos/scripts/package-app.py
```

For a separate app identity that can coexist with an installed demo, run `python3 desktop/macos/build.py --preview --output-dir dist`. Package that copy with `python3 desktop/macos/scripts/package-app.py --app desktop/macos/dist/VideoBench.app`. Copy it as **VideoBench Preview.app** in your user Applications folder.

Find the app and the locally signed ZIP in `desktop/macos/build/`. Open the app there for a manual smoke test. Nothing is installed automatically. For a single architecture, pass `--arch arm64` or `--arch x86_64` to the build. For a separate output use `--output-dir dist`, then pass `--app desktop/macos/dist/VideoBench.app` to the two scripts. The default build verifies both architecture slices. Execution tests apply only to the host architecture.

The build produces an ad hoc signature. Use a checkout outside iCloud Drive for direct signature checks. Finder can add metadata to the outer app after signing. Packaging copies the file contents and Unix modes to a temporary directory, then verifies the strict signature and assets both there and after extracting the ZIP. Public distribution still requires release signing, notarization and platform tests.

## One player

Make changes under `lab/` and run the normal [browser checks](../../tests/ui/). Rebuild the app after each change. The build uses the same file list and matcher checks as [tools/verify.py](../../tools/verify.py), including WebAssembly, notices and corresponding source. Keep generated bundles and copied player resources out of Git.

`Contents/Resources/release-manifest.json` records the suite version, matcher and content hashes. Its revision identifies the exact player files even between suite tags. The asset manifest is reproducible from those files. Compiler and signing output may vary by toolchain. To catch stale resources without rebuilding, run

```sh
python3 desktop/macos/scripts/stage-assets.py --check desktop/macos/build/VideoBench.app/Contents/Resources
```

The shell serves only bundled assets on a random loopback port with a per-launch path. It never maps selected clips to HTTP paths. The server test runs without opening a window. It checks access rules, ranges, timeouts and the contents of every asset.

## Playback and exports

Run the built-in demo, try both file pickers, switch sound from A to B, scrub, open Tools, save a CSV, then cancel a second save and close the window. For a full-length test using two **different encodes of the same zero-based sequence**, export the pairs report and compare it with both decoded timelines using FFprobe.

```sh
python3 desktop/macos/tests/check-export.py pairs.csv reference.mp4 encode.mp4 --require-clean
```

Without `--require-clean` the check reports clip-wide warnings separately from timestamp coverage. A warning repeated in every row describes one clip. The check cannot establish pixel identity. Use the [capture tests](../../tests/ui/) for picture controls. Original playback and fallback capture use WebKit. To test native analysis from the checkout on a logged-in Mac, use the following commands with FFmpeg, FFprobe and Node installed.

```sh
python3 desktop/macos/tests/movie-reader/check.py
python3 desktop/macos/tests/background/run.py --phone
```

For an automated smoke test, install Playwright with WebKit, Node 20 or newer, FFmpeg and FFprobe. Run the following after the server check.

```sh
node desktop/macos/tests/player.cjs
```

The headless browser opens the actual bundled server, checks the 23-pair demo, then compares two generated four-second clips and downloads a report. Pass two same-clock MP4s to repeat with other controls. Add `--require-clean` to fail on a capture warning. Native window controls, open panels and save dialogs still need a manual test.
