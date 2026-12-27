# Ensomnia Labs Perception Studio 1.6.0

VideoBench 1.6.0 · Read the measurements and try a change

- **Check the sound.** Under **Report → What changed?**, open the sample peak for A or B. The reading includes dBFS and the measured interval when available. A/V sync estimates show the change in milliseconds, the time on A and the number of usable windows. They cannot establish absolute lip sync.
- **Try two bitrates.** Under **Inspect picture difference**, change the lower or higher video target. The prediction updates before you choose **Review in Record**. Compare the finished files to check the result. Whole-file bitrates also include audio and packaging.
- **Choose a writer.** The **LLM AI → Model** menu explains where your question goes. Select **Measurements** to read the report without an AI writer.
- **Clear a picture preview.** Choose **Cancel review** or close the sharing drawer before sending. This removes the selected stills and approval while keeping your edited text. A request already sent cannot be recalled.

**Next Apple build.** The source includes automatic summaries for file reports in the next native apps. When Apple Intelligence is ready and selected, it will summarize the measurements on the device. Switch **Auto-summary** off in **Report** or **LLM AI** for the session. Automatic requests omit your draft question and media. Live inputs and paired services require manual requests.

**Apple availability.** The new native build is not distributed yet. Internal TestFlight remains at **1.4.0 (56)** for iPhone, iPad and Mac Catalyst, with summaries off until you choose **Report → Enable auto-summary**. The direct Mac download remains **1.1.0 (27.0)**.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.6.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.6.0/VideoBench-1.6.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.6.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.6.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.6.0`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.6.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.5.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.5.0) remains available for rollback.
