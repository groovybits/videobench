# VideoBench Web 2.2.1 · Reopen a program and find the picture

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Gallery player](https://ensomnia.net/hls-video-gallery/bench.html) · [Release guide](https://ensomnia.net/lab/releases/#web-221) · [Downloads](https://ensomnia.net/lab/downloads/)

**Web build `2.2.1+b0b36ad7`** updates the regular browser player and the gallery player. The signed Mac download and internal TestFlight builds remain separate.

### Changes since Web 2.2.0

- **Reopen a transport program.** In TapeDeck, open the recipe with the original recordings. VideoBench verifies the files and rebuilds the selected program from the original multiplex. A missing file or wrong selection leaves the current comparison in place so you can retry.
- **Compare the selected take.** With Analyze on load enabled, opening a queue without a review starts a fresh comparison. Saved readings remain attached to their own take. Switching between B takes restores the corresponding graphs and ratings where available.
- **Follow the evidence.** On eligible imported H.264 transport streams, use the video PID graph on either deck to find a verified picture. Rescan the program after relinking. Picture quality, cadence and audio views use the source clocks to navigate where the player has a verified link. Changing a source, cue or program can invalidate a jump. A packet number alone cannot establish a match.
- **Review the beginning during capture.** In Tuner, choose MP4 and browser storage where available. Enable review before recording. After data has been saved, choose **Review recorded start**, press Play, then **Return live**. The muted preview uses up to eight complete chunks or 8 MiB, whichever comes first. Some browsers cannot play an incomplete file. Recording can continue even when review is unavailable.

### What was checked

Generated clips in desktop Chrome and a phone-sized WebKit layout covered two B takes, original-file relinking, changed-file rejection, packet and graph navigation, and stale scores after a deck change. The quality graph and preview boundary checks ran on both page layouts. With generated MP4 video in both engines, the final recording grew beyond the reviewed portion and reopened with moving pictures.

The recording preview starts at the beginning. Seeking anywhere in a growing take and broader event coverage remain in development. These software checks do not establish hardware capture or mobile-device performance.

[GitHub release](https://github.com/groovybits/videobench/releases/tag/web-v2.2.1) · [Source](https://github.com/groovybits/videobench/tree/b0b36ad7430cb39f48aeee7c851b7427f99a9e86) · [Changes from 2.2.0](https://github.com/groovybits/videobench/compare/ddae0d7916e1fe81c4c1425947c663a097fa1734...b0b36ad7430cb39f48aeee7c851b7427f99a9e86) · [Codec source ZIP](https://ensomnia.net/lab/videobench/codec-source-b0b36ad7.zip) · [Source notices](https://ensomnia.net/lab/videobench/NOTICES-b0b36ad7.txt)
