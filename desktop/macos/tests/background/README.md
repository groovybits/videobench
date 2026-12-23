# macOS background comparison check

The test supplies generated disk files through the WebKit file-input callback in place of the system dialog. It checks hidden completion, cancellation, CSV, resumed clocks and a second B using cached A. Hiding a window does not reproduce every macOS Spaces transition. Also verify a physical swipe during comparison with **Choose file** on each deck.

Build VideoBench from this checkout, then run the following from the repository root in a logged-in macOS desktop session with FFmpeg and FFprobe on PATH.

```sh
python3 desktop/macos/tests/background/run.py
```

Pass `--runs 3` to exercise three independent launches with the same build. The first failure stops the check. Pass `--app PATH` for a different build from the same checkout. The runner verifies the bundled player against the current source, compiles a temporary copy of the Swift app with a test launch routine, and uses a separate bundle identifier. Its window appears briefly and orders itself out during processing. It never drives the installed app.

The test loads two generated 32-picture MP4 encodes, supplying the same files to the native registration function and WebKit file inputs. It checks that the window becomes hidden during an active job, cancels that job from the hidden page, and verifies that the app releases the activity without showing partial results. It then repeats the comparison without cancelling. The page must finish and produce its actual pairs CSV while the window remains hidden. The runner does not poll WebKit while hidden. FFprobe checks the two timelines independently. Any lost pair, changed timestamp, capture warning, partial pass, seek-based preview or identical-file shortcut fails the test.

The test also starts matched playback while hidden. It then covers the window during original playback, checks the transport has advanced, uncovers it and verifies both media clocks agree with the resumed position.

Use `--phone` to generate the numbered 59.94 fps controls. Both input orders run in an inactive, fully hidden Mac window. The CSV must give the exact late four-second source map before and after a twelve-picture deletion. The test rejects changed distances on reversal, capture warnings, partial results, approximate seeks and identical-file shortcuts. This does not run on a phone.

This covers native registration and comparison. The system file picker and save panels are separate manual checks.
