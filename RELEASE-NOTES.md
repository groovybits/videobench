# Ensomnia Labs Perception Studio 0.3.0

Take one recorded program through a complete encoding experiment. Compare the results, save a review and pick up where you left off.

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Try the five-second example](https://github.com/groovybits/videobench/blob/suite-v0.3.0/INSTALL.md#test-a-recorded-program-on-two-workers) · [Install or upgrade](https://github.com/groovybits/videobench/blob/suite-v0.3.0/INSTALL.md)

### From a recording to a repeatable test

1. **Follow the evidence.** Choose a service and video PID. Open a matching UDP or RTP arrival report to see when the receiver saw a flagged packet. The packet graph can follow another service while your chosen program stays on screen.
2. **Plan a check.** In **Report → GSI 🇺🇸**, choose **Explain results**. Measured findings work offline. A local model can put one first. You decide what to do with it.
3. **Run four variants.** Copy the selected video to MP4 without re-encoding. Keep the original TS and timing report. Use two local or container workers, inspect progress and resume an interrupted queue. The public player does not run a remote encoding service.
4. **Reopen the results.** In **TapeDeck**, open the verified worker export, switch encodes on B and choose **Save review**. Reopen it in the same browser profile or Mac app. Comparing again checks the timing before returning to a pair or gap. Import the export into [TapeDeck 0.3.0](https://github.com/groovybits/tapedeck/tree/suite-v0.3.0) for library storage and optional private MinIO or S3 backup.

### What we checked

* [Generated recordings](https://github.com/groovybits/videobench/blob/suite-v0.3.0/ANALYZERS.md#repeat-the-recording-checks) in Chrome and mobile WebKit kept the known gap visible, identified the affected service and linked the right receiver window. An equal-length replacement lost the timing link as expected. A canceled request and simulated model failure preserved all 24 pairs and four findings.
* [Two-worker recovery](https://github.com/groovybits/videobench/blob/suite-v0.3.0/tools/VARIANT-QUEUE.md#reproduce-a-worker-interruption) recovered four variants after one worker stopped. The saved review holds numeric measurements on this device. Keep the original files for playback.

The ZIP contains source. The Mac build is 19.0. The [suite manifest](https://github.com/groovybits/videobench/blob/suite-v0.3.0/suite.json) pins the unchanged FrameAlign and FFmpeg PHAlign packages. These workflow checks do not establish a new matching accuracy rate. VMAF is optional for completed recordings only.
