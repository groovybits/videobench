# Ensomnia Labs Perception Studio 0.5.0

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install or upgrade](https://github.com/groovybits/videobench/blob/suite-v0.5.0/INSTALL.md) · [Release changes](https://github.com/groovybits/videobench/blob/suite-v0.5.0/CHANGELOG.md#videobench-050)

### What changed

* Follow each explanation back to its measurements. Edit a task prompt, tune local Ollama inference and test a model on sample data. Optional external review lets you inspect the evidence and select individual pictures before sharing.
* Switch between encodes without losing your position in a gap. A repeated display of the same VMAF result keeps the conversation intact.
* On Mac, copying a selected transport program now checks the space needed for a quick encode separately from a batch job.
* TapeDeck adds storage setup, connection checks and verified backup with an independent restore path.

[Model settings and privacy](https://github.com/groovybits/videobench/blob/suite-v0.5.0/ANALYZERS.md#prompt-and-model-settings)

### Packages

* VideoBench 0.5.0 is available as a [container](https://github.com/groovybits/videobench/blob/suite-v0.5.0/HOME.md) and a source ZIP. The [Mac build instructions](https://github.com/groovybits/videobench/blob/suite-v0.5.0/desktop/macos/README.md) produce build 21.0.
* [TapeDeck 0.5.0](https://github.com/groovybits/tapedeck/tree/fe0c3a5c20691e0135d8266bdd85ff75ce0dc030) keeps a master and its encodes together. [Reopen a saved experiment](https://github.com/groovybits/videobench/blob/suite-v0.5.0/tools/QUEUE-TAPE.md) or [back up a revision](https://github.com/groovybits/tapedeck/blob/fe0c3a5c20691e0135d8266bdd85ff75ce0dc030/docs/native-storage.md).
* The [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.5.0/suite.json) retains FrameAlign and FFmpeg PHAlign 0.4.0. [Run the native comparison](https://github.com/groovybits/videobench/blob/suite-v0.5.0/RELEASE.md#recover-pairs-in-completed-files) or [review the measurement limits](https://github.com/groovybits/videobench/blob/suite-v0.5.0/RELEASE.md#verification-scope).

Keep your recordings and a verified backup before upgrading. The [previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.4.0) remains available for rollback.
