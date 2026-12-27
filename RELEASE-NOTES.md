# Ensomnia Labs Perception Studio 1.8.12

VideoBench 1.8.12 · Encode to MPEG-TS on B and save an HLS playlist

- Load a short SDR MP4 on A. Open **ENC → Advanced settings → Delivery preset** and choose **MPEG-TS · H.264 · 1080p · AAC**. Check the audio and omissions before you replace B.
- **Encode MPEG-TS → B** creates new H.264 pictures locally. The writer packages them with one compatible AAC track or with no audio. After the picture and packet checks, use **Save TS** or open the MPEG-TS analyzer on B.
- **Save HLS ZIP** splits that recording at keyframes. Unzip it and keep the playlist and parts together. This gives you one on-demand rendition. If the last audio packet ends too early for a safe split, you can still save the TS.
- Use a build with the transport writer and a compatible browser encoder. Preserve the original for exact audio trims, separate captions and metadata. Existing MP4 options remain available.

**Apple availability.** Look for build 63 in TestFlight after processing. Build 62 and the direct Mac download 1.1.0 do not contain these new controls.

[Open the web player](https://ensomnia.net/lab/videobench/) · [Downloads by platform](https://ensomnia.net/lab/downloads/)

## Install or upgrade

Download [VideoBench-1.8.12.zip](https://github.com/groovybits/videobench/releases/download/suite-v1.8.12/VideoBench-1.8.12.zip), `suite.json`, `compose.registry.yaml` and `SHA256SUMS` from this release. Keep the four files together and verify the three downloads with `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` before unpacking.

[Run from source](https://github.com/groovybits/videobench/blob/suite-v1.8.12/INSTALL.md#run-from-source) or use the [Linux container](https://github.com/groovybits/videobench/blob/suite-v1.8.12/HOME.md) on AMD64 or ARM64. The Compose file selects `ghcr.io/groovybits/videobench:1.8.12`. The three companion projects keep their 1.1.0 versions and source revisions. See the [suite manifest](https://github.com/groovybits/videobench/blob/suite-v1.8.12/suite.json) for the exact pins.

Back up your tapes before upgrading. Keep the last working download until you can reopen your saved work. The previous [1.8.11 release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.11) remains available for rollback.
