## VideoBench Alpha 2

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Roadmap](https://ensomnia.net/lab/roadmap/) · [Run locally](https://github.com/groovybits/videobench/blob/suite-v0.2.0-alpha.2/HOME.md)

* Set a start time in seconds for each local file. Preview up to four seconds or 240 pictures from each point. The files stay in the browser.
* Use **Inspect separately** to play either deck, switch sound, inspect picture signals and export source times. One file works too. With no verified overlap, both previews remain available and the player withholds comparison scores.
* Use **Compare clips** for shared footage. Check the wipe and timing before interpreting a score. Inspect per-sample graphs or import the full-resolution FFmpeg reports described in the [signal guide](https://github.com/groovybits/videobench/blob/suite-v0.2.0-alpha.2/SIGNALS.md).
* Run the versioned home player on Linux ARM64 or AMD64 with Docker or Podman. The default is one analysis slot with a queue. The supplied Compose file and the setup panel support additional slots.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:0.2.0-alpha.2
```

## One release, five projects

[VideoBench](https://github.com/groovybits/videobench/tree/suite-v0.2.0-alpha.2) · [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.2.0-alpha.2) · [FFmpeg PHAlign and audio filters](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0-alpha.2) · [RogueDetect](https://github.com/groovybits/ffmpeg-roguedetect/tree/suite-v0.2.0-alpha.2) · [HLS Video Gallery](https://github.com/groovybits/hls-video-gallery/tree/suite-v0.2.0-alpha.2)

The source archive and image run the browser player. The companion projects are pinned in the attached manifest. Their package versions and matcher settings remain unchanged.

## Test coverage and limits

Generated 24 and 25 second portrait clips exercised independent playback. In a separate test with a five-second lead-in, selecting the overlapping portions recovered the known offset in the exported timestamps. The native known-edit test reproduced 119 expected pairs across 12 quality paths. These are controlled examples. See [checks and limitations](https://github.com/groovybits/videobench/blob/suite-v0.2.0-alpha.2/RELEASE.md) to reproduce them.

Browser decoding varies by device. The 10 Hz fallback samples by time and may miss frames. URL previews still start at zero. Physical iPhone validation, the combined pixel limit, and broader HDR testing remain open.
