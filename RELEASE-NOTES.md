# Ensomnia Labs Perception Studio 1.8.19

VideoBench 1.8.19 · One Play key and a simpler tape picker

- The deck menu shows the filename as soon as you open a clip. Choose **Keep** in the menu to add that file to the working tape. Opening a single file leaves your collection alone.
- Choose **ENC** on A or B. Both start with B as the destination. Check the destination before replacing a clip. Supported files start analysis automatically unless you switch it off.
- Press Play to resume the current view at the paused or scrubbed position. Select **A/B** for a split view or **Δ×8** for differences. The speed menu sits beside Play. The far-right eject symbol clears both decks.
- The two speaker keys start muted. Tap one to listen, tap the other to switch, or tap the active one to mute. To listen to both on a shared timeline, enable **Settings → Advanced playback → Allow both speakers**.
- The player reports a pause immediately and shows **Use device volume** when the browser overrides its volume setting.

Short supported encodes can load directly into B. **Full file** still saves a separate file and leaves both decks in place. Automatic handoff of full files to B is [planned](ROADMAP.md#next--encoding-on-this-device).

The full-file option needs the separate writer, local browser storage and compatible H.264 support. The standard source server and container omit the writer by default. If a browser reports an unsupported picture range, keep the original and try Chrome. The shorter **Encode MPEG-TS → B** route has separate limits.

**Apple availability.** Invited testers have 1.8.16 (64) on iPhone, iPad and Mac Catalyst. The public Mac disk image remains 1.1.0. Both use earlier controls. The updated controls require a newer app build.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.19.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.19/VideoBench-1.8.19.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.19/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.19/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.19`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.19/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.18 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.18) remains available for rollback.
