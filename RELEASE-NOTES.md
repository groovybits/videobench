# Ensomnia Labs Perception Studio 1.7.0

VideoBench 1.7.0 · Inspect an event across decks

- **Keep your place in Graphs.** Select a time in an audio trace on A, check B and switch back. A keeps the exact reading until you choose another time or replace the source. Shorter charts now limit inherited zoom to their available samples.
- **Check caption delivery.** The service table explains which programs it compares. The command-line report lists the files and service counts it checked and identifies what remains unverified, including other renditions and player rendering.
- **Monitor arrivals in the Mac source build.** Set each UDP or RTP tuner’s peak interarrival time limit before listening. The event log shows the measured peak, one second without accepted datagrams and the return of traffic. A quiet period alone cannot identify a network fault. The current Mac download and TestFlight build predate this control.

**Next Apple build.** The source includes automatic summaries for file reports in the next native apps. When Apple Intelligence is ready and selected, it will summarize the measurements on the device. Switch **Auto-summary** off in **Report** or **LLM AI** for the session. Automatic requests omit your draft question and media. Live inputs and paired services require manual requests.

**Apple availability.** The new native build is not distributed yet. Internal TestFlight remains at **1.4.0 (56)** for iPhone, iPad and Mac Catalyst, with summaries off until you choose **Report → Enable auto-summary**. The direct Mac download remains **1.1.0 (27.0)**.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.7.0.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.7.0/VideoBench-1.7.0.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.7.0/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.7.0/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.7.0`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.7.0/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.6.0 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.6.0) remains available for rollback.
