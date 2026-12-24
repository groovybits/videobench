# Perception Studio · Encoding controls through 1.0.0

Pick a source, choose an output and see what will change before pressing **Encode**. Start with a delivery profile, adjust individual tracks or search the FFmpeg options supported by the selected worker. Save the settings with the output and its measurements so someone else can repeat the experiment.

This is a plan. The baseline is [VideoBench 0.6.0](https://github.com/groovybits/videobench/tree/25c58f69dce6e4c51f18303f63c61703f0ff0997). Paths below start at the VideoBench repository root. The milestones follow [the suite roadmap](https://ensomnia.net/lab/roadmap/#road-to-1-0).

## Find the controls in VideoBench 0.6.2

In **Source decks**, open **Encode** beside **TapeDeck** and choose **Plan an FFmpeg recipe**. Adjust up to six renditions in the same panel. Review the destination and output summary. A browser recipe can be exported for a worker. Choose a browser copy for a supported quick encode on this device.

On a worker, run `python3 -IB tools/variant-queue.py capabilities` to see the local encoder and pixel format choices. Verify each worker on its own machine. An advertised format still needs an actual encode and readback with your delivery settings.

## Available in 0.6.0

| Where | What works | Boundary |
| --- | --- | --- |
| **Encode** on the web | Local H.264 MP4 copy. Smaller, Balanced and Fine detail target 1.5, 4 and 8 Mb/s. Adjust bitrate and size. Rotate supported phone recordings. Keep compatible AAC when available. | The browser uses WebCodecs. Device support varies. Quick copies have input limits of 120 s, 3,600 pictures and 256 MiB, with 64 MiB per output. See `lab/videobench/quick-encode.js` and `EXPERIMENTS.md`. |
| **MPEG-TS** | Select a service and video PID. A supported progressive H.264 selection can produce an MP4 copy with one compatible AAC-LC track when its timing agrees. Inspect the original transport separately. | The selected playback track alone cannot reproduce the multiplex. Remuxing for a worker as shown in `INSTALL.md` copies only the selected video. |
| **Mac and CLI experiments** | Compare one to six variants from a local SDR MP4 or MOV. Set the start and length, reuse a recipe and save results. | The native sweep uses FFmpeg. Its choices differ from browser quick copies. See `desktop/macos/Sources/Experiment.swift`, `desktop/macos/Sources/QuickEncodes.swift`, `tools/framealign-lab` and `tools/encode-variants.py`. |
| **Workers and archive** | Queue a separate job for each variant on one host. Check finished files with FFprobe and archive completed runs in TapeDeck. | SQLite needs a local filesystem with locking and atomic rename. Use object storage for the archive, never for the active queue. See `tools/VARIANT-QUEUE.md` and `tools/QUEUE-TAPE.md`. |

The native `videobench.sweep.v1` recipe supports `libx264` and `libx265`. Choose CRF 0–51 or a target bitrate in kb/s, preset, maximum GOP of 1–600 and up to 16 B-frames. Select supported 8- or 10-bit 4:2:0, 4:2:2 or 4:4:4. Keep source dimensions or resize with Lanczos. Keep input timestamps or request 24000/1001, 24, 25, 30000/1001, 30, 50, 60000/1001 or 60 fps with frame duplication or removal. Audio is off by default. Select AAC for the first audio stream at 96, 128, 160, 192, 256 or 320 kb/s. Codec and pixel format availability depends on the installed build.

### Try the existing controls

Run from the repository root with a compatible local `master.mp4` containing audio. The dry run checks a two-variant example. The second command creates a separate 720p rendition at 30000/1001 fps, CRF 22, a maximum GOP of 48, zero B-frames and 128 kb/s AAC. Use a new output directory.

```sh
tools/framealign-lab --config tools/framealign-lab.example.json --out run-01 --dry-run master.mp4
python3 -IB tools/encode-variants.py master.mp4 delivery --variant 22:fast:48:0:libx264:yuv420p:1280x720:30000/1001:128
```

For a complete comparison, repeat the first command without `--dry-run`. Replay the saved settings with `tools/framealign-lab --from-run run-01 --out reproduction master.mp4`. See `EXPERIMENTS.md` for input requirements and report fields.

## 0.7.0 · Recipes, FFmpeg options and TapeDeck history

**In development** — browser tape saves can identify the selected program and video PID separately from the analyzer focus. They retain fingerprints for the selected playback file and original transport, plus a deck cue. Only the selected video bytes are saved. Retain the original recording for other services, audio and packet timing. Portable review folders still require MP4, MOV or WebM. This work does not add a native TS exchange format.

**Planned** — show **Profile**, **Tracks**, **Expert options** and **Review** in the same editor. The browser, Mac, CLI and worker should read the same versioned recipe. Show the actual processing destination before any file transfer. A browser-only session should show why an FFmpeg option needs an authorized worker and offer recipe export.

1. **Discover the actual backend.** Record its FFmpeg version and configuration. Enumerate encoders, decoders, filters, muxers, protocols, hardware accelerators and their options. Cache by build and device. Check a short encode on the target before promising hardware support.
2. **Make controls searchable.** Index global, input, stream, filter, codec and muxer options. Show type, unit, default, range, scope and conflicts. Label unavailable, read-only and restricted options with the reason. Give expert users the exact FFmpeg spelling and a redacted command preview. Validate typed arguments before execution. Keep paths, credentials, network access and untrusted filter expressions under worker control.
3. **Save what happened.** Keep requested settings, resolved arguments and observed output in separate columns. Flag a clamped value, changed profile, substituted pixel format, ignored option or missing track. Recheck worker capabilities on replay. Ask before using a different backend or changing a recipe. Compare revisions without overwriting earlier runs.

```sh
ffmpeg -hide_banner -version
ffmpeg -hide_banner -buildconf
ffmpeg -hide_banner -encoders
ffmpeg -hide_banner -hwaccels
ffmpeg -hide_banner -h full
ffmpeg -hide_banner -h encoder=libx264
ffmpeg -hide_banner -h muxer=mpegts
ffmpeg -hide_banner -h muxer=hls
ffprobe -v error -show_format -show_programs -show_streams -of json master.mp4
```

### Controls to expose by topic

| Topic | Planned controls and checks |
| --- | --- |
| Source and time | Service, PID, stream index, start, length, timestamps, edit lists, time base, CFR/VFR, rational rates, timecode, discontinuities and audio offset. Show each duplicate or drop. |
| Video codec | Copy or transcode. Include MPEG-2, AVC, HEVC, AV1, VP9 and ProRes where available. Expose software and hardware paths such as VideoToolbox, NVENC, QSV and VAAPI, with profile, level, tier, preset, tune, latency and thread limits. |
| Rate and prediction | Quality target, quantizer, CBR, constrained or unconstrained VBR, peak rate, VBV buffer, multipass, lookahead, scene changes, references, B-frames, open or closed GOP, IDR cadence and forced access points. |
| Picture | Crop, pad, sample and display aspect, scale kernel, rotation, field order, deinterlacing, chroma sampling and location, depth, range, matrix, primaries and transfer. Keep HDR metadata where possible. Make tone mapping an explicit choice. |
| Sound | Choose each track, language, role and default. Copy, omit or encode AAC, AC-3, E-AC-3, Opus or PCM where supported. Set sample rate, channel layout, downmix, delay, bitrate, loudness and true-peak targets. Measure sync and loudness after encoding. |
| Data and container | Map services, PIDs, captions, subtitles, SCTE-35, SEI, chapters, timecode and tags. Mark each as kept, converted, removed or unsupported. Offer MP4, MOV, MXF, Matroska, MPEG-TS and HLS profiles as each path is verified. |
| Validation | Probe streams, decode through the last picture, compare counts and timestamps, inspect A/V sync and check the intended PID or rendition. Run optional VMAF on completed files and show scored coverage alongside results. Keep VMAF off live inputs. |

**Demonstration** — edit and save a recipe, produce two variants, compare a changed revision, replay on a second worker and restore in a clean library. Show one deliberately unsupported setting and one observed mismatch. Preserve the original recipe and explain both failures.

## 0.8.0 · Broadcast and streaming delivery

Build profiles for a single service, a multiplex and adaptive HLS. Keep separate services distinct. A set of bitrate variants represents the same program. Preserve language choices, accessible audio and captions. Configure TS service IDs, PMT and elementary PIDs, PCR source and repetition, PSI intervals, mux rate and stuffing. For HLS expose rendition ladders, aligned random access points, segment time, TS or fragmented MP4 segments, alternate tracks, cue mapping and discontinuities.

**Demonstration** — send a selected program from a generated multiplex through multi-rendition HLS and back to TS. Validate playlists, segments and switches. Compare the recovered service with the original using `transport/COMPARE.md`, `transport/CAPTIONS.md`, `transport/CUES.md` and `transport/SEI.md`. Report clock changes, field order, missing channels, cue shifts and metadata loss. Distinguish recorded PCR spacing from measured packet arrival time.

## 0.9.0 · Station rehearsal

Apply approved profiles to a private schedule with preroll, program, break, spot, slate and live return. Exercise primary and standby inputs, encoder failure, recording and recovery on isolated endpoints. Show input timing, buffer pressure, encoder speed, discontinuities and any checks skipped to sustain real time. Reserve full quality scoring for the recording.

**Demonstration** — compare the as-run log and recording with scheduled cuts, audio, captions, cues and return timing. Rehearse failover without public transmission.

## 1.0.0 · Installation, operation and recovery

Publish a capability table by build and platform, tested profiles, operator instructions and examples. Distinguish local browser features, Mac tools, container workers and optional hardware. Test keyboard and phone use, privacy, resource limits, cancellation and recovery.

**Demonstration** — install, encode, upgrade, replay, roll back and restore a saved experiment. Verify its settings and measured output across supported packages. Explain any difference in encoder versions or hardware. Preserve archived media and revision history.
