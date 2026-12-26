# Ensomnia Labs Perception Studio 1.4.0

VideoBench 1.4.0 combines the recording, reporting and encoding updates in one source release. [Open the player](https://ensomnia.net/lab/videobench/) or check [Downloads](https://ensomnia.net/lab/downloads/) for the versions available on each platform. The hosted player, direct Mac installer and Apple apps have separate release schedules.

## Highlights

- **Recording.** Choose the source and destination decks for a single H.264 copy. Follow progress with a screen reader and inspect the stream details below a tape, including sample rates for more QuickTime audio tracks.
- **Reports and graphs.** Follow a peak to its audio waveform or a transport warning to the affected interval. Switch graphs without losing your place. Zoom in to see how many readings the selected interval contains.
- **Analysis.** Keep measurements visible while switching writers. On supported Apple devices, return from Settings to refresh Apple Intelligence availability.
- **Encoding.** Review the output settings before exporting an FFmpeg command. Check the size and duration limits for HLS previews in Advanced settings.

## Install or upgrade

Download [VideoBench-1.4.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.4.0/VideoBench-1.4.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.4.0/INSTALL.md#run-the-140-source-release) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.4.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.4.0`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.4.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the [1.1.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.1.0) until you can reopen saved work.

## Known issue

If automatic scoring stays idle after replacing the encode on deck B, open **Analysis → VMAF** and start a new run for the current decks.
