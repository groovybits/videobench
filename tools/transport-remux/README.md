# Local MP4 to MPEG-TS prototype

This source experiment copies compressed packets into a single variable-rate MPEG-TS service. The optional local player uses WebCodecs to encode H.264, then packages the video and optional compatible AAC in a transport stream for deck B. The hosted player and Apple builds can opt in with the checked module and its corresponding sources. Default local builds omit it. See [the operator guide](../../PLAYER.md#transport-delivery).

## Memory interface

Include `remux.h` and call `vb_mp4_to_ts(mp4, length, ts, capacity, &written)`. Supply distinct, caller-owned input, output and byte-count storage. The call is synchronous. On success it returns zero and writes exactly `written` valid bytes. Negative FFmpeg errors leave the length at zero and clear bytes already emitted. On `AVERROR(ENOSPC)` retry from the beginning with a larger destination.

For cooperative cancellation call `vb_mp4_to_ts_cancelable(mp4, length, ts, capacity, &written, should_cancel, opaque)`. The optional callback runs on the calling thread before opening the input, during buffer I/O, between packets and after the final flush. Return zero to continue or any other value to cancel. Keep it quick and use an atomic flag if another thread requests a stop. Cancellation takes effect at a poll and returns `AVERROR_EXIT` with zero length and any emitted bytes cleared. Wait for the call to return before reusing the buffers. Retrying starts a new job from the beginning.

The input is a complete, indexed MP4 up to 256 MiB with an initial `ftyp` and an ISO, mp41, mp42 or avc1 brand. Supply one H.264 (avc1) or HEVC (hvc1) track and zero to three mp4a AAC tracks in any order. The output capacity limit is 512 MiB. Custom AVIO reads, seeks and writes within the supplied buffers. Nested input opens are denied. The library invokes no filesystem, process or network API. FFmpeg may allocate additional memory internally and emit diagnostics. Treat this as a prototype for trusted local files.

## Output and limits

- Service 101 uses the name VideoBench and provider Perception Studio. PMT PID 4096 describes video and PCR on PID 256. AAC tracks use PIDs 257 through 259 in input audio order and retain their three-letter language tags.
- FFmpeg handles AVC and HEVC Annex B and AAC ADTS framing. Packet times use a 90 kHz clock and a common shift to avoid negative timestamps. The requested PCR period is 20 ms. Actual spacing depends on video packet timing.
- A fourth audio track, a second video track or any unsupported track such as MP3 or timed text fails the entire job. Chapter tables, display transforms including rotation, missing timestamps, detected corruption and incomplete sample counts also cause failure. A valid sample count cannot prove the integrity of all media.
- Preserve the MP4 for edit lists, AAC priming and padding, and descriptive metadata. This path does not guarantee sample-accurate trimming or station compliance. Fragmented inputs, live output and a WebAssembly build remain outside this check.

## Repeat the local check

From the VideoBench root run

```sh
python3 -IB tools/transport-remux/smoke.py
```

The check uses Node, Clang and the installed FFmpeg with libx264 and libx265. It uses the 9.0.1 tools and libraries under `/opt/homebrew/opt/ffmpeg`. It builds a temporary library, generates two-second clips and removes all test artifacts. VideoBench’s `createPacketMeter` reads every output in 4 KiB chunks and checks the program map, packet counts and errors. FFprobe checks service metadata, PIDs and packet timing. The check also reads PCR values, compares decoded video bytes and compares AAC packets after ADTS framing.

The multi-track checks use distinct tones at 48, 44.1 and 32 kHz with English, Spanish and French tags. One track starts late. The test checks each track by PID with video between audio tracks and with both audio tracks before video. It verifies packet counts, language, sample rate and a common timestamp shift across all tracks.

The test cancels single- and three-audio-track jobs before input, on the first read, after partial output and after the final flush. A retry in the same buffer must produce byte-identical output. An interrupted read and a deliberately truncated input can print parser warnings. A sentinel guards the end of every destination, including zero and one-byte capacities. The last checks force a one-byte output shortfall during the final flush.

## Run the optional browser export locally

Use the pinned FFmpeg 9.0.1 source archive, WASI SDK 27.0, Python 3.11 or later, Node and Make. The browser tests also use the same Playwright and FFmpeg tools as the other player checks. Choose an empty output directory outside the checkout. Set `WASI_SDK_PATH`, `FF_ARCHIVE` and `OUT` to the SDK directory, source archive and output directory, respectively.

```sh
python3 -IB tools/transport-remux/build_wasm.py --archive "$FF_ARCHIVE" --out "$OUT/transport.wasm"
node tests/ui/transport-reactor.cjs "$OUT/transport.wasm"
node tests/transport/audio-config.mjs
node tests/ui/advanced-browser-ts.cjs "$OUT/transport.wasm"
VIDEOBENCH_TS_AUDIO_HZ=44100 node tests/ui/advanced-browser-ts.cjs "$OUT/transport.wasm"
VIDEOBENCH_WEBKIT=1 node tests/ui/advanced-browser-ts.cjs "$OUT/transport.wasm"
python3 -B tools/serve.py --port 0 --transport-wasm "$OUT/transport.wasm" --open
```

The server checks the module length and SHA-256. The worker checks the digest again and rejects host imports. The ordinary server leaves the feature off. Distribute the module with the corresponding source, notices and rebuild materials. Keep experimental replacements local.

1. Open a short BT.709 SDR H.264 MP4 with one AAC-LC track on A. For AVC headers the player can inspect, it flags missing or incompatible color descriptions before encoding. Choose **ENC**, then **Advanced settings**.
2. Select **MPEG-TS · H.264 · 1080p · AAC**. Keep source timing and the default service and PID values. The local path copies compatible mono or stereo AAC at 32, 44.1 or 48 kHz. Look for the source rate and channel layout beside the action. For example, a 44.1 kHz stereo track stays at 44.1 kHz even when the separate FFmpeg recipe shows 48 kHz. Changing that recipe rate requires FFmpeg. Choose **No audio** to deliberately omit sound.
3. Choose **Encode MPEG-TS → B** or **Replace B with MPEG-TS**. The browser creates an intermediate MP4 of up to 32 MiB. A separate worker packages the TS with a 48 MiB output limit and 30-second timeout. The reader checks service 101, PMT 4096, PCR and H.264 video PID 256, plus AAC PID 257 when requested. Each audio packet size and its unframed payload must agree with the intended AAC copy before B changes. The player also decodes the first three pictures from the same TS without starting playback. Failure or cancellation leaves the previous B in place. This startup check cannot detect damage later in the clip.
4. Choose **Save TS** before closing. Open the MPEG-TS analyzer to inspect those same bytes on B. Keep A for original edit timing, separate captions and metadata. The new service name is VideoBench. A temporary loopback port has its own browser storage.

The UI check uses a generated two-second 1080p recording. FFprobe checks the downloaded program, language, packet timestamps and sample rate. FFmpeg checks distinct left and right tones in the file and in the player's muted audio input. The test compares B with the exact download, checks A is intact and verifies that pausing detaches the monitor.

- Set `VIDEOBENCH_TS_AUDIO_HZ=44100` or `32000` to verify the HLS ZIP too. The test checks each segment against the actual video keyframes and rejoins the parts in order. A GOP setting limits the distance between keyframes. Extra keyframes can produce more segments.
- At 32 kHz, a fresh page opens the downloaded file through **MPEG-TS → Scan A** and encodes it back to H.264 MP4. The AAC must stay intact. A separate copy with a rate change in AAC packet 33 must fail without a silent output or replacement of B.
- Try `VIDEOBENCH_TS_INPUT=avc-mov` for an English QuickTime track or `VIDEOBENCH_TS_INPUT=hevc-mov` for a Spanish HEVC Main source. Both cases target H.264 video on B. Check the language beside the action before replacing B. The player compares the advertised TS language with the copied track and refuses a change.

The reader accepts packed three-letter codes and [QuickTime numeric language IDs](https://developer.apple.com/standards/qtff-2001.pdf#page=197) 0 through 13 when both [QuickTime brand declarations](https://developer.apple.com/documentation/quicktime-file-format/file_type_compatibility_atom) and the audio media handler agree. Extended labels, ambiguous numeric values and unrecognized IDs remain unspecified. A language label describes the track metadata. It does not establish the spoken content or track role.

### Save a local HLS preview

The local server with the writer enabled also offers **Save HLS ZIP** beside **Save TS**. Start with the MPEG-TS preset above. The browser splits the completed recording at checked H.264 key pictures without encoding again. Deck B keeps the complete transport stream. A short recording may produce only one segment. The exporter accepts up to 256 segments and refuses an unsafe cut. You can still keep the original TS.

Extract the ZIP and keep `index.m3u8` and the numbered TS files together. To inspect the complete recording later, keep a separate **Save TS** copy. Open **MPEG-TS → Scan B** and choose that .ts file. This export provides one local video-on-demand rendition. It does not publish to a streaming service. Movie audio trims are omitted, so extra audio may appear at the beginning or end. Keep the original for precise cuts.

An Apple wrapper with the on-device encoder needs its own opt-in for local HLS ZIP downloads. The browser trial flag alone never enables ZIP export in that wrapper. A staged Apple build also needs support for that exact download in its native handler.

The lower-level reactor accepts other inputs for separate tests. This preview covers one H.264 service with zero or one compatible AAC track. HEVC output, continuous input, multiple programs, fragmented MP4 segments and adaptive ladders are outside this browser path.

### Check the source kit before packaging

With a verified local module and an empty output path, run the following from the repository root.

```sh
python3 -IB tools/transport-remux/source_kit.py "$OUT/transport.wasm" "$OUT/transport-source.zip"
```

Extract the ZIP in a clean directory and follow [REBUILD.md](REBUILD.md). Confirm that the rebuilt module has the recorded digest and passes the generated-media test before considering distribution. Preserve the original MP4. A 2.002 s video with 2.000 s of 48 kHz audio can expose 96 more decoded samples at the end after transport, even when the first sound starts at the same sample. Check onset separately from decoded length when assessing timing.
