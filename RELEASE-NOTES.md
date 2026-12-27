# Ensomnia Labs Perception Studio 1.5.0

VideoBench 1.5.0 · Reliability and on-device reports

**Web player, source and Linux container.** In **LLM AI 🧠**, select a supported local writer to see **Auto-summary** beside the model controls. Browser models and local Ollama still start with summaries off. Open **Report → Results at a glance** to inspect measurements even if the writer is unavailable or you stop it.

**Next Apple build.** The source includes automatic summaries for file reports in the next native apps. When Apple Intelligence is ready and selected, it will summarize the measurements on the device. Switch **Auto-summary** off in **Report** or **LLM AI** for the session. Automatic requests omit your draft question and media. Live inputs and paired services require manual requests.

**Apple availability.** The new native build is not distributed yet. Internal TestFlight remains at **1.4.0 (56)** for iPhone, iPad and Mac Catalyst, with summaries off until you choose **Report → Enable auto-summary**. The direct Mac download remains **1.1.0 (27.0)**.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.5.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.5.0/VideoBench-1.5.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.5.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.5.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.5.0`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.5.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. Previous versions include [1.4.4 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.4), [1.4.3 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.3), [1.4.2 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.2) or [1.4.1 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.4.1).
