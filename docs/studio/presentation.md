# Perceptual Studio presentation

> **Archive · Suite 0.7** · For Perception Studio 1.0, start with the [operator guide](manual.md), [current installation steps](../../INSTALL.md) or [release roadmap](../../ROADMAP.md).

## Perceptual Studio

Light, sound, context



[Source](https://ensomnia.net/lab/)

## VideoBench brings two recordings together

Load the master in A and an encode in B. Drag the wipe to see where the copy loses detail.

Choose which deck to hear. Check the sound and packet timing around the same picture.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/README.md)

## FrameAlign finds the same picture after a gap

On the quick test reel, pair 10 appears at 1.250 seconds in A and 1.125 seconds in B. The copy skipped a sample.

FrameAlign matches pictures by content. VideoBench leaves the gap visible and gives it no score.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/matcher/README.md)

## A quality score needs a frame count

For completed recordings, check how many pairs contributed to VMAF. Inspect the worst pair and the surrounding pictures.

The browser and native tools can choose different pairs. Compare their frame lists before judging the scores.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/NATIVE-VMAF.md)

## TapeDeck keeps the experiment reproducible

In 0.7.0, save the master and both encodes with their recipes. Reopen the same picture and compare the ratings with the measurements.

A recovery test starts with an empty library. Check the media identity and restore outlet decisions separately.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/tools/QUEUE-TAPE.md)

## 0.8.0 plans camera capture and delivery checks

The plan lets a creator record a phone camera or screen on either deck and test a local copy.

For a station, the test follows one program through broadcast and adaptive streaming. Audio and captions should stay in time when the viewer changes quality.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ENCODER-PLAN.md)

## 0.9.0 puts the schedule to a private test

In the proposed rehearsal, a station airs a show while an online restriction requires a substitute for one segment.

The operator checks that broadcast continues, the stream shows the slate and both recordings agree with the event log.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/ROADMAP.md)

## What will it take to reach 1.0.0?

A new user must finish an export and reopen the work unaided. An operator must recover a failed destination while the other keeps running.

The lab will document load, drift, service loss and recovery time. Unexplained losses keep the release open.

[Source](https://github.com/groovybits/videobench/blob/suite-v0.7.0/RELEASE.md)
