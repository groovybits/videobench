# Ensomnia Labs Perception Studio 0.8.0

[Open VideoBench](https://ensomnia.net/lab/videobench/) or [install the suite](https://ensomnia.net/lab/#downloads). Load a recording on A, choose **Record → Balanced** and compare the result on B. Use **Test Signals** to try a frame-rate change, freeze, channel swap or change in shadow detail.

- **Recording.** Quick MP4 and Advanced MOV keep compatible mono or stereo AAC-LC from supported browser camera takes. If sound starts before the picture, the copy keeps that timing. Unsupported audio needs a different input or an explicit silent copy.
- **TapeDeck.** Save two encodes together, reopen the experiment and switch B. Each copy keeps its own available VMAF scores, graph position and personal ratings. Review a missing score by running the analysis on that copy.
- **Picture and sound.** Inspect captions and teletext on both decks. Follow an unpaired picture in the report and check the sound around the edit. Review a frame-rate change separately from quality scoring.
- **FrameAlign and FFmpeg.** File recovery checks motion at two scales beside established matches. Unresolved pictures remain visible and unscored. Different matching settings can give different coverage.

The source ZIP, version manifest, checksums and Compose file are attached. The Linux container supports AMD64 and ARM64. The Mac app uses a locally signed build from source. The iOS target remains a development project.

[Installation](https://github.com/groovybits/videobench/blob/suite-v0.8.0/INSTALL.md) · [Changes](https://github.com/groovybits/videobench/blob/suite-v0.8.0/CHANGELOG.md#perception-studio-080) · [Manuals](https://ensomnia.net/lab/manuals/) · [Roadmap](https://ensomnia.net/lab/roadmap/)
