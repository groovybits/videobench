# Ensomnia Labs Perception Studio 1.0.0

[Open VideoBench](https://ensomnia.net/lab/videobench/) and choose **Test Signals → Quick test card → Run reel**. Turn on **Show gaps** and step back from the first pair where the clocks disagree. The picture on A has no partner on B. **Report → Save CSV** exports the matched pairs.

## What changed since 0.9.0

- **0.9.1 · Keyboard controls.** Move between signals with the arrow keys. Press Enter to select one and Enter again to run it.
- **0.9.2 · Shared comparisons.** Check both original files when reopening a review. Give each replacement its own storage path. A signed link can still open another file at the old path until the link expires.
- **0.9.3 · TapeDeck recovery.** Keep a backup of each revision you need. After an upgrade or rollback, switch between B1 and B2 and check the media, recipe, ratings and report for each copy.
- **0.9.4 · Mac and mobile.** Build the Mac app locally from source. The iPhone and iPad simulator pilot keeps the same local address across launches and opens the share sheet for CSV exports.
- **0.9.5 · Recording and previews.** Check whether the selected settings can record directly to B. If a preview is incomplete, check the original before reporting a missing picture. Open **Models** to find an available writer.
- **0.9.6 · FrameAlign.** For completed recordings, the FrameAlign command line and FFmpeg’s `framealign` filter use the same core. It checks nearby motion in both directions and uses timing to keep quiet pictures in order near a confirmed match. Uncertain pictures stay unpaired and unscored.
- **0.9.7 · Release files.** The release workflow checks the source ZIP, suite manifest, Compose file and checksums against the chosen commit before promoting the container image.

## Install or upgrade

Find the matching versions of VideoBench, TapeDeck, FrameAlign and FFmpeg PHAlign under [Downloads](https://ensomnia.net/lab/#downloads). The Mac app is a local source build (26.0). The iPhone and iPad pilot is limited to simulators. On a phone or tablet, use the [browser player](https://ensomnia.net/lab/videobench/).

Before upgrading, keep your original clips and exported reports outside the browser. Reopen the same address in the same browser profile to find your tapes. Follow the [recovery guide](https://github.com/groovybits/videobench/blob/suite-v1.0.0/INSTALL.md#upgrade-the-player-and-reopen-an-experiment) to switch versions.

[Installation](https://github.com/groovybits/videobench/blob/suite-v1.0.0/INSTALL.md) · [Check the downloads](https://github.com/groovybits/videobench/blob/suite-v1.0.0/tools/RELEASE-SYNC.md#check-the-source-downloads) · [Manuals](https://ensomnia.net/lab/manuals/) · [Roadmap](https://ensomnia.net/lab/roadmap/)
