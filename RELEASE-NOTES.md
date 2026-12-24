# Ensomnia Labs Perception Studio 0.6.0

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Installation](https://github.com/groovybits/videobench/blob/suite-v0.6.0/INSTALL.md) · [Changes](https://github.com/groovybits/videobench/blob/suite-v0.6.0/CHANGELOG.md#videobench-060)

Compare local recordings, inspect transport streams and save measurements with an encode. Compatible H.264 program exports can keep AAC. An interrupted SRT recording and a retry stay separate. TapeDeck checks each part of the original before uploading it again.

FrameAlign and FFmpeg PHAlign 0.6.0 add independent picture checks above changing graphics. For matching standalone settings, select `framealign=cli_defaults=1` and prepare both paths with the same limited-range 8-bit pictures. Different 10-bit conversions can change which pictures match. Browser comparisons use thumbnails. A gap in a preview alone cannot establish a lost frame.

**Field checks.** Before packaging, 10 of 12 workflows passed. Dialogue coverage was unverified. The SRT restart check requires the candidate image from the registry. See [field results](https://ensomnia.net/lab/roadmap/#field-tests) and the [roadmap to 1.0.0](https://ensomnia.net/lab/roadmap/#road-to-1-0).

Use the source ZIP and Compose configuration for a matching installation. Build the Mac app from the same source. See the [four component pins](https://github.com/groovybits/videobench/blob/suite-v0.6.0/suite.json).
