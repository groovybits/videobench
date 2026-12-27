# Ensomnia Labs Perception Studio 1.8.0

VideoBench 1.8.0 · Reuse delivery settings

- **Save an encoding preset.** Open **Record → Advanced settings → My presets** in the web player. Give a setup a name. Load it for a different clip and check the values before you start. A preset stores settings only and never starts a job.
- **Keep control of the next encode.** If you edit a field or switch to a quick profile while a preset loads, the newer choice wins. You can keep up to 32 presets in the same browser profile on this site.
- **Check services before export.** The delivery panel and HLS packager explain what goes into the output. The packager includes video and optional AAC audio. Check embedded captions separately. Separate subtitles, teletext and SCTE-35 cues are outside the package.

**Next Apple build.** The source includes automatic summaries for file reports in the next native apps. When Apple Intelligence is ready and selected, it will summarize the measurements on the device. Switch **Auto-summary** off in **Report** or **LLM AI** for the session. Automatic requests omit your draft question and media. Live inputs and paired services require manual requests.

**Apple availability.** The new native build is not distributed yet. Internal TestFlight remains at **1.4.0 (56)** for iPhone, iPad and Mac Catalyst, with summaries off until you choose **Report → Enable auto-summary**. The direct Mac download remains **1.1.0 (27.0)**.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.0/VideoBench-1.8.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.0`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.7.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.7.0) remains available for rollback.
