# Ensomnia Labs Perception Studio 1.1.0

[Open VideoBench](https://ensomnia.net/lab/videobench/) and choose **Test Signals → Quick test card → Run reel**. Open **Report → What changed?** to inspect the missing picture. In **Graphs**, set a limit and select an event to see where it begins. **Plots only** expands the traces and **Save range CSV** keeps the selected readings.

## Highlights

- **1.0.12 · Camera and local tapes.** The Mac source build preserves variable frame timing, offers a verified copy for a specific camera color conflict and separates AV1 originals from playback copies. Find a recent save under **File → Recent Local Tapes**.
- **1.0.13 · Frame matching.** Replay screening checks distant partial repeats. The [generated tests](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v1.1.0/upstream/optional/ACCURACY.md) distinguish missed, incorrect and ambiguous pairs. Very short replays can still be ambiguous.
- **1.0.14 · AI explanations.** Enable **Auto-summary** with a supported local writer. Open the breakdown for topic notes linked to the underlying readings. Close it to pause. The notes never change the scores.
- **1.0.15 · Graphs.** Inspect the longest threshold crossings first. Disconnected samples and gaps add no duration.
- **1.0.16 · Encoding.** Set transport and network identifiers, PMT PID, table version and repetition intervals. Check worker HEVC Main 10 support independently from 8-bit HEVC. TapeDeck preserves validated AV1 and hardware recipes.
- **1.0.17 · Release checks.** Test long-running player cleanup, private sharing, local worker cancellation, saved measurement integrity and restoring reviews across versions.

## Install and upgrade

Use the [installation guide](https://github.com/groovybits/videobench/blob/suite-v1.1.0/INSTALL.md) for the source archive and Linux container. Keep an independent backup before upgrading. Older TapeDeck releases cannot read the new AV1 and hardware recipes. Keep a 1.1.0 reader to reopen those archives.

The source release includes Mac and iOS projects. Check the [download page](https://ensomnia.net/lab/#downloads) for the exact available installer. App Store distribution follows its own review process.

The optional FFmpeg integration prototype still needs both inputs in memory. It is separate from the production filter build. Intel QSV and NVIDIA hardware need verification on equipped machines.
