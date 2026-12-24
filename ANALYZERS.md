# GroovyVideoBench · Choose your measurements

**Fueled by Groovy Super Intelligence (GSI 🇺🇸)**

Start in **Report**. If you see a picture glitch, note its time and inspect the surrounding frames. For a broadcast or streaming recording, compare that interval with the program clock and packet errors in **MPEG-TS**. A timing coincidence alone cannot establish the cause.

In **Report → GSI 🇺🇸 → Explain results**, inspect the matched preview pair with the largest RGB difference. The report keeps both clocks, hash distance and unpaired counts visible. A suitable capture offers a [two-bitrate experiment](EXPERIMENTS.md#test-two-bitrates). Check or change the rates and save the proposal with the clips in [TapeDeck](https://ensomnia.net/lab/videobench/#shelf). A gap alone cannot tell you what caused a picture problem.

## Set up your checks

Choose a recorded `.ts` on either deck. **Transport stream**, **Audio and A/V drift** and **GSI 🇺🇸 · TS error patterns** start enabled. An explicit change, including an applied suggestion, takes precedence for the rest of this session. Removing the last recording restores untouched defaults.

**MPEG-TS → VMAF** is optional. Check **VMAF after program selection** before loading the second file in the browser. On Mac, load both compatible recordings with **Choose file** and check **VMAF after Compare**. For an existing pair choose **Run VMAF** in MPEG-TS at any time after analysis. Scoring reads the full local files and requires one supported video track in each. A converted Mac preview cannot stand in for the original.

Browser multiplex selections contain video only. Audio needs a playable soundtrack. Audio runs after Inspect or Compare on playable decks. The Mac **Scan A** and **Scan B** buttons inspect packets only. Use the deck pickers for audio or quality. URL inputs never start these offline passes.

Open **Analyzers**. Try “check audio sync and packet errors, skip VMAF”. Choose **Suggest settings**, read the four switches, then choose **Apply** or set them yourself. This first guide recognizes keywords locally. It never sends instructions to an encoder, a social account or a remote model. Check the proposed switches before applying them.

| Switch | What it reads | When it works |
| --- | --- | --- |
| Transport stream | Original packets, program tables and clocks | On by default for TS recordings. Uncheck to cancel or skip a scan. **Scan A** and **Scan B** still work. |
| Audio and A/V drift | Available rendered soundtracks | On for TS recordings after Inspect or Compare on local files. Each track can take its playing time. Use **Audio** to cancel. Drift requires matching pictures and distinct shared sound. |
| VMAF | Matched pictures from two completed local files | Optional after Compare or a browser TS scan. The [scoring profile](NATIVE-VMAF.md) applies to the full files. No live VMAF. |
| GSI 🇺🇸 transport hints | Error counts by position in the recording | On for TS recordings. A [small model](tools/transport-ai/README.md) can flag clustered, recurring or distributed errors. It cannot diagnose the network. |

The **Report** links to the available readings. Select **What should I check?** for plain-language notes. With two or more observations, an optional installed browser language model can suggest which one to read first. Only an existing note can be selected. No language model is downloaded. The standard order remains available on every supported browser. [Compare local selectors](tools/transport-ai/explain/README.md) on generated questions.

## Choose a transport program

1. Choose a local .ts on A or B. For a single-program TS (SPTS) with one video, the browser selects that picture. For multiple programs (MPTS) or multiple videos, choose the program and video packet identifier (PID) beneath each tape. Program and PID numbers can differ across recordings. Select corresponding pictures for a meaningful comparison.
2. Choose **Inspect** for one deck, **Inspect separately** for unrelated material or **Compare clips** for alignment, scopes, timing and playback. The graph selectors in **MPEG-TS** inspect the original packet stream independently. Changing the video on a tape clears the old comparison and score.
3. Choose **VMAF** for a separate offline quality pass. Deck cues apply to the preview. Scoring reads the full selected video. It excludes unmatched pictures. The [scoring limits](NATIVE-VMAF.md) still apply.

Browser previews support compatible progressive SDR video, up to 256 MiB per input and 4,096 decoded pictures within five minutes. They use decoder timestamps relative to the first decoded frame. The final picture duration is estimated. A preview may assume limited BT.709 for missing tags. VMAF requires independent color validation. Interlaced sources need field preparation before progressive scoring. On Mac use **Choose file** for program selection and playable audio when supported.

The browser retains the complete recording for analysis. For a multiplex or a partial packet boundary it builds a local video-only decoder copy with a one-program map. The deck shows skipped leading video packets, excluded boundary bytes and substitutions of isolated empty AVC bar-data messages with equal-length filler. Never use this copy as a preserved transport recording. The source remains unchanged. An incomplete selected packet, damaged video continuity, unstable tables, scrambling or an unsupported decoder can stop the picture pass. Video-only copies have no soundtrack or A/V drift measurement. Digests and saved scores use the selected file, so reopen the same program on both decks. Keep the original capture separately.

Run the generated [selector and clock check](tests/ts-video.mjs) with `node tests/ts-video.mjs` and the [browser comparison](tests/ui/ts-video.cjs) with `node tests/ui/ts-video.cjs` and the UI test prerequisites.

## Local model setup

Open **Analyzers → Set up a local model**, or **Report → GSI 🇺🇸 → Set up a model**. Measured notes, picture checks and the small bundled TS classifier are ready without a language model. Text assistance can place one existing observation first. It cannot change a score, edit a tape or run an experiment.

* A browser with the [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) checks text and image support separately. Choose **Download** only if offered. The browser manages the download and storage. It can require several GB. Then select **Local language model** and **Explain results**. The optional image check appears when inspecting a gap.
* On an eligible Mac running macOS 26, the desktop app checks the [Apple on-device text model](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel). If needed, enable Apple Intelligence in System Settings and check again after setup. Only predefined observation categories enter that model. Mac image comparisons use local measurements.
* If the current phone or browser does not expose an eligible model, use **Measured notes**. Installing another app does not expose its model to a web page.

## Inspect gap pictures

1. Compare two files. With **Show gaps** enabled, select **Next gap** in Report or an unpaired sample in Cadence. The monitor shows a single available picture full screen. If both decks have unpaired pictures, the wipe walks them in order. Their relative timing inside the gap is unknown.
2. Open **Report → GSI 🇺🇸 → Inspect gap pictures**. The player pauses at the selected sample or moves to the next gap. Each row shows one deck. The outer pictures are the nearest verified pairs on either side. A missing boundary or unavailable sample stays labeled. The time change is the B minus A offset after the gap minus the offset before it.
3. On each deck separately, the player divides the preview into nine regions. It reports the largest regional mean absolute change in preview luma, on a 0–255 scale, between the selected picture and each available boundary. The inputs are scaled RGB previews, using weights 0.2126, 0.7152 and 0.0722. Inspect the originals for detail, especially through large gaps. Identical previews can be a still scene. A timing shift can reflect editing or different frame rates. Neither proves packet loss.
4. **Ask local vision model** is optional. Where an installed [multimodal browser model](https://developer.chrome.com/docs/ai/prompt-api) is available, it receives a single 720 × 352 grid with up to six preview pictures and a fixed request. It can suggest checking motion, a cut, an overlay, a repeat or a brightness change, or express uncertainty. The player only displays predefined messages. No filenames, external requests, downloads or model-generated commands. Moving away clears this review. No model is required for the pixel measurements.

These checks never turn unpaired samples into matches or change VMAF. The [image controls](tests/gap-vision.mjs) use synthetic pictures. The [UI check](tests/ui/gap-vision.cjs) decodes generated clips and simulates the optional model interface. It checks request handling and fallback, without measuring a model's diagnostic accuracy.

## Inspect a recording

1. Choose **MPEG-TS**. Select a program and inspect the PAT, PMT, PCR and elementary PIDs. Select a PID to graph its share of packets. Continuity counter errors (CC) and transport error indicators (TEI) cover the recording. The displayed bitrate uses the identified uninterrupted PCR interval. Missing timestamps mean no measured rate.
2. In the Mac app, use **Choose file** to decode a compatible TS and inspect the pictures. A browser packet scan by itself has no decoded pictures. On decoded recordings go to **Picture → Filmstrip**. Each 10-second window uses a retained sample with its actual time. Empty windows are skipped. Only six thumbnails per deck are drawn at once.
3. Check the pictures surrounding a scene cue. Sampled changes can suggest a cut or a flash. A missing match alone cannot establish an edit or a commercial. The signals CSV includes the cue. These observations never change the accepted pairs.

## Review markers

In **Picture**, open **Review markers** after Inspect or Compare. Choose a type, then **Previous** or **Next**. Use **Show start** and **Show end** to check the flagged pictures. **Earlier shot** jumps back to the first occurrence of a possible repeat. With no partner, a picture appears inside the review panel and the comparison monitor stays on its last pair. If there are no markers the panel stays out of the way.

**Save all markers** downloads a CSV for the current view. It includes all types even when filtered. Times are the first and last sampled timestamps, in microseconds. The other deck’s endpoint is blank when unmatched. Times between endpoints may include further gaps. Inspecting one deck exports only that deck. The separate Signals CSV keeps the existing stricter, continuous paired cut and flash cues.

| Marker | Evidence to check |
| --- | --- |
| Cut or flash | A large change between stable previews, or a bright sample that returns to a similar picture. A different picture that quickly returns without that flash is a brief change. |
| Possible repeat | Two moving shots on the same deck with the same sample count and three matching fingerprint anchors. Every retained picture must agree within six hash bits and eight mean RGB codes. Relative times must agree within 2 ms. Only shots of 3–300 samples spanning at most 10 seconds qualify. |
| Possible break | At least two near-black samples on each side of a section lasting at least one second with an internal cut. An intentional transition or montage can also qualify. |
| Sampling gap or unpaired | An irregular interval, interrupted capture or preview geometry change resets the scene history. A missing match alone leaves the source pictures available. |

These estimates use scaled samples. Skipped pictures, re-encoding and different timing can hide real changes. A candidate does not establish an advertisement or a dropped frame. The markers never change scoring or edit a tape.

The [generated controls](tests/quality/scene-review.mjs) find one moving repeat per deck even with missing partners, reject a held image and a changed interior picture, and keep gaps from creating a spurious break. The [player check](tests/ui/scene-markers.cjs) covers seeking, unpaired previews and the CSV.

## Capture a bounded sample

**Beta 15.1 development** · The native receiver reports [arrival timing in 250 ms windows](tools/transport-iat/README.md#inspect-the-arrival-timeline) alongside packet and error counts. The timing comes from the socket at capture. Keep the report with the sample to preserve that evidence.

Use the native [UDP multicast and RTP sampler](tools/transport-iat/README.md) or [HLS, RTSP and SRT helper](tools/live-sample/README.md). Select the resulting recording for analysis. These are opt-in command-line tools. The hosted page cannot join a multicast group or capture an interface.

Inter-arrival time (IAT) is measured once per received datagram per flow. Socket timestamps include scheduling delays. PCR spacing tracks the coded clock inside the transport stream. Bytes read from a plain TS file do not reconstruct network timing. The [Rust capture probe](https://github.com/groovybits/rscap) is a reference for the planned capture-time adapter. No pcap listener starts with the bench.

## Reproduce the controls

Run the following from a checkout with the browser test dependencies and FFmpeg available.

```sh
node tests/packet-meter.mjs
node tests/quality/scene-review.mjs
node tests/ui/scene-markers.cjs
node tests/quality/transport-ai.mjs
node tests/ui/packet-meter.cjs
node tests/ui/vmaf-after-compare.cjs
node tests/ui/analyzers.cjs
node tests/ui/recorded-ts.cjs
```

The browser uses WebGPU if available, with WebAssembly on the CPU as the fallback. The separate Candle tool supports CPU, optional Metal and an unverified CUDA build option. The tests use generated data. They check behavior and numerical agreement. They cannot establish real-world model accuracy or guarantee a particular device will accelerate inference.
