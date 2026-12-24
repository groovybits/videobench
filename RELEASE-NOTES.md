# GroovyVideoBench · Beta 15

Capture a short section of a feed, check its arrival timing and reopen the recording to see what reached the decoder.

* [Run the player container](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/HOME.md#capture-a-feed) or use [File → Live Input on Mac](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/desktop/macos/README.md#monitor-a-live-transport-stream). UDP, multicast and RTP show quarter-second timing windows. The same image includes an offline viewer and a loopback test.
* [Record an HLS media playlist, interleaved RTSP transport stream or unencrypted SRT caller session](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/tools/live-sample/README.md). These clients report delivery, timeouts and retries. They cannot measure original network packet spacing. Use trusted sources. Mac includes the SRT library and requires local Python and FFprobe for these clients.
* [Rehearse a handoff](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/README.md#rehearse-a-handoff). Compare recordings in **A/V sync** and check a possible delay after confirming both use the same time origin. Switching affects the local preview only.
* [Archive and restore in TapeDeck](https://github.com/groovybits/hls-video-gallery/blob/suite-v0.2.0-beta.15/tools/tape-archive/STORAGE.md). Run MinIO locally on demand with Compose or choose your own S3 endpoint. Files stay local unless you explicitly select external storage. Restore verifies each member before opening the tape.

Generated loopback recordings preserved all 161 SRT packets on both Mac and Linux ARM64. The recorded handoff test measured a nine-frame delay at 24 fps as 375 ms. A skipped RTP sequence number and a TS continuity error are separate measurements.

The [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/suite.json) pairs GroovyVideoBench with TapeDeck 1.6.0, FrameAlign 0.3.0-beta.10 and FFmpeg PHAlign 0.2.0-beta.10. The matching engine is unchanged. The browser analyzes recordings. VMAF remains offline. The release ZIP contains source.

[Changes](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.15/CHANGELOG.md) · [Previous suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.14)
