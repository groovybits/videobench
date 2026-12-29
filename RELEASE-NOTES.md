# Ensomnia Labs Perception Studio 1.8.20

VideoBench 1.8.20 · H.264 controls on either deck

- In the browser, choose **ENC** on either tape. **Advanced settings** opens automatically. Both keys target B initially. Check **From** and **To** before starting. Confirm before replacing the source on the same deck.
- Set **Output fps** to **Source** or choose 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps. H.264 conversion drops or repeats pictures while keeping the clip duration. Check the result in **Output details**.
- Adjust frame size, target bitrate, profile and keyframe interval. Choose whether to copy compatible AAC audio. Unavailable combinations are dimmed. On A → B, **External FFmpeg** provides separate commands for other settings.
- **Stats** moves beside **Settings** on the picture. The controls stand out on Light Silver and the translucent deck labels cover less of the picture.

Short supported encodes can load directly into B. **Full file** still saves a separate file and leaves both decks in place. Automatic handoff of full files to B is [planned](ROADMAP.md#next--encoding-on-this-device).

The full-file option needs the separate writer, local browser storage and compatible H.264 support. The standard source server and container omit the writer by default. If a browser reports an unsupported picture range, keep the original and try Chrome. The shorter **Encode MPEG-TS → B** route has separate limits.

**Apple availability.** Internal TestFlight is at 1.8.19 (65) for iPhone, iPad and Mac Catalyst. The signed and notarized standalone Mac 1.8.19 (34.0) installer is in stability testing. The public Mac disk image remains 1.1.0. The browser controls described above require a newer player than those Apple builds include.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.20.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.20/VideoBench-1.8.20.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.20/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.20/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.20`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.20/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.19 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.19) remains available for rollback.
