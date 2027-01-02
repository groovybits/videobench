# VideoBench Web 2.3.0 · Find the picture behind a reading

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Gallery player](https://ensomnia.net/hls-video-gallery/bench.html) · [Downloads](https://ensomnia.net/lab/downloads/)

Web build 2.3.0+e4d35ddf updates the regular player and gallery. The standalone Mac download and internal TestFlight builds are unchanged.

### Changes since Web 2.2.1

- **Follow a graph to both decks.** Select a VMAF or cadence reading to see its source times and active take. With a verified preview pair, the player goes to the corresponding pictures. For an unscored position, the graph identifies nearby scored frames.
- **Reopen a saved reading.** Inspect a report even when a clip is missing. The player identifies the missing deck. It checks both original files before enabling picture navigation. Switching takes or replacing a recording retires the old links.
- **Inspect the original transport stream.** Open the transport row in Report. Eligible H.264 recordings show the program, PID, packet, byte position and picture timestamp. A nearby picture gives context for a packet fault. It does not establish the cause. A verified audio discontinuity can open the corresponding pair.
- **Check cues and captions.** Inspect SCTE-35 and AVC SEI evidence against the recording on each deck. If one recording changes, the other can still be verified. A bad cue CRC, ambiguous timing or an unpaired sample leaves the playhead in place.

### Checks and limits

Generated recordings covered a leading edit, a missing picture, two B takes, a partial score and replaced files. Desktop Chromium and WebKit exercised saved score, cue and caption navigation. A phone-width test covered the imported packet finding. These are software tests. Live network timing requires receiver measurements. Direct metadata inspection is limited to eligible recordings up to 8 MiB.

[GitHub release](https://github.com/groovybits/videobench/releases/tag/web-v2.3.0) · [Source](https://github.com/groovybits/videobench/tree/e4d35ddf07fc0a10f5f4230b1c4a6644f384621a) · [Changes from 2.2.1](https://github.com/groovybits/videobench/compare/b0b36ad7430cb39f48aeee7c851b7427f99a9e86...e4d35ddf07fc0a10f5f4230b1c4a6644f384621a) · [Codec source ZIP](https://ensomnia.net/lab/videobench/codec-source-e4d35ddf.zip) · [Source notices](https://ensomnia.net/lab/videobench/NOTICES-e4d35ddf.txt) · [Release guide](https://ensomnia.net/lab/releases/#web-230)
