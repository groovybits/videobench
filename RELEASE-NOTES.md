# Ensomnia Labs Perception Studio 0.9.0

[Open VideoBench](https://ensomnia.net/lab/videobench/) and choose **Test Signals → Night drive**. Select **Encode master** to record your own copy, then compare the lane markings and lights on the two decks.

- **Before recording** · Check whether the source and output work on this device. Some settings need the actual decoder or a worker to confirm support.
- **After recording** · Read the measured size, frame rate and video bitrate. Supported browser copies check AAC packets and track timing. The player distinguishes separate timed text from embedded captions it cannot verify.
- **Test Signals** · Water cut switches scenes at two seconds on both tapes. A has 120 pictures and B has 60. Night drive keeps the same timing while compressing dark, moving detail.
- **FrameAlign** · Completed-file recovery checks motion in shorter sequences near confirmed matches. Positions without adequate evidence stay out of scores.
- **Recovery** · Stop during a second copy and retry with the same settings. Reopen a saved experiment to switch between the reports, scores and ratings for each encode.

The source ZIP, version manifest, checksums and Compose file are attached. The Linux container supports AMD64 and ARM64. The Mac app uses a locally signed build from source. The iOS target remains a development project.

[Installation](https://github.com/groovybits/videobench/blob/suite-v0.9.0/INSTALL.md) · [Changes](https://github.com/groovybits/videobench/blob/suite-v0.9.0/CHANGELOG.md#perception-studio-090) · [Manuals](https://ensomnia.net/lab/manuals/) · [Roadmap](https://ensomnia.net/lab/roadmap/)
