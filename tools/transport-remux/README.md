# Local MP4 to MPEG-TS prototype

This source experiment copies compressed packets into a single variable-rate MPEG-TS service. It has no player integration or distribution target.

## Memory interface

Include `remux.h` and call `vb_mp4_to_ts(mp4, length, ts, capacity, &written)`. Supply distinct, caller-owned input, output and byte-count storage. The call is synchronous. On success it returns zero and writes exactly `written` valid bytes. Negative FFmpeg errors leave the length at zero and clear bytes already emitted. On `AVERROR(ENOSPC)` retry from the beginning with a larger destination.

The input is a complete, indexed MP4 up to 256 MiB with an initial `ftyp` and an ISO, mp41, mp42 or avc1 brand. Supply one avc1 H.264 track and optionally one mp4a AAC track. The output capacity limit is 512 MiB. Custom AVIO reads, seeks and writes within the supplied buffers. Nested input opens are denied. The library invokes no filesystem, process or network API. FFmpeg may allocate additional memory internally and emit diagnostics. Treat this as a prototype for trusted local files.

## Output and limits

- Service 101 uses the name VideoBench and provider Perception Studio. PMT PID 4096 describes video and PCR on PID 256 and optional audio on PID 257.
- FFmpeg handles AVC Annex B and AAC ADTS framing. Packet times use a 90 kHz clock and a common shift to avoid negative timestamps. The requested PCR period is 20 ms. Actual spacing depends on video packet timing.
- Extra tracks, chapter tables, display transforms including rotation, missing timestamps, detected corruption and incomplete sample counts cause failure. A valid sample count cannot prove the integrity of all media.
- Preserve the MP4 for edit lists, AAC priming and padding, and descriptive metadata. This path does not guarantee sample-accurate trimming or station compliance. Fragmented inputs, live output and a WebAssembly build remain outside this check.

## Repeat the local check

From the VideoBench root run

```sh
python3 -IB tools/transport-remux/smoke.py
```

The check uses Node, Clang and the installed FFmpeg 9.0.1 tools and libraries under `/opt/homebrew/opt/ffmpeg`. It builds a temporary library, generates two-second clips and removes all test artifacts. VideoBench’s `createPacketMeter` reads every output in 4 KiB chunks and checks the program map, packet counts and errors. FFprobe checks service metadata, PIDs and packet timing. The check also reads PCR values, compares decoded video bytes and compares AAC packets after ADTS framing. Negative cases include a deliberately truncated input that can print parser warnings. A sentinel guards the end of every destination, including zero and one-byte capacities. The last check forces a one-byte output shortfall during the final flush.
