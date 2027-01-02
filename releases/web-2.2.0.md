# VideoBench Web 2.2.0 · Portable Tape Sets

[GitHub release](https://github.com/groovybits/videobench/releases/tag/web-v2.2.0) · [Release history](https://ensomnia.net/lab/releases/)

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Gallery player](https://ensomnia.net/hls-video-gallery/bench.html) · [Release guide](https://ensomnia.net/lab/releases/#web-220) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

**Web build `2.2.0+ddae0d79`** lets you reopen a comparison in another browser. The recipe contains the setup and file fingerprints. The recordings stay with you. This release updates the web player and its gallery copy. Mac installers and TestFlight have separate versions.

### Reopen a comparison

1. Compare two local clips, save the comparison in **TapeDeck** and choose **Save recipe**.
2. Bring the JSON and the original recordings to the other browser. Include both B takes if you saved two.
3. In **TapeDeck → Open a recipe**, select the JSON and all the originals together, in any order. Check the chosen take, then run a fresh comparison.

### Changes since Web 2.1.0

- **Portable Tape Sets.** The player checks file sizes and SHA-256 fingerprints before relinking. Renaming a file is fine. A missing or changed original needs to be reselected. Recipe files support recordings up to 256 MiB each.
- **Restore and compare.** Recall deck starts, analysis range, picture fit, selected B take and supported encode settings. Switching B takes recalls each take’s start and AAC choice. Measure each take separately. Earlier results stay distinct from fresh readings.
- **Transport streams.** Supported recipes keep program, video PID and separate listening and encoding audio choices. The player checks the selected tracks against the recording. It distinguishes packet offsets in the original multiplex from offsets in a playback copy.
- **Picture navigation.** Selecting an unpaired graph sample can move to the corresponding deck without treating it as a match. A cue can point to a picture when its presentation timestamp matches exactly.
- **Answers and device checks.** Transport questions use measured continuity errors and transport error flags. These counts alone cannot establish network packet loss. Device checks keep the selected answer engine visible.
- **Recording display.** Camera and screen recording show elapsed time and bytes. Where the browser reports them, the player also shows preview frames displayed and dropped. A preview drop alone does not prove a gap in the saved file.

### Preview features and limits

- **Packet jumps.** After comparing an eligible H.264 MPEG-TS encode on B, select its video PID under **MPEG-TS → PIDs** and tap the packet share graph. A verified map takes you to the nearest matched picture. Imported streams have a [separate preview](https://ensomnia.net/lab/videobench/preview-23.html).
- **Review during capture.** The [separate recording preview](https://ensomnia.net/lab/videobench/preview-24.html) lets you review the beginning of a browser-stored MP4 while capture continues. Arbitrary rewind remains in development.

The two player pages and their versioned assets were checked against the published build. These checks cover web delivery. Platform-specific playback and device capabilities still vary.

[Tagged source](https://github.com/groovybits/videobench/tree/web-v2.2.0) · [Build commit](https://github.com/groovybits/videobench/commit/ddae0d7916e1fe81c4c1425947c663a097fa1734) · [Web codec source](https://ensomnia.net/lab/videobench/codec-source-ddae0d79.zip) · [Notices](https://ensomnia.net/lab/videobench/NOTICES-ddae0d79.txt)
