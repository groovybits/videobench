# Measurement checks

Use the count beside a score to see what contributed. Use the expected picture identities to check the matches. **Coverage alone cannot tell you how many accepted pairs were correct.**

## Inspect an original picture

Run a local comparison on two trusted clips in a new output directory. Use the actual source range when a tag is missing. See [picture preparation](PICTURE-QUALITY.md#measure-precision-before-conversion) for the available controls.

```sh
tools/framealign-lab --compare --picture reference --out check reference.mp4 encode.mp4
```

Open **Tools → Signal analysis → Open signals.json or results.json** and choose `check/results.json` (up to 4 MiB).

* Each deck follows its **original** zero-based pictures, including unpaired material. Read the minimum and maximum codes on Y, Cb and Cr. The two counts beside each plane are individual samples outside the nominal range.
* For 10-bit sources, the percentage estimates how many samples change in an 8-bit round trip. A flat plane leaves a gap in the grid trace. Grid patterns alone cannot establish the history of an encode.
* The seam graph shows the fraction of sampled 32 × 32 luma tiles with unusually strong edges at eight-pixel intervals. Repeated natural patterns can trigger the detector. Unsampled areas remain unknown.
* The motion slider follows **matched pairs** in prepared luma. It shows both original picture numbers. A dash in a plot means the probe could not evaluate that pair. Check for timing breaks, cuts or too few moving edges. Two prepared fields may refer to one original picture.

Imports stay local. Check the source identity yourself before drawing conclusions from an imported report. Opening this report leaves the player comparison and its scores unchanged.

## What ran

These results come from generated fixtures on macOS with Node 24.24.0, Python 3.14.7, FrameAlign 1.0.0, FFmpeg and FFprobe 9.0.1 and the corresponding FrameAlign filter build. Headless Chromium exercised the playback paths. Chromium and WebKit both opened and scrubbed the new diagnostics at viewport widths from 320 to 1440 pixels. Device hardware, native iOS playback, packaged Mac builds and other operating systems still need separate checks.

**Measured** means a direct count or reading from the stated input. **Derived** means arithmetic over those readings. **Estimated** indicates a proxy or inference. A missing reading remains unknown. Unsupported checks have no result. The tolerances below belong to individual tests and confer no compliance certification.

### Picture matching

The [edit controls](tests/broadcast/mapping_reference.py) use lossless 128 × 64, 25 fps, 4:2:2 material with a 10-bit reference and an 8-bit candidate. Each picture has a deterministic pattern. The expected set contains only uniquely identifiable source pictures. A false match is an accepted link outside that set. A missed match is an expected link absent from the report. All comparisons require exact IDs.

| Control | Correct | False | Missed | A coverage | B coverage |
|---|---:|---:|---:|---:|---:|
| Unchanged order | 24 | 0 | 0 | 24/24 | 24/24 |
| Omitted A picture 7 | 23 | 0 | 0 | 23/24 | 23/23 |
| Inserted picture at B index 14 | 24 | 0 | 0 | 24/24 | 24/25 |
| Unrelated patterns | 0 | 0 | 0 | 0/24 | 0/24 |
| One picture repeated throughout B | 0 | 0 | 0 | 0/24 | 0/24 |
| Flat fields | 0 | 0 | 0 | 0/24 | 0/24 |

The last three controls have no unique expected match. Recall is undefined on those controls. Natural content can be harder to distinguish.

### Picture quality, timing and sound

| Field and path | Fixture, tolerance and observed result | Limit |
|---|---|---|
| VMAF NEG, v1 and legacy · native, measured | [All 16 metric selections](tests/quality/check.mjs) on 1080p24 limited BT.709 SDR. Dropping A index 5 produced the expected 11 pairs from A 12 and B 11. NEG 95.75, v1 98.10, legacy 96.82. Recomputed means differed from the corresponding libvmaf pooled values by less than 0.000001. | Compare the same model, working size and signal domain. NEG limits enhancement gain. Scores alone cannot establish visibility. |
| PSNR, SSIM and CAMBI · native, measured | Same run and tolerance. Y/Cb/Cr 47.38/47.57/48.19 dB, floating SSIM 0.99964 and added banding 0.044. | These tests check selection, pairing and arithmetic against the scoring library. Independent perceptual validation remains open. |
| Working size, missing color and clocks · browser and native | [Scaled 360p/180p](tests/ui/vmaf-size.cjs) rejected missing color tags before explicit BT.709 assumptions on both inputs. All 47 expected pairs then matched at 640 × 360. [Uneven timestamps](tests/ui/vmaf-clock.cjs) matched FFprobe exactly in integer microseconds, including 2 s and 3 s origins. | Score completed inputs only. An assumption cannot establish actual color metadata. No equivalence to HDR viewing was tested. |
| Range and depth · CLI measured, round trip derived | [Ramps](tests/broadcast/luma_evidence.py) reproduced every 8- and 10-bit code count. [Precision](tests/broadcast/precision_cli.py) checked all four depth orders at 420, 422 and 444. Exact cross-depth Y/Cb/Cr mean squared errors were 3.5/1/4 for the residual pattern. [Tools](tests/ui/picture-diagnostics.cjs) showed 75% of 10-bit Y samples changed. | Limited Y bounds are 16–235 and 64–940. Full range uses all codes. Browser RGB previews cannot establish original depth. |
| Blockiness and motion · CLI estimates | [Seam controls](tests/broadcast/precision_cli.py) flagged exactly 4/8, 8/8 and 8/8 tiles on the three patterned frames. [Moving edges](tests/broadcast/motion_evidence.py) found 7/7 detail-loss or trail cases and 0/7 flags on clean motion in each tested direction. | Sparse probes. A blank motion row is excluded from the denominator. |
| Cadence and sync · shared estimates | [24↔30 controls](tests/quality/cadence.mjs) counted six repeats or drops. [5 ms envelope controls](tests/quality/sync.mjs) recovered −50 and +60 ms changes exactly, with no drift reading for silence or unrelated sound. | Classification uses retained samples. A/V drift is relative to the compared material. Absolute lip sync remains unknown. |
| Sample level · shared measured. Programme level · FFmpeg | [Generated 997 Hz mono, 48 kHz](tests/quality/reference-audio.mjs) yielded −20 and −10 dBFS sample peaks and −23.010 and −13.010 dBFS RMS within 0.00001 dB of theory. The Tools loudness command returned −23 and −13 LUFS within 0.15 LU. Silence measured 100% quiet. | The player meters up to two rendered channels. Programme loudness needs the separate FFmpeg command. Silence has no finite RMS. |
| True peak · FFmpeg estimate | A quarter-rate tone offset by 45° gave −4.948 dBFS sample peak and −1.9 dBTP after interpolation, within 0.2 dB of the known waveform peak. | No true-peak inference from sample maxima. Surround weighting, gating sequences and certified meter tests remain open. |

[Netflix's model guidance](https://github.com/Netflix/vmaf/blob/master/resource/doc/models_v0.md) describes NEG for encoder comparisons. [ITU-R BS.1770-5](https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.1770-5-202311-I%21%21PDF-E.pdf) separates weighted, gated programme loudness from true-peak estimation. The audio controls exercise the actual **Tools → Loudness & true peak** recipe using generated mono PCM.

### Transport and delivery

The indicator numbers refer to [ETSI TR 101 290 V1.4.1, section 5.2](https://www.etsi.org/deliver/etsi_tr/101200_101299/101290/01.04.01_60/tr_101290v010401p.pdf). A related observation covers only the tested behavior.

| Field and path | Fixture, tolerance and observed result | Limit |
|---|---|---|
| MP4/MOV and Matroska/WebM tracks · derived | [MP4/MOV](tests/ui/track-bitrates.cjs) and [Matroska/WebM](tests/ui/matroska-rates.cjs) reproduced FFprobe payload byte counts exactly. Calculated rates agreed within 1 b/s on the tested time bases. | Container overhead contributes to the file average. A missing table or duration can leave a track unavailable. |
| Program maps, continuity 1.4, transport errors 2.1 and CRC 2.2 · measured | [Packet controls](tests/packet-meter.mjs) recovered programs 101 and 202, exercised split tables and CRC rejection, and counted one each of continuity error, duplicate, TEI, discontinuity and invalid packet on the fault sequence. | No evidence for all table repetition deadlines, all SI CRC checks or complete priority 1–3 coverage. |
| PCR spacing 2.3a, discontinuities 2.3b and PID rates · derived | Same controls gave 40, 20 and 20 ms after wrap and reset. PID 257 measured exactly 75,200 and 37,600 b/s over the two program windows. [Shared-PID tests](tests/ui/ts-bitrate.cjs) retained the original multiplex. | Encoded clock spacing alone cannot measure PCR accuracy 2.4 or socket arrival jitter. |
| Receiver intervals · imported measurements | [Receiver windows](tests/ui/arrival-report.cjs) preserved separate 200 and 125 ms peaks for identical packet bytes. Empty windows stayed blank. A different recording of the same size failed to link. | Socket receive times need an independent clock. Synthetic timestamps validate interpretation only. |
| Captions and teletext · decoded events | [608/708](tests/caption-reader.mjs) produced exactly CC1, S1 and S9 with first cue at +3000 and erase at +9000 ticks. [Teletext](tests/teletext.mjs) kept pages 888 and 889 separate through wrap and erase. | These checks use 90 kHz event times. Styling, repertoire and carriage beyond the fixtures remain unverified. |
| HLS durations and boundaries · independent fixture check | [Generated fMP4](tests/feed/reference.mjs) at 24 and 25 fps had exact 0, 2 and 4 s boundaries. Every consecutive group had zero EXTINF error. Two declarations each 25 ms too long accumulated 50 ms, exceeding one frame at either rate. | The helper audits generated fixtures. The player samples selected segments and cannot certify the whole playlist. |

The HLS controls follow [Apple's authoring specification](https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html) sections 8.1 and 8.22. Boundary requirements can vary by platform.

### Operator checks

* **Find the service.** [Boro's views](https://boro.elecard.com/docs/en/UserGuide/Introduction/views.html) organize alarms and graphs across services. In VideoBench, open the transport finding in **Report**, check the program and PID in **MPEG-TS**, then inspect a linked receiver window. The generated fault at packet 24 led to the 0.25–0.50 s window. Continuous service monitoring remains outside this file test.
* **Find the picture.** [PRISM's displays](https://www.telestream.net/video/prism-app.htm) support waveform and picture inspection with cursor tools. In VideoBench, select the measurement in **Graphs**, step to the reading and compare both picture clocks. Check **Scopes** at that position. The preview uses scaled pixels and has no calibrated line-probe result.

## Repeat the checks

Use the repository's local dependencies and [native quality setup](NATIVE-VMAF.md). Run from the checkout. The scripts generate their inputs. The optional Rust hash parity check in [inspect_video.py](tests/quality/inspect_video.py) was skipped because rustc was unavailable. Its remaining three checks passed.

```sh
python3 -IB tests/broadcast/mapping_reference.py
python3 -IB tests/broadcast/precision_cli.py
python3 -IB tests/broadcast/luma_evidence.py
python3 -IB tests/broadcast/motion_evidence.py
python3 -IB tests/quality/inspect_video.py
node tests/quality/check.mjs
node tests/quality/reference-audio.mjs
node tests/quality/cadence.mjs
node tests/quality/sync.mjs
node tests/packet-meter.mjs
node tests/transport.mjs
node tests/caption-reader.mjs
node tests/teletext.mjs
sh tests/feed/test-feed.sh
node tests/ui/picture-diagnostics.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/picture-diagnostics.cjs
node tests/ui/vmaf-clock.cjs
node tests/ui/vmaf-size.cjs
node tests/ui/arrival-report.cjs
node tests/ui/track-bitrates.cjs
node tests/ui/matroska-rates.cjs
node tests/ui/ts-bitrate.cjs
```
