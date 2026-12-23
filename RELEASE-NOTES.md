# GroovyVideoBench · Beta 10

[Run a local encoding experiment](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/EXPERIMENTS.md) on a Mac or from the command line. Use a master or a selected interval. Keep up to six variants per source, then repeat in a fresh folder. The shared player reviews the encodes. The public website keeps local files on the device and does not run an encoding service.

* Choose H.264 or HEVC, 8 or 10 bits, 4:2:0, 4:2:2 or 4:4:4 with a compatible FFmpeg installation.
* Set CRF or a target bitrate, speed preset, GOP and B-frame limits. Choose dimensions, frame rate and optional AAC independently.
* Read measured output values, timestamps, frame maps, unpaired pictures and warnings in local reports. Compare signal changes only on identical frame pairs and clocks.
* Try the [12-format generated example](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/tests/quality/encoder_formats.py). It checks encoding and timing. Coverage alone cannot establish accuracy.

The matcher and native VMAF input limits are unchanged. Experiments require local tooling. Browser codec support varies. Keep earlier runs and the original master.

[Suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.10/suite.json) · [Previous release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.9)
