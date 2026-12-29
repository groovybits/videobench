# Ensomnia Labs Perception Studio 1.8.23

VideoBench 1.8.23 · Resume a local inspection and check an AV1 recording

- **Return to a local clip.** Switch back to the same tab. The player can continue a paused read or restart from the selected start when it couldn’t keep the reader. An explicit Stop stays stopped on return. With **Analyze on load** enabled, press **Play** to retry unfinished analysis. Pause to see the report.
- **Type seconds or a clock.** Under **Analysis length**, enter 90 for a minute and a half or fill in hours, minutes, seconds and optional frames. The field highlights an invalid entry. Choose **Full clip** to clear it.
- **Try 15 more Test Tapes.** Choose **Scenes → Hard cuts** and look in **Graphs → Range & limits → Analysis range** for cuts at 1 and 3 seconds. Compare those with a short flash or a dissolve.
- **Check an AV1 MP4.** On a compatible browser, try a short AV1 Main copy made by VideoBench on either deck. Open **VMAF → Run VMAF**. The reader checks the original picture data. Some browsers can play a file without providing the decoder access needed for measurement.

**AV1 limits.** Use upright 8-bit 4:2:0, square pixels and explicit limited-range BT.709. This browser path accepts a single visible picture per sample up to HD, 60 fps, 120 seconds and 3,600 pictures. Other encoders may package pictures differently. The standalone Mac app uses a different decoder.

**Full file limits.** The hosted writer needs local browser storage and compatible H.264 support. It keeps the original frame rate. Leave the box unchecked to download without changing either deck. Larger TS results and HLS ZIPs remain downloads. Save a copy before leaving the working tape. Standard source and container builds omit the optional writer.

**Picture coverage.** The scene strip covers the sampled preview. Quick edits can fall between samples. Use Picture → Scene cues to inspect individual cuts.

**Apple availability.** Internal TestFlight is at 1.8.19 (65) for iPhone, iPad and Mac Catalyst. The signed and notarized standalone Mac 1.8.19 (34.0) installer is in stability testing. The public Mac disk image remains 1.1.0. The browser controls described above require a newer player than those Apple builds include.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.23.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.23/VideoBench-1.8.23.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.23/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.23/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.23`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.23/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
