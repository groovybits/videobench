# Perception Studio · Encoding controls

Choose either **ENC** button. Both start with **A → B** when A is loaded or **B → B** for the selected take when only B is loaded. Check the filename and choose **From B** to use B when both decks are loaded. With empty decks, choose a source video first. Save the current comparison before replacing B. [Check your device and format](https://ensomnia.net/lab/formats/) before choosing a preset.

[Current builds](ROADMAP.md#available-now) · [Output coverage](ROADMAP.md#encoding-and-delivery) · [Desktop](docs/monitor-decks.png) · [Phone](docs/monitor-phone.png)

| I want to… | Start here |
| --- | --- |
| Compare a different frame rate | Choose an eligible MP4 preset and **Output fps** in the browser editor. Verify the file on B. |
| Keep a broadcast recording | Use [Full file](PLAYER.md#full-file) to save a TS or local HLS ZIP. Eligible TS results load on B up to 256 MiB with custom settings or 96 MiB on the original-rate path. |
| Set up a separate encoder job | Choose **External FFmpeg**. Run the command locally with the required encoder installed. |
| Compare two packaged outputs | Choose **TapeDeck → Open delivery**, open a [worker package](tools/VARIANT-QUEUE.md#make-adaptive-hls-and-transport-streams-together) and use **Load A** and **Load B**. |

In the [standalone Mac app](RELEASE-NOTES.md), use **Encode B to folder** with an eligible AV1 MP4 original selected on B. If an H.264 copy is playing, confirm the original in the panel. [Check the output](PLAYER.md#check-the-output).

## Delivery editor

### Which files can I make?

[Perception Studio 2.1.0](RELEASE-NOTES.md) offered each of these eight outputs to B in software checks with short, eligible sources. Choose a file and check the enabled presets on the actual device. The shared player on TestFlight offers options beyond the separate **On device** H.264 and HEVC encoder. Standalone Mac needs suitable FFmpeg encoders. Check [installed versions](ROADMAP.md#available-now) and [platform conditions](https://ensomnia.net/lab/formats/).

| Output | [Web 2.0.0](https://ensomnia.net/lab/videobench/) | Internal TestFlight 73 | Standalone Mac 40.0 | Keep for delivery |
| --- | --- | --- | --- | --- |
| H.264 MP4 | B | B | B | MP4 |
| HEVC MP4 | B | B | B | MP4 |
| AV1 MP4 | B | B | B | MP4 |
| H.264 MPEG-TS | B | B | B | TS |
| HEVC MPEG-TS | B | B | B | TS |
| MPEG-2 video in MPEG-TS | B | B | B | TS |
| H.264 HLS with TS segments | B | B | B | Playlist and TS segments |
| HEVC HLS with fragmented MP4 | B | B | B | Playlist, initialization file and fMP4 segments |

**B** means the test produced a take on B. The take may play a labeled review copy. Keep the original from the stream information panel, or keep the full folder or ZIP for HLS. Check the codec, picture size, tracks and duration of the saved result. Opening an imported file later and scoring it are separate operations.

- **Web** · Check the effective size. Some software AV1 and HEVC encodes fit the result inside 1280 × 720. Eligible 720p and 1080p [full-file H.264 jobs](PLAYER.md#full-file) accept a numeric bitrate. The video target applies to the TS inside an HLS ZIP.
- **Apple beta** · Use the [TestFlight instructions](desktop/ios/README.md#install-the-testflight-build). When offered, use the browser encoder to change rate. The separate on-device encoder keeps source timing.
- **Standalone Mac** · For a supported 10-bit 4:2:2 H.264 or HEVC MP4, B plays an 8-bit review copy. Keep the original for delivery. High-precision TS and HLS are folder exports. The Mac can review a generated MPEG-2 TS via H.264 while direct transport import for preview accepts H.264 and HEVC.
- **External FFmpeg** · An available recipe needs an installed encoder and a separate run. It does not indicate that ENC can perform that job here.

### Choose the source and destination

[![VideoBench 1.8.24 set to encode from A to B with H.264 in MP4, source frame size and frame rate, and a target of 4000 kb/s.](docs/encode-options.png)](docs/encode-options.png)

In this example B already has a recording, so the action reads **Replace B**. Check the summary at the bottom of the window before continuing.

In the browser player, **Advanced settings** opens on either deck. Check **From** and **To**, then choose a preset or edit the fields directly. Dimmed options are unavailable for the current combination. For automatic sizing, choose **Quick settings** and select **Smaller file**, **Balanced** or **Fine detail**.

Choose **Encode A → B** or **Replace B** if B already holds a clip. Read the settings beside the button before recording. If a format cannot go directly to B, choose **Apply browser defaults** on the web or **Use H.264 defaults for B** in the Mac app when offered. Review the new size, bitrate and audio choice, then start recording. Changing the recipe alone leaves B unchanged.

**Change MP4 frame rate.** Set **Output fps** in Advanced settings. On supported browsers, [HEVC Main](PLAYER.md#browser-hevc) and [AV1 Main](PLAYER.md#browser-av1) offer the same eight rate choices as H.264. Begin with a short, progressive H.264 MP4 tagged limited-range BT.709. Keep **From B → To B** to replace B. Check the time and number of pictures in **Output details** before saving. [Inspect the cuts in Graphs](PLAYER.md#see-scenes-on-a-graph) after reopening the saved file.

**Analyze on load** starts the comparison when the new B is ready. When the pair counts appear, choose **View report** and open the bitrate line in **Report** to [compare the finished files and tracks](ANALYZERS.md#compare-bitrates). For manual analysis, use **Compare clips** on the bench.

**Export the entire movie.** For eligible local H.264 MP4 files up to 256 MiB, use [Full file](PLAYER.md#full-file) and choose 720p or 1080p, frame rate, profile, level ceiling, video target and keyframe spacing. Check the AAC track. The encoder may vary its actual rate even when you request constant video bitrate. Compare the video and complete TS averages. For larger inputs use **Original fps · 1080p** when available.

**Save a local HLS copy in the browser.** Check [format support on your device](https://ensomnia.net/lab/formats/). With the transport writer available, load a short H.264 MP4 with stereo AAC on A. Choose **MPEG-TS · H.264 · 1080p · AAC**, then **Encode MPEG-TS → B**. Choose **Save TS** for the recording or **Save HLS ZIP** for one on-demand rendition. [Unzip the archive and keep the segments beside `index.m3u8`](PLAYER.md#transport-delivery).

**Run a separate FFmpeg recipe.** On A → B, expand **External FFmpeg**. To set the segment duration yourself, choose **HLS · H.264 · 1080p · TS segments**. Use **Copy command** or **Save command**, then run the command in a terminal with FFmpeg installed. Copying or saving the recipe leaves B unchanged.

The full FFmpeg recipe supports these controls.

| Choose | Adjust |
| --- | --- |
| MP4, MOV, MPEG-TS, MXF, WebM or HLS | AVC, HEVC, MPEG-2, AV1, VP9 or ProRes where the container and encoder support them |
| Picture | Fit and pad to the selected size, custom dimensions, crop, scaler, frame rate, deinterlacing, top or bottom field first, input pixel format and output range |
| Coding | Profile, quality or bitrate, GOP, B-frames, references, lookahead, scene cuts, tuning, speed, peak bitrate and VBV buffer where applicable |
| Audio | Select track, AAC, AC-3, MP2, PCM, Opus or mute. Choose sample rate and channels. The first audio track is optional by default. |
| Separate captions | For an untrimmed MP4 or MOV, choose **Require first text track** to convert the first subtitle stream to timed text. A missing track or an image subtitle stops the job. The browser quick recorder omits separate captions. |
| MPEG-TS or HLS | Set the service, transport stream and original network IDs, table version, PMT, video and audio PIDs, repeat intervals and TS multiplex rate. For HLS, choose segment duration. AVC creates TS segments and HEVC creates fragmented MP4. |

**MPEG-TS timing** · In **Transport & segments**, use PMT PID 0 to pick a free PID automatically, or choose 32–8186 distinct from the video and active audio PIDs. The program clock travels on the video PID. Set the PCR interval in milliseconds up to 1,000 and the PAT/PMT and SDT intervals up to 10,000. Zero leaves the interval to FFmpeg. Shorter intervals take more space. Leave room in the mux rate and check the actual tables and timing in `output.ts`. The review MP4 omits them. For a revised service, the tables version can range from 0 to 31.

**Mac** · Use a recent Homebrew FFmpeg with the requested encoders. Select a local MP4 or MOV on A, including a lossless program copy. Converted transport previews and raw multiplexes are ineligible.

- For **Encode A → B** or **Replace B**, choose progressive or deinterlaced MP4 or MOV with H.264 (8-bit 4:2:0), HEVC (8- or 10-bit 4:2:0), AV1 in MP4 (8-bit 4:2:0) or ProRes in MOV. Use AAC, no audio or PCM in MOV. The Mac checks available encoders, pixel formats and muxers. The player checks the first picture before replacing B. A trim cues A at the chosen trim start and B at zero.
- For **Save HLS + review on B**, select an HLS preset and a private folder. Use progressive or deinterlaced H.264 in TS segments or HEVC in fragmented MP4, with AAC or no audio. The app saves the playlist and segments together. To review the result, it copies the selected streams from those segments into a temporary MP4 without encoding them again. This checks the pictures and audio. It does not simulate network delivery or check caption services.
- For **Save MPEG-TS + review on B**, choose **MPEG-TS · H.264 · 1080p · AAC** or **MPEG-TS · HEVC · 10-bit** and a private folder. Review supports progressive or deinterlaced 4:2:0 video in H.264 (8-bit) or HEVC (8- or 10-bit), with AAC or no audio. The app saves `output.ts` and copies its streams to a temporary MP4 without re-encoding. Use B to compare pictures and sound. Keep `output.ts` for transport timing, service IDs and PID checks.
- If HLS or MPEG-TS saves but review fails, keep the folder and check the status message. The previous B stays loaded. Review requires a playable MP4 up to 48 MiB from at most 64 MiB of TS or HLS media including any initialization file. Video and audio together must fit 65,536 packets. The app checks frame counts and packet timing before it offers the copy to the player.
- **Encode to folder…** saves the delivery by itself and leaves B alone. Use it for larger packages, incompatible playback formats or interlaced output.

**Browser** · Record progressive H.264 in MP4 or MOV, 8-bit 4:2:0. Check the [duration of the copy](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser) first. Choose Auto, Baseline, Main or High. The player verifies an explicit profile and decodes the first picture before replacing B. Leave trim, crop and track numbers at zero. Keep source color and range. For MP4 or MOV inputs, the quick recorder can make a video-only copy when it cannot copy the audio. In the advanced editor, choosing **AAC** requests the original AAC track. If that track is incompatible, the job stops and keeps the previous B.

**HEVC in the browser** · Choose [MP4 · HEVC · 8-bit · Source](PLAYER.md#browser-hevc) for an eligible H.264 MP4. A failed check leaves both decks alone. The 10-bit HEVC preset still needs a separate encoder.

**Camera or screen recording** · For an H.264 take made in the browser, check whether the quick MP4 copy kept compatible AAC. If the player reports video only, the original sound stays on A. To use the advanced editor with incompatible audio, choose **Audio → Audio from source → No audio**. To convert the audio, save the original and use FFmpeg. WebM takes support playback and analysis in the browser where decoding is available.

- Select **Target bitrate** and enter 100–20,000 kb/s in **Video kb/s**. The target applies to video. The measured file rate includes audio and container bytes.
- **Source** keeps the displayed dimensions after rotation. For an explicit size, choose even dimensions from 64 to 1,920 per side, up to 2,073,600 pixels. If the browser cannot encode the requested size, choose a smaller size or use FFmpeg. Only the simple **Auto** setting can step down automatically.
- **GOP (frames)** sets a maximum of 1–600 frames per group. Keep **B-frames** below that number for a valid FFmpeg recipe. The browser requests keyframes at the selected interval and checks the finished movie. **Output details** shows the longest group, which may be shorter. Simple browser presets request a keyframe every two seconds.
- With H.264, leave **Output fps** at **Source** to keep presentation times or [choose a frame rate](PLAYER.md#re-encode-h264-at-a-different-frame-rate) to drop or repeat pictures. For B-frames, buffer settings, a scaling filter or audio conversion, use **External FFmpeg** on A → B.

### Check an output in B

Open **Output details** after recording. Each copy has its own measurements. The video average uses video sample bytes and track duration. Its percentage shows how far the average landed above or below the target. A variable bitrate can differ from the target, especially on short clips.

The browser reopens the finished MP4 or MOV before replacing B. It compares dimensions, picture timestamps, the final picture span and, when copying AAC, every packet interval and playback edit. A failed check keeps the previous B. If the player offers a [completed copy](SUPPORT.md#recording-and-playback) after a playback error, save it before closing **Record**. A matching audio clock cannot establish that speech matches lip movement.

For a Mac delivery or an imported movie, check the measured size, average frame rate and audio start and end times. A deliberate import can differ from the controls. The player flags differences and labels external settings unverified. AV1 measurements use the original. HLS and MPEG-TS review measurements cover the MP4 review copy.

**Captions** flags a missing separate text track. For two untrimmed movies with one matching text format and a readable clock, the player compares the timestamps of up to 16,000 text samples, including clears. It does not compare wording, burned-in text or embedded caption services. Use [transport caption checks](transport/CAPTION-DELIVERY.md) for TS or HLS.

Run `node tests/ui/output-check.cjs` to check these distinctions on generated movies.

**Transport stream input** · A generic command selects tracks by position. The selected video PID on the deck and the output PID settings cannot establish those positions in the original file. VideoBench withholds the command preview, **Copy command** and **Save command** for all original MPEG-TS files, including single-program recordings. Use a verified MP4 or MOV of the desired program on A. Browser copies of supported TS programs have their own audio selection.

**Full FFmpeg command** · Choose **Copy command** or **Save command**. Run it in a new empty directory with a recent FFmpeg build that supports the selected encoders and the scale filter’s `reset_sar` option. Replace `input.mov` with the quoted source path. In the browser, choose **Load finished file into B…** for a compatible movie and check its cues. Manual command edits apply only in a terminal. Restore the command before encoding from the controls.

**Keep an audio language** · For a local MP4 or MOV on A, open **Audio & track selection** and set **Audio track · from 0**. The first audio track is 0. With MPEG-TS or HLS output, check which tracks the command omits. When the browser finds a supported three-letter tag, select the matching option, such as **Keep eng from A**, to add it to the terminal command. Use that same source as `input.mov`. A new file, track or preset clears the choice. Reusable presets omit the source tag. If the language is unknown, the browser offers no tag to add. A language alone cannot identify main audio or commentary.

**Check the source before copying the command.** Wait for the audio check on A. When you collapse Advanced settings, the selected and omitted tracks stay visible beside the command buttons. A warning beside **Copy command** and **Save command** distinguishes a silent file from a file the browser could not inspect. If a track number is missing, correct the selection before running the command with A. You can still edit a command for a different source.

**Browser copies of a local transport program.** Open **ENC → Advanced settings · Broadcast & streaming** and choose **Web MP4 · H.264 · 1080p**. When the program lists several tracks including AAC, choose one compatible AAC track under **Audio to keep**. Check the language, PID and omitted tracks. This choice is independent of the speaker and the track number in a terminal command. A selected AAC track that fails format or timing checks stops both quick and advanced copies and leaves both decks intact.

When a program lists no audio, the quick copy shows a video-only notice. In Advanced settings choose **Audio → Audio from source → No audio** before copying that program. If a program ends with a video-only map after advertising audio, the copy stops. Choose a stable recording or deliberately select **No audio** to proceed without sound.

For a browser H.264 MP4 copy, keeping compatible AAC also carries its supported three-letter language tag. A browser MOV copy of the same program can keep the audio but omits that tag. The standalone Mac app checks the selected audio and language in the first TS segment or fMP4 initialization file. For MP4 review it also checks the joined input and review copy. These checks do not verify every change during playback.

**MPEG-TS review in a browser** · Choose a supported H.264 or HEVC MPEG-TS preset and check **Also copy the streams from output.ts into review.mp4 for B** before copying the command. The second FFmpeg step runs only after the TS encode succeeds. Choose **Load finished file into B…** and open `review.mp4` from that folder. The browser checks playback. The HEVC copy uses the `hvc1` tag. If your browser cannot play it, B stays unchanged. Try H.264 for wider playback support. Use the Mac workflow for automatic packet timing checks. The terminal option stays out of saved tapes.

**Limits.** HLS creates a single on-demand rendition. MPEG-TS creates one service. Neither preserves a complete multiplex, separate captions, cue messages or secondary audio tracks. Check embedded caption services separately. Timed-text conversion can change formatting. Color tags describe the signal. They do not perform HDR tone mapping or a gamut conversion. ProRes 4444 can report 12-bit output from a 10-bit input. Confirm the delivery specification and inspect the actual output before broadcasting.

Run `node tests/ui/record-to-b.cjs` for recording through automatic comparison and `node tests/ui/source-gop.cjs` for source size, rotation and keyframe spacing. Run `node tests/ui/delivery-args.cjs` to check generated encodes with FFprobe and decode HLS playlists. Run `node tests/ui/delivery-hls.cjs` and `node tests/ui/delivery-ts.cjs` for HLS and MPEG-TS save and review controls. Run `node tests/movie-audio-language.mjs` for ambiguous headers and `node tests/ui/delivery-language.cjs` for two tagged tones, reversed track order, MPEG-TS, HLS and playback of a local segment on A. Run `node tests/ui/encode-sound.cjs` for direct MP4 audio copies. Run `node tests/ui/hls-audio-delivery.cjs` for a single fMP4 preview and refusal of a TS playlist before any segment request. Test the Mac runner from `desktop/macos` with `sh tests/delivery/check.sh` and `sh tests/transport/check.sh`.

## H.264, HEVC and AV1 experiment recipes

In a browser, open **Record** and check **Export an FFmpeg recipe instead of encoding here**. Adjust up to six variants. Choose **Export settings** to save a recipe for the Mac, command line or worker. This action keeps the source on your device.

For a batch using SVT-AV1, VideoToolbox, NVIDIA NVENC or Intel Quick Sync, select the codec under **Codec, color, timing and variants**. Record switches to worker export. **Export settings** saves the recipe and leaves both decks unchanged. On a Mac, use Advanced settings for a single AV1 delivery directly to B.

Run `python3 -IB tools/variant-queue.py capabilities` in the [worker environment](tools/VARIANT-QUEUE.md#check-available-formats). Check the selected encoder’s `format_tests` for a passed MP4 test at the required bit depth. Hardware H.264 uses 8-bit 4:2:0. Hardware HEVC also offers **Pixel format → 4:2:0 10-bit** for Main 10. Select a target bitrate. The browser exports the recipe without checking the worker’s hardware. A passing test covers one short generated clip. Confirm playback separately on the destination device. If hardware fails, select software H.264 or HEVC and export a new recipe. VideoBench never substitutes another encoder automatically.

The browser uses playback for AV1 queue comparisons. If an encode of the same scene shows no shared pictures, check both files’ color metadata. Different decoders can interpret missing tags differently, even when picture times agree. Confirm the source color space before setting tags. Use `tools/framealign-lab` for an independent comparison from decoded files.

## Available recording options

| Where | What works | Boundary |
| --- | --- | --- |
| **Record** on the web | Local H.264 MP4 copy. Smaller file, Balanced and Fine detail target 1.5, 4 and 8 Mb/s. Adjust bitrate, size and maximum GOP in Advanced settings. Keep compatible AAC when available. | WebCodecs support varies. Input is limited to 256 MiB and each output to 64 MiB. The current player copies from the start of supported MOV or MP4 files up to 120 seconds or 3,600 pictures, whichever comes first. |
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

**In the suite** · [Compare saved reviews](tools/QUEUE-TAPE.md#compare-two-saved-reviews) and [check a replay](tools/QUEUE-TAPE.md#check-a-replay). Keep the original transport recording for other programs and packet evidence. Native TapeDeck can verify each rendition against a reviewed program copy after a restore.

**Further work** · Extend recipe support across the browser, Mac, CLI and queue. Explain which settings need an external encoder and show the destination before any transfer.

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

## 1.1.0 · File delivery and future streaming work

**Available from source** · [Package a completed queue or sweep](tools/VARIANT-QUEUE.md#make-adaptive-hls-and-transport-streams-together) as adaptive HLS VOD and a continuous MPEG-TS file per rendition. The CLI and worker image check H.264 and optional AAC packet times before writing the master. Keep the original MP4s for review.

**Next** · Build the entire ladder in the delivery editor. Check HLS and DASH playback, rendition switches and clock continuity. Keep [phone cameras, webcams and screen recording](ROADMAP.md#camera-and-screen-inputs-in-080) available as local sources where supported.

Build profiles for a single service, a multiplex and adaptive HLS. Keep separate services distinct. A set of bitrate variants represents the same program. Preserve language choices, accessible audio and captions. Configure TS service IDs, PMT and elementary PIDs, PCR source and repetition, PSI intervals, mux rate and stuffing. For HLS expose rendition ladders, aligned random access points, segment time, TS or fragmented MP4 segments, alternate tracks, cue mapping and discontinuities.

**Demonstration** — send a selected program from a generated multiplex through multi-rendition HLS and back to TS. Validate playlists, segments and switches. Compare the recovered service with the original using `transport/COMPARE.md`, `transport/CAPTIONS.md`, `transport/CUES.md` and `transport/SEI.md`. Report clock changes, field order, missing channels, cue shifts and metadata loss. Distinguish recorded PCR spacing from measured packet arrival time.

## After 1.1.0 · Station rehearsal

Apply approved profiles to a private schedule with preroll, program, break, spot, slate and live return. Exercise primary and standby inputs, encoder failure, recording and recovery on isolated endpoints. Show input timing, buffer pressure, encoder speed, discontinuities and any checks skipped to sustain real time. Reserve full quality scoring for the recording.

**Demonstration** — compare the as-run log and recording with scheduled cuts, audio, captions, cues and return timing. Rehearse failover without public transmission.

## 1.1.0 · Installation, operation and recovery

Publish a capability table by build and platform, tested profiles, operator instructions and examples. Distinguish local browser features, Mac tools, container workers and optional hardware. Test keyboard and phone use, privacy, resource limits, cancellation and recovery.

**Demonstration** — install, encode, upgrade, replay, roll back and restore a saved experiment. Verify its settings and measured output across supported packages. Explain any difference in encoder versions or hardware. Preserve archived media and revision history.
