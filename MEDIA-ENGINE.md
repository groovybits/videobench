# Perception Studio media engine

[Roadmap](ROADMAP.md) · [Encoding controls](ENCODER-PLAN.md) · [Tape workflows](TAPE-WORKFLOWS.md) · [Analyzers](ANALYZERS.md)

The goal for VideoBench is to open or record a source on either deck, inspect every track, make a copy on the same device and show what survived. A creator should be able to do this on a phone offline. A station operator should be able to trace a selected service from an incoming transport stream through a delivery package and back to a receiver.

**First priority** is reliable offline H.264 and HEVC work in MP4 and MOV. Extend Streams and the underlying media libraries alongside it. Portable reviews and recovery checks follow. The [roadmap](ROADMAP.md#in-progress-and-next) tracks release status. The coverage goals below span multiple builds.

## What works and where

| Path | Current evidence | Boundary |
| --- | --- | --- |
| [Browser](ENCODER-PLAN.md#available-recording-options) | WebCodecs can produce local progressive H.264 copies with compatible AAC on supported devices. The player can inspect an MPEG-TS recording and select a program and video PID. | Quick copies can be video only. Check the reported duration and sound. The browser path limits input to 256 MiB, output to 64 MiB per copy and supported movie excerpts to 120 seconds or 3,600 pictures, whichever comes first. |
| [iPhone, iPad and Mac Catalyst](desktop/ios/README.md) | The Apple app imports recordings. Eligible builds offer local H.264 or HEVC in MP4 or MOV alongside the browser path. | Check the build, camera timing, rotation, audio layout and sample rate. A desktop check leaves physical phone behavior unverified. |
| [Standalone Mac](ENCODER-PLAN.md#delivery-editor) | The delivery editor builds FFmpeg commands. Compatible Mac builds can save a single-service TS or a single-rendition HLS package and open an MP4 review copy on B. | The advanced path depends on installed FFmpeg components. Inspect the original TS or HLS segments for tables, services and clocks. |
| [Local worker and CLI](tools/VARIANT-QUEUE.md) | Completed AVC variants with optional AAC can be packaged as adaptive HLS VOD and continuous TS files. The [receiver](tools/transport-iat/README.md) can measure UDP or RTP arrivals and retain a bounded capture. | Packaging files and measuring arrivals are separate operations. A successful offline job establishes no sustained real-time capacity. |

### Checked locally · MP4 → MPEG-TS → HLS → MPEG-TS

The [round-trip check](tests/ui/broadcast-roundtrip.mjs) generates six seconds of 640 × 360 progressive H.264 at 30 fps with stereo 48 kHz AAC. Run it from the repository root with Node 24, FFmpeg and FFprobe. The fixture requires libx264 and AAC.

```sh
node tests/ui/broadcast-roundtrip.mjs
```

The check runs the delivery editor's TS **transcode** recipe separately. For the **stream copy** route it reuses the muxer settings and copies compressed video and audio. The generated movie already has a random access point every two seconds. Changing a segment target cannot create a missing keyframe during a copy.

| Stage in the local check | Service | PMT PID | Video and PCR PID | AAC PID | Transport ID | Original network ID |
| --- | --- | --- | --- | --- | --- | --- |
| Single-service TS at 3.2 Mb/s | 101 | 4100 | 513 | 514 | 19 | 23 |
| Three two-second HLS TS segments | 1 | 4096 | 256 | 257 | 1 | 65281 |
| Returned TS with the original settings reapplied | 101 | 4100 | 513 | 514 | 19 | 23 |

**Keep the service map.** HLS assigned new identifiers in this example. The return step explicitly restored them. With FFmpeg and FFprobe 9.0.1, the copy route preserved 180 video packets and 283 AAC packets. After allowing one common clock offset, each presentation and decode timestamp stayed within one tick at 90 kHz. The test also checks keyframe flags, compressed video slices and AAC data.

VideoBench's [packet meter and AAC reader](lab/videobench/transport-picture.js) inspect the files alongside FFprobe. The meter checks each segment and the joined boundaries for continuity errors, duplicates, damaged packets and incomplete tails. The constant-rate TS checks include null stuffing and a rate measured from the program clock reference (PCR). File PCR spacing describes the recorded clock. Measuring network jitter requires receiver arrival times.

This is a local file check. Live transmission, the full app interface, a multi-program return, rendition switching, extra audio, captions, ad cues and station compliance all need separate evidence.

### Prototype · Direct libav remux

The [in-memory remux prototype](tools/transport-remux/README.md) takes a complete indexed MP4 with one H.264 track and optional AAC and produces one variable-rate TS service. It uses caller-owned buffers and rejects unsupported tracks and display transforms. It has separate PID defaults and no player integration. Before offering it on a phone or in a browser, check peak memory, cancellation, fragmented inputs, damaged files, missing timestamps and recovery when storage fills.

## Proposed workflow through 2.0

1. **Inspect before recording.** Show the source, selected service and tracks, duration, clock, space required and destination. List what the active build can read, play, decode, process, encode, mux and save. Check live input, transmission and sustained real-time operation separately.
2. **Preserve the master.** Keep the original multiplex, its program map and selected PIDs. Label video-only extracts and compatible previews. Keep the original file for rotation, edit lists, audio priming, captions, chapters, metadata and other services. Explain what a limited save retains before writing it.
3. **Choose the operation.** Copy compatible streams when only the wrapper changes. Re-encode for picture or sound changes. Show each track as kept, converted, omitted or unsupported. Confirm deck replacement and any change of backend. Preserve both deck selections on failure or cancellation.
4. **Save and reopen.** Record A → B or B → A. Store the source and parent IDs, file digests, cues, track choices, requested settings, resolved options and observed results. Support versioned recipes for import, export, sharing and batch reuse. Reopen a master and three variations, including a second-generation copy, in a clean TapeDeck library.
5. **Keep network actions explicit.** Local work should require no account, subscription, cloud service, companion computer or external FFmpeg installation. Ask separately before connecting to a feed, recording, transferring selected media to a paired worker or transmitting. Show the endpoint and a stop control. Opening a tape must never start a transmission. Keep credentials and private URLs out of exports. Leave protected media alone when a workflow would require bypassing DRM.

### Platform goals and acceptance checks

| Target | Next capability | Evidence to collect |
| --- | --- | --- |
| Native phone and tablet | Embed the approved FFmpeg libraries and use VideoToolbox where supported. Stream large files in bounded chunks and run renditions sequentially. | Start offline, encode both directions, play and export. Measure memory, storage, battery and heat. Interrupt the job, restart and recover completed outputs. |
| Web | Use WebCodecs and an optional, versioned FFmpeg WebAssembly package downloaded on request. Show its size and whether it is cached. | Restart offline after caching. Test a missing package, cache eviction, quota failure, tab suspension and an unsupported decoder. Explain what remains available locally. |
| Desktop and container | Share recipes, capability checks and inspection results. Offer software and hardware paths with explicit limits. | Run a sustained workload, cancel a batch, resume completed work and restore after an upgrade or rollback. Measure throughput, latency and peak memory. |
| Native Android, Windows and Linux | Package independent builds where practical. Continue browser access. | Verify installation, offline use, capture permissions, hardware availability and exported playback on each target. Track browser and native results separately. |

## Coverage goals

Treat each input, operation, output and device combination as a separate claim. For each supported combination, publish a generated success case, a failure case, tool and device versions, observed output and known limits. Show the reason when a feature is unavailable or depends on licensing.

| Area | Coverage to verify |
| --- | --- |
| Video codecs | H.264/AVC, HEVC, AV1, VP8/VP9, MPEG-1/2, MPEG-4 Part 2, ProRes, DNxHD/HR, FFV1, HuffYUV, MJPEG, JPEG 2000 and uncompressed video. Check decode and encode independently. |
| Files and streams | MP4, MOV, Matroska, WebM, AVI, MPEG-TS and PS, M2TS, MXF, FLV, elementary streams, raw media and image sequences. Check read, write, remux, playback and preview separately. |
| Encoder | Software or hardware, CBR, VBR, CRF, multipass, preset, tune, GOP structure, scene changes, keyframes, references, B-frames, lookahead, VBV, profiles, levels, field order, bit depth, chroma, color and HDR metadata. Report settings the encoder changed or ignored. |
| Audio | PCM/WAV, AAC, AC-3/E-AC-3, MP2/MP3, FLAC, Opus, Vorbis and ALAC. Verify standalone WAV exchange with audio editors, sample rate and depth, channel order, extraction, mapping, downmix, track replacement, gain, delay, EQ, compression, limiting, R128 loudness and true peak. |
| Picture and test signals | Scale, aspect, crop, rotate, flip, YADIF/BWDIF deinterlacing, frame-rate conversion and interpolation, denoise, sharpen, deband, stabilization, levels, curves, saturation, color correction and explicit HDR tone mapping. Check overlays, picture-in-picture, mosaics, text, logos, timecode, bars, patterns and tones against known source values. |
| Transport | Single and multiple programs, service and provider names, IDs, PIDs, PCR, PAT/PMT and SDT repetition, constant mux rate, null packets, languages, alternate audio, timestamp offsets, captions, teletext and SCTE-35. Test a changed service, missing track, dropped packets and recovery against an outlet's requirements. |
| Streaming | HLS and DASH ladders, aligned keyframes and segment boundaries, TS and fragmented MP4 where applicable, master and variant playlists, manifests, alternate audio, audio-only outputs, subtitles and local TapeDeck playback. Switch renditions, interrupt a segment and check the returned TS. |

## Monitoring and codec instruments

Extend **Streams** from file readings to live inputs on both decks. Let an operator isolate a program, PID or track, freeze the display while collection continues and return to live. Mark the oldest retained sample and gaps. Keep advertised bitrate, payload, packet overhead and null stuffing distinct. Count shared PIDs once per aggregate.

Show presentation time, decode time, PCR, packet arrival and wall time with their own units and clock sources. Use synchronized clocks for end-to-end latency. Label channel peaks and RMS in dBFS, measured true peak in dBTP and loudness in LUFS. Distinguish silence from missing measurements. Verify the graphs with independent tones, stereo pulses, silence and deliberate gaps.

For each proposed overlay, record its source, units, time range and coverage. Start with packet timing, errors and measured rates. Add frame types, GOP dependencies, motion vectors, blocks and coding tree units, quantization parameters, bit allocation, encoder decisions, concealment, visible artifacts, buffer levels, latency and throughput where exposed. Identify estimates. Show inaccessible hardware data as unavailable. Attribute encoder decisions only to an encoder that reports them.

## Extending and rebuilding the engine

Use public APIs and side data first. Start direct integration on desktop and in the container with libavformat for containers and streams, libavcodec for codecs, libavutil for clocks and buffers, libavfilter for processing, libswscale for images and libswresample for audio. Use libavdevice or platform capture APIs where supported. Check stream counts, byte totals, timestamps, color, channel order and metadata against independent readers.

For a missing capability, identify the responsible component. Keep changes to FFmpeg, optional third-party filters and encoders, platform frameworks and hardware adapters separately versioned. Publish approved changes as small patches against pinned sources, with build flags, examples, disabled-feature checks and rollback instructions. Consider a maintained fork only for persistent changes. Track upstream proposals independently from product releases.

## Open source and commercial reuse

The goal is to open the complete application across mobile, desktop and web, including the user interface and reusable components. Include editable documentation, diagrams, translations, logos and artwork with clear terms for branding reuse. [Current notices](README.md#notices) remain in effect. This plan grants no new rights.

- Verify ownership and dependency notices. Review GPL/LGPL compatibility, source and relinking requirements, Apple distribution, codec patents, commercial redistribution and branding terms for each build. Include x264 and x265 in that review.
- Document independent builds, audits, forks, custom branding, educational use and commercial reuse under the applicable terms. Verify a clean rebuild from published sources, pinned dependencies and build instructions. Publish the checksums and record any differences.

## Research and later work

Content-aware encoding, region-of-interest maps, adaptive rate allocation, automatic GOP decisions, experimental broadcast modes and new lossless codecs require independent evaluation. Deeper codec integration and editing follow the 2.0 foundations. Live playout and scheduled channel distribution have separate [future milestones](ROADMAP.md#in-progress-and-next).

## Bring a codec or transport to the lab

[Run a small developer experiment](tools/media_lab/README.md) using your own FFmpeg build or the separate AOMedia AVM reference encoder and decoder. Query the linked libav libraries directly. Keep an encoder result distinct from a decoded return, a device playback result and an optional review copy. Tests are local, use generated media and require an explicit command for loopback packets.

The first developer checks cover FFmpeg video by registered name, AV2 reference IVF and two local transport adapters. No new codec is bundled with the site, containers or Apple apps by these checks. Next, bring the tested choices into the player behind a capability check for each build, then expand independent decode, file playback and export testing.
