# VideoBench Desktop for macOS

This development build wraps the [shared VideoBench player](../../lab/videobench/) in a Swift AppKit window. It uses system WebKit with native file selection and report saving. Local media stays on the Mac. Loading remote media or opening an external link uses the network.

### Development revisions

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

Without `--require-clean` the check reports clip-wide warnings separately from timestamp coverage. A warning repeated in every row describes one clip. The check cannot establish pixel identity. Use the [capture tests](../../tests/ui/) for picture controls. This development shell inherits WebKit codec support and capture limits.

For an automated smoke test, install Playwright with WebKit, Node 20 or newer, FFmpeg and FFprobe. Run the following after the server check.

```sh
node desktop/macos/tests/player.cjs
```

The headless browser opens the actual bundled server, checks the 23-pair demo, then compares two generated four-second clips and downloads a report. Pass two same-clock MP4s to repeat with other controls. Add `--require-clean` to fail on a capture warning. Native window controls, open panels and save dialogs still need a manual test.
