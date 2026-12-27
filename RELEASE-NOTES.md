# Ensomnia Labs Perception Studio 1.8.5

VideoBench 1.8.5 · Captions, audio and live rates

- Select **A + B** in the caption controls to see both services on the picture. The report labels each deck separately. In **Test Signals**, try the two-program caption recording to see how a missing teletext page differs from an empty caption.
- Select a local transport program on both decks. Eligible files queue VMAF automatically. You can switch panels during processing or turn automatic scoring off. Live inputs and temporary previews stay excluded.
- **Report** lists audio track counts and formats. The AI meter shows when a model request is active.
- In the Mac tuner source and receiver CLI, inspect multiplex, packet and payload rates for a selected PID. Freezing the Mac graph keeps reception running.
- The Apple encoder source preserves supported 44.1 and 48 kHz AAC timing.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. Changes to native code require a new build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.5.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.5/VideoBench-1.8.5.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.5/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.5/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.5`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.5/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.4 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.4) remains available for rollback.
