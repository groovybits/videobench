# Perception Studio · Release roadmap

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Downloads](https://ensomnia.net/lab/downloads/) · [Install](INSTALL.md) · [Manuals](https://ensomnia.net/lab/manuals/) · [Support](SUPPORT.md) · [App Store status](https://ensomnia.net/lab/downloads/#apple-store)

[Current builds](#available-now) · [Encoding and delivery](#encoding-and-delivery) · [2.1 through 2.9](#after-20) · [Four workflows for 3.0](#four-workflows-for-30) · [Release history](#release-history-and-superseded-plans)

## Available now

The [1.8.34 source](RELEASE-NOTES.md) extends verified picture order to [AV1 Main MP4](PLAYER.md#browser-av1) conversions from A to B on compatible browsers. Standalone Mac builds can save a complete transport stream and use an eligible AV1 MP4 original for folder delivery from B. [Numeric H.264 targets](PLAYER.md#full-file) remain available with the optional full-file writer. Web, TestFlight and installed apps update separately.

- **[Web player](https://ensomnia.net/lab/videobench/)** runs in the browser, including on Windows and Android. [Install a shortcut](INSTALL.md#install-the-web-app) or open the player directly.
- **Direct Mac download 1.8.30 (35.0)** includes desktop tools for live inputs and local encoding. [Install the signed disk image](INSTALL.md#install-videobench-on-a-mac).
- The **[latest published suite](https://github.com/groovybits/videobench/releases/latest)** includes the player and Linux container. See [release notes](RELEASE-NOTES.md), the [release manifest](suite.json) for component versions and the [release checks](RELEASE.md#repeat-the-tests) for verification steps.
- **Internal TestFlight 1.8.33 (68)** is available to existing testers on [iPhone and iPad](INSTALL.md#get-the-iphone-or-ipad-app) and [Mac Catalyst](INSTALL.md#test-the-mac-app-with-testflight). [See the Apple app guide](desktop/ios/README.md).

## In progress and next

**2.0 brings encoding and local AI together.** Start with a recording on either deck, change an available setting and inspect the actual new take. Keep the earlier take and the source. The eight outputs below need a usable route each. The [format guide](https://ensomnia.net/lab/formats/) lists which ones depend on the browser or standalone Mac tools.

[Open the web player](https://ensomnia.net/lab/videobench/) to try Candle in desktop Chrome. In this source revision, **LLM AI → Models** offers an opt-in local model for questions about one reading or a compact whole report, plus optional automatic summaries. [Try the 297-packet example](PLAYER.md) and check any interpretation against the scan. The original separate preview only suggests one of two checks.

**Later goal for 2.7** · Ask for a bitrate ladder in ordinary language. The assistant should clarify missing playback and delivery constraints and propose editable renditions with storage estimates. After you confirm, the encoder should run supported recipes and verify the saved results. This is a plan. Today the model can explain readings only.

In the [standalone Mac app](desktop/macos/README.md#save-a-large-file-and-inspect-it-on-b), use local FFmpeg to save a file from A to disk and inspect it on B. Internal TestFlight, the web player and the direct Mac download advance independently.

## Encoding and delivery

The goal is to encode a recording, reopen the saved file and verify its picture, sound, timing, tracks and metadata. Keep the source and earlier takes intact. These are proposed groups of changes. A patch can combine several items. [Use the current controls](ENCODER-PLAN.md#delivery-editor) or [check published releases](https://github.com/groovybits/videobench/releases).

**How updates reach you.** Web patches can ship independently as soon as they pass their checks. We release ready changes immediately and aim to keep the standalone Mac app and internal TestFlight on iPhone, iPad and Mac Catalyst current daily. We skip unchanged builds. Public App Store submissions follow a separate review process.

**Two goals run in parallel.** Browser player 1.8.25 adds preview and scoring for eligible local A → B H.264 MP4 frame rate conversions. The broader H.264 controls and the 1.8.32 checks across all eight outputs continue together. The aim is to offer frame size, frame rate, profile, level, color conversion and encoder tuning wherever the chosen encoder supports them. Show unavailable options and explain why. Check the saved pixels as well as the color tags.

| Proposed version | What the operator should be able to do | Check before shipping |
| --- | --- | --- |
| 1.8.25 follow-up | Extend H.264 controls on both decks. Once the file passes inspection, select it as a new take on B without a save prompt. | Reopen the previous take and the new one. Cancel a job without losing either deck. |
| 1.8.26 follow-up | Use MP4 and MOV camera recordings. | Check portrait orientation, pixel shape, audio and duration in the saved file. |
| 1.8.27 | Record until **Stop** or the safe space reserve. Develop native iPhone, native iPad, mobile Safari, desktop web and desktop app recording in parallel. | Test a manual stop and a low-space stop. Reopen rolling parts as one tape when recording spans files. Check conversion and preview limits separately. |
| 1.8.28–30 | Deliver HEVC in MP4, TS and fragmented MP4 HLS, MPEG-2 video in TS, and AV1 in MP4 on supported devices. | Inspect the saved streams and decode them again. Report unsupported playback and analysis separately. |
| 1.8.31 | Choose a program and audio track. | Verify the selected language and channels. Warn about lost tracks before encoding. |
| 1.8.32 | Check the controls across all eight targets, including bitrate, buffer, keyframes and field order. | Reopen each output and compare actual settings with the request. Report unsupported options by device. |
| 1.8.33–35 | Save a broadcast service and a single HLS rendition on supported routes. | Inspect the saved program, timing and sound. Decode the playlist and its parts. |
| 1.8.36–37 | Keep working settings available from either deck and show what the device supports. | Confirm the intended file is selected. Explain unavailable actions before encoding. |
| 1.9.x | Recover interrupted takes and ask about their measurements with opt-in local Candle. | Reopen the saved media. Keep measured answers visible and cancel model work when the operator starts an encode or recording. |
| 2.0.0 | Deliver the eight core outputs across supported platforms and make local AI available in the player. | Check each working route using the actual saved result. Document platform limits and known omissions. |

**Recording to storage is a 1.8.27 goal.** Let the operator choose a writable file or directory where supported. Distinguish app storage and quota-limited browser storage. Show actual OS restrictions, quota, suspension and eviction risks before recording. Write incrementally with bounded memory and no app cap on total time, pictures or bytes. A rolling tuner sample retains only a recent window.

For each route, verify sound and picture across earlier limits and file boundaries. Simulate low space and reopen after an interruption. Keep finite conversion tests separate from capture, including a 30-minute 1080p30 file with 54,000 pictures. Mark unverified or blocked routes explicitly. Stop extending each route once these checks pass.

The eight targets are H.264 in MP4, TS and HLS with TS segments, HEVC in MP4, TS and HLS with fragmented MP4 segments, MPEG-2 video in TS and AV1 in MP4. A local FFmpeg command, a folder export and a playable take on B are separate capabilities.

## After 2.0

Further work includes adaptive HLS ladders, portable reviews, embedded caption repair, wider device coverage and deeper optimization. Rate conversion can change or omit embedded captions. Retain the original if you need them.

| Proposed version | Goal | Example check |
| --- | --- | --- |
| 2.1 | Tape Sets and reusable analysis | Reopen a source with its takes, results and notes. Mark results stale when the source changes. |
| 2.2 | Transport measurements | Inspect individual PIDs, bitrates and clocks. Distinguish an observed zero from a missing interval. |
| 2.3 | Broadcast metadata | Trace a service event to its time, affected program and source packets. |
| 2.4 | HLS analysis | Compare declared bandwidth with measured segments and locate gaps or switching faults. |
| 2.5 | Content and quality analysis | Choose scenes that represent the full recording and document coverage. |
| 2.6 | Reproducible compression studies | Repeat a study with the same source, recipes and tool versions. |
| 2.7 | Bitrate ladders | Encode the full program and compare each rendition with a baseline. |
| 2.8 | Editing and production | Inspect captions, graphics, sound and privacy edits in the delivered file. |
| 2.9 | Reliability and beta testing | Recover a long study after interruption and check every saved version. |

## Four workflows for 3.0

1. **Broadcast.** Find clock, audio and metadata faults in a recording with several programs. Report the affected services and times.
2. **Streaming.** Locate a missing segment, incorrect bandwidth declarations and a switching fault. Verify the corrected HLS package.
3. **Compression.** Use representative scenes to choose a bitrate ladder. Encode the whole program and independently compare the results with the original settings.
4. **Production.** Export a branded, captioned program with a privacy edit. Reopen its Tape Set, correct the edit and keep every previous rendition.

Each demonstration needs repeatable material, inspected outputs, performance results, documentation and distribution checks. [Later production ideas](#live-production-and-distribution) remain exploratory.

## Player changes by version

### 1.8.34 · Review an AV1 MP4 on B

- **See which pictures were kept.** For an eligible AV1 Main MP4 encoded from A to B, paired playback, stepping and VMAF use the first verified output for each retained source picture. **Encoder order** lists repeats and skips separately.
- **Check the fit.** When the encoder can verify where it put the picture, preview and scoring use that area. **Save AV1 MP4** keeps the whole frame, including the bars.

### 1.8.33 · Review an HEVC Main MP4 on B

- **Compare the pictures you encoded.** On a compatible browser, encode a complete H.264 MP4 from A to B as HEVC Main MP4. Look for **Encoder order**. When the player verifies both picture clocks and the saved file, paired playback, stepping and VMAF use the first output for each retained source picture. Repeated outputs and skipped inputs appear separately.
- **Check the active picture.** When the browser encoder records the exact fit, preview and scoring compare the picture inside the bars. This also applies at **Source** frame rate. The saved MP4 keeps the full frame.

### 1.8.32 · Compare H.264 pictures in MP4 and MPEG-TS

- **Check a rate change on B.** After a local H.264 browser encode from A to B, look for **Encoder order**. When the player verifies the submitted pictures and both clips’ timestamps, paired playback, stepping and VMAF use the first output for each retained source picture. The report counts repeated outputs and skipped inputs separately.
- **Compare the picture inside the bars.** When this encoder records the exact fit, preview and scoring use the same picture area. This also works with **Source** or an explicitly unchanged frame rate. The saved MP4 or TS keeps its full frame and bars.

### 1.8.31 · Check browser answers and use the original recording on Mac

If a browser suggestion is missing, read the measurements and check the reason shown. Standalone Mac builds distinguish a playback copy from the original for TS downloads and AV1 folder delivery. [Check the output](PLAYER.md#check-the-output).

### 1.8.30 · Check the soundtrack in a saved movie or a transport stream

For a silent MPEG-TS picture, check the declared audio type and PID. For a Mac MP4, check the selected audio language in the saved movie. [See the controls](PLAYER.md#check-the-output).

### 1.8.29 · Check selected sound before Mac delivery and read the saved HEVC level

The standalone editor changes apply to builds made from this source. Installed Mac apps and TestFlight update separately. Browser HEVC still requires a compatible encoder and a confirmed color format. Inspect the actual output before delivery. [See the controls](PLAYER.md#check-the-output).

### 1.8.28 · Enter a target bitrate for full-file H.264

- **Choose the video rate on A or B.** On the web, open **ENC → Custom fps · 720p or 1080p → Full file** for a compatible H.264 MP4 with AAC. Under **Video target**, choose **Custom · kb/s** and enter a whole number from 3000 through 12000. Press Enter or leave the settings area to review it. The four presets are still available.
- **Check the result.** For example, 5275 requests 5.275 Mb/s of video. The browser may produce a different average. Compare **Encoded H.264 avg** with **TS file avg**, which also includes sound and transport overhead.
- **Keep the take.** Select the B option before encoding to keep an eligible result alongside the previous version. Save the TS or download the same recording as an HLS ZIP.

### 1.8.27 · Set the picture rate and check the finished broadcast file

- **Choose the output on either deck.** For a compatible 1080p H.264 MP4 with AAC, use **ENC → Custom fps · 720p or 1080p → Full file**. Choose the frame size, frame rate, H.264 profile, maximum level, video target and keyframe spacing. The player checks each combination.
- **Read three different rates.** Compare your target with the average encoded H.264 rate and the complete TS file average, including audio and packet overhead. A constant video rate request can still vary by browser and scene.
- **Keep a version on B.** The custom path can select a verified TS up to 256 MiB on B when storage and playback allow. Above 96 MiB it needs space for a recovery copy. The original-rate path still loads up to 96 MiB. Use **Save TS** for a separate copy or **Save HLS ZIP** for a local playlist and segments.

### 1.8.26 · Download the current take from either deck

- **Find the file after closing ENC.** Choose a take on A or B. Select its picture size and frame rate, check the filename in Stream info, then choose **Download** beside **Done**. This works after reopening a tape that still has the complete clip.
- **Keep every track.** The browser saves the existing file without encoding it again. An MPEG-TS download includes every program and audio track. Check them before sharing.
- **Know which copy you have.** Stream info identifies the original AV1 file when it is available behind an H.264 playback copy. When only a preview or playlist excerpt is available, the panel explains how to find the complete recording.
- **See the first report at a glance.** On wide, shallow screens, the report shortcuts share a row. Expand the findings to read the details.

### 1.8.25 · Compare an H.264 copy after a frame rate change

- **Play both pictures together.** In the Browser editor, change the frame rate of a short H.264 MP4 from A to B. When the player verifies the encoder’s picture order against both clips, A/B playback and the step keys use that order.
- **See what counted.** The preview and VMAF use the first copy of each retained picture. The report lists repeated outputs and skipped inputs separately. Use Gaps to inspect them.
- **Return to a take.** Switch B to an earlier take and back on the same working tape. Keep the original on A. A fresh file selection requires a fresh check.

### 1.8.24 · Check more AV1 recordings in the browser

[Desktop controls and report](docs/monitor-decks.png) · [Phone controls](docs/monitor-phone.png) · [H.264 encoder settings](docs/encode-options.png)

The [browser reader](NATIVE-VMAF.md) accepts additional AV1 MP4 picture layouts and explains conflicting headers. The next checks follow each saved file through playback, analysis and report reopening on each supported platform. Track browser and standalone Mac results separately.

### 1.8.23 · Resume a local inspection and check an AV1 recording

Automatic local analysis can resume after you change tabs. [Time entry and playback](PLAYER.md) and [15 more diagnostic tapes](DEMO.md) help repeat an inspection. The [browser quality reader](NATIVE-VMAF.md) accepts compatible AV1 Main MP4 files from this player. Keep testing each path through export, reopening the saved file and checking a report. Track limitations separately for each device and codec.

### 1.8.22 · Change the frame rate of an HEVC or AV1 MP4 copy

The browser editor can [change the frame rate](PLAYER.md#browser-hevc) of an 8-bit HEVC or AV1 MP4 copy when the device supports it. [All four deck directions](tests/ui/advanced-directions.cjs) have a generated test. The [saved-file check](tests/ui/graph-scene-sections.cjs) reopens a three-second copy at 24 fps to check the cuts at one and two seconds. [Full file](PLAYER.md#full-file) keeps source timing for TS and HLS.

### 1.8.21 · Inspect a finished recording on B

On the original-rate route, choose **To B** and enable [Full file delivery to B](PLAYER.md#full-file) to keep a verified TS up to 96 MiB as the selected version. Larger outputs and HLS ZIPs stay available to save. This route retains the source frame rate. The shorter H.264 route supports a constant video bitrate request on compatible browsers. Use [Graphs](PLAYER.md#see-scenes-on-a-graph) to read each measured section. The [saved-file test](tests/ui/graph-scene-sections.cjs) reopens a 24 fps encode and checks the two expected cuts.

### 1.8.20 · H.264 controls on either deck

In the browser, **ENC** opens **Advanced settings** on A and B. Set the destination, then [change Output fps](PLAYER.md#re-encode-h264-at-a-different-frame-rate), frame size, bitrate, profile, keyframe interval or audio. The [four-direction test](tests/ui/advanced-directions.cjs) checks replacement and cancellation with distinct pictures and sound. The [frame-rate test](tests/ui/record-rate.cjs) checks timing. External commands stay separate. **Stats** moves beside **Settings** on the picture and the monitor controls have stronger contrast on Light Silver.

### 1.8.19 · One Play key and a simpler tape picker

The first file appears by name in the deck menu. Keep it on the working tape from that menu. Keep [the two tape decks](PLAYER.md#start-at-the-decks) in place. Each has its own Play, ENC and Eject keys. Both ENC keys start with B as the destination. Supported clips start analysis on load unless you switch it off. Main Play resumes the picture you chose. Select **A/B** for a split screen or **Δ×8** for the difference view. The speed menu is beside Play. The rightmost key ejects both tapes. Use the gear on the picture for settings.

The [two speaker keys](PLAYER.md#choose-a-start-for-each-deck) show their mute states independently. Tap a speaker to listen and tap it again to mute. **Allow both speakers** is optional on a shared timeline. Check switching, scrubbing, replacing a tape during playback, and leaving full screen on each supported platform. Keep the current app downloads until their own checks pass.

### Next · Encoding on this device

See [encoding and delivery](#encoding-and-delivery). Check reading, encoding, packaging, inspection and playback separately. VVC remains experimental.

Review rights to apps, artwork, guides and third-party codecs before distribution. The [current licensing terms](README.md) remain in effect. Sending media to a paired computer or container requires explicit approval.

### 1.8.18 · Save a whole recording

[Full file](PLAYER.md#full-file) writes H.264 and AAC to MPEG-TS and packages the same recording for local HLS. Both tapes stay available. The [Mac source build](desktop/macos/README.md#keep-part-of-a-recording) can finish a partial MP4 on request. Next, extend disk-backed jobs to more Apple devices and input layouts. Check storage, cancellation and the saved picture and sound independently on each platform.

### 1.8.17 · Tape controls and saved results

[Choose ENC or Analyze on either tape](PLAYER.md#try-your-first-comparison). Use Compare A/B under the picture for a joint report. In a standalone Mac build from this source, [save a large file and inspect it on B](desktop/macos/README.md#save-a-large-file-and-inspect-it-on-b).

### 1.8.16 · Camera framing and pixel shape

Check the size and aspect ratio in [camera preview](PLAYER.md#compare-a-camera-recording). A 4:3 capture fits a widescreen output with bars on both sides. The player checks the declared pixel shape of eligible anamorphic H.264 inputs before encoding. The local FFmpeg queue records the fit and padding for explicit output sizes.

### 1.8.15 · Portrait video in a widescreen frame

[Encode a vertical movie to B](PLAYER.md#transport-delivery) without stretching it. The 1080p MPEG-TS preset fits the whole picture, including when a QuickTime file uses a rotation tag. The saved TS and local HLS segments keep the same framing.

### 1.8.14 · Larger local exports

The [browser transport path](PLAYER.md#transport-delivery) allows a 64 MiB temporary MP4 and 96 MiB of TS or HLS media. It warns before a large encode and keeps the reason for a failed job beside retry. Movie input, duration and frame limits remain in place. Apple app distribution is separate.

### 1.8.13 · AV1 on B in compatible browsers

[Encode AV1 locally](PLAYER.md#browser-av1) with source timing and an optional AAC track. Desktop Chrome saved and reopened a 1080p file. Desktop WebKit declined AV1 and allowed an explicit H.264 choice. Check each browser separately.

### 1.8.12 · Transport stream and HLS files

[Encode H.264 to B and download one local playlist](PLAYER.md#transport-delivery) in builds with the writer. Additional audio tracks, alternate renditions, live publication and full caption preservation remain future work.

### 1.8.11 · Browser HEVC MP4

[Try an HEVC Main copy on B](PLAYER.md#browser-hevc) with a supported browser and an eligible local MP4. The browser checks a generated picture before processing the source. Wider input support and 10-bit HEVC in the browser remain separate work.

### 1.8.10 · Recover a missing picture and read quiet tracks

When a browser reports no picture size for a local movie, [check whether ENC can make a playable copy](SUPPORT.md). [Track meters](ANALYZERS.md) separate measured silence from missing data. The chart cursor identifies the deck, time and whether it follows playback.

### 1.8.9 · Inspect files during playback

Hold each deck’s chart cursor independently to compare the same instant across Streams, Audio and Picture. [Inspect a file](ANALYZERS.md) while the picture keeps moving. The local file chooser protects both decks if the selection includes an HLS playlist or a media fragment. Use a complete TS or MP4 recording for review.

### 1.8.8 · Broadcast audio and receiver timing

On a local MPEG-TS program, [listen to one AAC track and keep another](ENCODER-PLAN.md#delivery-editor). Verify the PID and the list of omitted tracks before encoding. Check [quarter-second receiver rates](tools/transport-iat/README.md#follow-one-pid) in a saved timed report with a selected PID.

The [generated HLS round trip](tests/transport/) checks a copied and a freshly encoded H.264 stream with AAC and captions. Next, extend the checks to common broadcast recordings, verify what the player can open and surface unsupported tracks before conversion. Continuous playback and automatic track changes still need separate evidence.

### 1.8.7 · Test Tapes and media reports

[Open Test Tapes](https://ensomnia.net/lab/videobench/#test-tapes) to choose an example. The [media report viewer](https://ensomnia.net/lab/videobench/tools.html#measurements-panel) opens saved measurements. Older bookmarks still work.

### 1.8.6 · Sources and variations on one tape

The web player keeps camera takes, local sources and completed encodes together. Choose an earlier version on A or B to encode from it. [Save the set with the active decks](PLAYER.md#keep-and-compare-your-work) and reopen it in the same browser. Removing an inactive copy leaves the original and previous saves intact.

A complete direct download can become a local source after confirmation. Continuous tuner and playlist recording remain planned. [Station and creator workflows](TAPE-WORKFLOWS.md) and [media engine tests](MEDIA-ENGINE.md) describe those boundaries, including the experimental MP4 to MPEG-TS path.

### 1.8.5 · Captions, audio and live rates

- Show A and B captions together in the report and over the picture. Add a clean control, a downloadable two-program caption multiplex with missing teletext on B, and a choice of destination deck for SPTS and MPTS.
- Provide a [ten-file broadcast test pack](tests/ui/export-broadcast-signals.mjs) with captions, teletext, multi-track AAC, null packets and interlaced MPEG-2.
- Expand generated broadcast examples next with language selection, service switches and caption loss across a program break. Include expected results and distinguish intentional failures from reader errors.
- Queue VMAF by default for selected local transport programs on A and B. Keep the session switch and show progress across panels. Exclude live feeds and converted previews.
- Watch the AI activity lamp and segmented meter above the analysis tabs. A second meter in **LLM AI** follows the same request. Check automatic summaries, manual questions, cancellation, errors and reduced motion before release.
- Show the number of audio tracks and detected formats in **Report**. Keep the full list in **Stream info**.
- In the Apple encoder, preserve the duration and sample rate of supported 44.1 or 48 kHz AAC audio. Both rates are available in [TestFlight build 66](desktop/ios/README.md#try-the-on-device-encoder).
- In the Mac tuner and receiver CLI, inspect multiplex and single-PID packet and payload rates. Freeze the Mac display while reception continues, then return to the latest interval. Per-program charts remain planned.

### 1.8.4 · Encoding and the Analysis report

The web player uses **ENC** for making copies. Supported AVC High 10, High 4:2:2 and High 4:4:4 inputs take the local decoder path for 8-bit 4:2:0 output. The Analysis report separates preview coverage from full-file quality, source details and timing. Retest fullscreen return, picker latency and audio after repeat exports on each Apple platform.

### 1.8.3 · Console appearance and camera files

Choose the finish under Settings. The console artwork opens version information. [Camera exports in Apple development builds](desktop/ios/README.md) handle four standard rotations, square pixels and short audio tails. More audio rates, metadata and additional tracks remain open.

### 1.8.2 · Follow stream bitrates and audio levels

In [Streams](ANALYZERS.md#compare-bitrates), compare track rates on both tapes, follow playback and read channel levels in Audio. MP4 and MOV file charts show encoded payload over time. Available waveforms and levels depend on the audio layout and decoder.

The [Apple development build](desktop/ios/README.md#try-the-on-device-encoder) includes an optional local encoder. Generated Mac exports cover H.264 and HEVC in MP4 and MOV at 23.976, 29.97 and 59.94 fps. These Mac results do not establish iPhone camera support.

### Next · Extend the monitor to live inputs

Bring the [Streams view](https://ensomnia.net/lab/roadmap/#streams) to transport programs, individual PIDs and streaming renditions. Keep full packet rates separate from payload rates. Carry the cursor into MPEG-TS. For live inputs, retain a bounded history and allow operators to freeze the view and return to live while collection continues.

### Toward 2.0 · Media inspection and delivery

Use FFmpeg libraries to expose stream timing and metadata across inspection, conversion and delivery. Check supported formats and channels on each device. Compare measured fields with independent readers, label unavailable values and keep network transfer opt-in. Portable reviews and recovery tests follow the first encoding and Streams work.

### After 2.0 · Source to receiver

The [3.0 plan](https://ensomnia.net/lab/roadmap/#studio-3) covers quality checks at each stage, graphics, editing and reviewable processing recipes. Model-assisted placement and adaptive encoding remain experimental. See the [current roadmap](https://ensomnia.net/lab/roadmap/) for what has shipped.

<a id="future-concepts--live-production-and-distribution"></a>

### Live production and distribution

[4.0](https://ensomnia.net/lab/roadmap/#studio-4) explores playing one deck to air while recording the other, with private cueing and live meters. Score recordings offline. [5.0](https://ensomnia.net/lab/roadmap/#studio-5) explores creator channels, approved clips and scheduled delivery to stations and platforms. Both are plans.

### 1.8.1 · Web recording and analysis controls

- **Record between decks.** The browser checks and records with the same H.264 MP4 settings in either direction. [Generated QuickTime tests](PLAYER.md#what-has-been-tested) cover portrait video, variable frame intervals and compatible AAC. These results cover generated files only.
- **[Analysis length](PLAYER.md#choose-a-start-for-each-deck).** Enter seconds or timecode, choose the frame rate when using frames and correct any skipped drop-frame labels. TapeDeck reopens the duration in seconds.
- **[Questions in the iPhone browser](SUPPORT.md#where-is-the-question-box-on-iphone).** Open **LLM AI** after analysis to see the question field in **Measurements**. Choose **Writing Tools** for selected text and return to the draft when ready.

This web patch leaves the direct Mac download, TestFlight builds and App Store status unchanged.

### 1.8.0 · Reuse delivery settings

Save a named setup under **Record → Advanced settings → My presets** on the web. Load it, review the fields and start the job when ready. Check which services the export keeps. The [local queue guide](tools/VARIANT-QUEUE.md) covers recovery and HLS packaging.

### 1.7.0 · Follow an event across decks

In **Graphs**, select an audio sample on A, inspect B and return to A. Check each [stream rate](ANALYZERS.md#compare-bitrates) and read the scope of the caption service check. The [Mac app](desktop/macos/README.md#monitor-a-live-transport-stream) also logs peak interarrival times, quiet periods and recovery. Live network tuners require the standalone app.

### 1.6.0 · Explain readings and plan a test

In the web player, check [what changed](ANALYZERS.md#ask-about-a-measurement) on each deck. Read sample peaks, follow the A/V estimate to its window and change two bitrate targets to see a prediction. Before sending an optional picture review, inspect the stills and cancel to remove them. Use **Measurements** without a writer at any time.

### 1.5.0 · Reliability and on-device reports

The web player and source package include the four updates below. Browser and local Ollama summaries remain optional. With a supported writer selected, use **LLM AI 🧠 → Auto-summary**. You can inspect the [report measurements](ANALYZERS.md#check-the-report-summary) with the writer off.

In TestFlight **1.8.27 (66)**, check that Apple Intelligence automatically summarizes eligible file reports only when ready and selected. Switch it off in **Report**, then open another file and confirm the choice lasts for the session. Keep measured results available without a model. Retest camera recordings, check that replacing an encode on B restarts automatic scoring, and verify playback, audio and saved tapes after reopening the app.

### 1.4.0 · One combined release

The earlier internal TestFlight build **1.4.0 (56)** combined recording, reports and encoding in one release. [Read the changes and known issues](CHANGELOG.md#perception-studio-140--internal-testflight).

For each affected platform, run the [focused release checks](RELEASE-CHECKLIST.md#stable-app-updates) on the exact build. Repeat affected checks when the binary changes. Verify [public availability](STORE-READINESS.md) separately for each channel.

| Area | What to try | What to verify |
| --- | --- | --- |
| Recording | Record a copy from either deck. Inspect QuickTime stream details, save a tape and reopen it. | Check the destination, audio after restart, ratings, timeline and export. |
| Reports | Follow a suggested check to the affected packet or graph. Zoom and change tabs. | Confirm units, coverage and selected time. Keep measurements available if the writer is unavailable. |
| Encoding | Record an H.264 copy. For advanced delivery, export an FFmpeg command to run separately. | Verify the codec, dimensions, timing, color and audio of the output. |

<details>
<summary>Earlier patch targets and release checks from the 1.4 series</summary>

### Planned point updates

We test independent fixes in parallel and ship related changes together to the web, source and containers. Urgent fixes can ship separately. See the [current app release process](RELEASE-CHECKLIST.md#stable-app-updates).

| Target | What changes | How to check it |
| --- | --- | --- |
| 1.4.1 · Web and packages | Refresh automatic VMAF after replacing B | Replace the encode twice. Look for one new run per eligible replacement and no stale score. Check that disabling automatic scoring still works. |
| 1.4.2 · Web and packages | Handle camera recording timestamps and explain failed imports | Open a new take and a saved original. Keep both decks intact when the input cannot be encoded. |
| 1.4.3 · Web and packages | Confirm browser saves and find recent tapes | Save a rated comparison, reopen TapeDeck and choose **Recent ↓**. Load the tape and check the start times, analysis length and saved ratings in Report. |
| 1.4.4 · Web and packages | Check the [selected CSV range](PLAYER.md#export-graph-readings) and [open measurements from the report](ANALYZERS.md#check-the-report-summary) | Zoom and choose **Fit**. Check that the CSV still includes both selected endpoints. With **Auto-summary** off, open a packet finding from **Results at a glance**. Scan another file and check that the link opens the new reading. |

### Goals for later releases

Scope and timing may change as testing progresses.

- **1.9 · Portable reviews.** Let a reviewer reopen an exported report with its selected ranges, notes and settings on another device. Make clear which media the reviewer needs.

### How we’ll check each goal

These are acceptance targets. A release is available when its downloads and platform checks are verified.

| Version | What a reviewer can verify |
| --- | --- |
| 1.5.0 | Switch off automatic summaries and reopen the report. The recorded measurements stay available and no new automatic request starts. |
| 1.6.0 | Check measured and missing readings. Changing the two video rates updates a prediction. Preparing or canceling images sends no report or media. |
| 1.7.0 | Select three times across expanded charts. The cursor stays within one sample interval. Check rates per stream. An injected high interval, quiet period and return each appear once with a time. |
| 1.8.0 | Inspect all three renditions of a sample HLS export and resume an interrupted job without duplicate files. |
| 1.8.1 | Check a portrait MOV copy for orientation and sound. Save `00:00:01:12` at 24 fps and reopen it as 1.5 seconds. Switch to Writing Tools and back to a draft question. |
| Next | Export without a network connection. Verify video, audio and metadata in the output and report any omissions. |
| 1.9.0 | Reopen a review with and without included media. Confirm that expired and revoked links deny access. |
| 2.0.0 | See the [current 2.0 scope](#in-progress-and-next) for the eight outputs, recording and local Candle. |

We keep a failing example for each reproduced bug, then run it again after the fix. When progress stalls, record what would resolve the question and move to the next independent check. A blocked check stays open.

### Longer term

Explore a **station workflow** for scheduling programs and rehearsing playout privately. A future **on-demand service** could let viewers browse and play authorized recordings from the same library. Both remain proposals.

## Web player 1.1.2

Choose **REC → From → To** to make one H.264 copy. A → B is the default. Use B → A to reverse the direction. For A → A or B → B, confirm the replacement first. The source file on disk stays intact. Multiple copies and advanced delivery use A → B. Choose **PLAY** to review the result or **Analysis → VMAF** to score it.

Open the readout below a loaded tape to inspect its stream details. For a fragmented QuickTime capture the first fragment can provide an initial rate estimate. Header information alone never qualifies a picture for scoring. The **1.1.1** transport key layout stays in place.

</details>

## Release history and superseded plans

<details>
<summary>Earlier releases and proposals through 1.1.0</summary>

These notes preserve links from older releases. Use the [current roadmap](#in-progress-and-next) for active goals and [Downloads](https://ensomnia.net/lab/downloads/) for current versions.

## Road to 1.1.0

The six steps below shipped as one coordinated source release. Look for the player version on the bench and a separate version on each installer.

- **1.0.12 · Camera and local tapes.** The Mac source build preserves variable frame timing, offers a verified copy for a specific camera color conflict and separates AV1 originals from playback copies. Find a recent save under **File → Recent Local Tapes**.
- **1.0.13 · Frame matching.** Replay screening checks distant partial repeats. The [generated tests](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v1.1.0/upstream/optional/ACCURACY.md) distinguish missed, incorrect and ambiguous pairs. Very short replays can still be ambiguous.
- **1.0.14 · AI explanations.** Enable **Auto-summary** with a supported local writer. Open the breakdown for topic notes linked to the underlying readings. Close it to pause. The notes never change the scores.
- **1.0.15 · Graphs.** Inspect the longest threshold crossings first. Disconnected samples and gaps add no duration.
- **1.0.16 · Encoding.** Set transport and network identifiers, PMT PID, table version and repetition intervals. Check worker HEVC Main 10 support independently from 8-bit HEVC. TapeDeck preserves validated AV1 and hardware recipes.
- **1.0.17 · Release checks.** Test long-running player cleanup, private sharing, local worker cancellation, saved measurement integrity and restoring reviews across versions.

### Follow-up checks

- Confirm camera range with a known signal before using any corrected copy for measurement. Unverified levels stay unscored.
- Repeat the hardware checks on Intel QSV and NVIDIA. Keep the advertised formats dependent on actual encode and decode results.
- Measure short repeats on independent footage. Report uncertain occurrences separately from dropped pictures.
- Confirm native downloads and store status independently of the source release.

## Updates since 1.0.0

The [hosted player](https://ensomnia.net/lab/videobench/) shows its current version above the decks. [Open Test Tapes](https://ensomnia.net/lab/videobench/#test-tapes) to start without personal footage.

## Player roadmap · 1.0.6 through 1.0.11

The [live roadmap](https://ensomnia.net/lab/roadmap/#next) tracks player work independently of suite releases. These changes ship together in player 1.0.11. Start with [Report](ANALYZERS.md#ask-about-a-measurement), review the [measurement checks](MEASUREMENT-CHECKS.md), then compare two encodes in [Check export](EXPERIMENTS.md).

- **1.0.6 · Explain the comparison.** Read a short summary of bitrate savings, picture quality and gaps. Follow each finding to the measurements behind it.
- **1.0.7 · Ask about a reading.** Ask what changed on a particular deck or program. Keep that context for follow-up questions and see when evidence is missing.
- **1.0.8 · Inspect the scene.** Follow a graph to the pictures on both decks. Inspect a range, find sustained problems and compare variants on one scale.
- **1.0.9 · Check the measurements.** Check picture, loudness, captions and transport readings against known recordings. See the units, method, coverage and limits of each test.
- **1.0.10 · Choose the encoder.** See what this device or a worker can record, save and review. Check available software and hardware codecs before starting.
- **1.0.11 · Compare experiments.** Set a delivery goal and review a proposed test. Compare size, quality and speed on the same material, then save the evidence in TapeDeck.

### FrameAlign for FFmpeg

The separately installed [matching library](https://github.com/groovybits/framealign/tree/suite-v1.1.0/c-api) has a versioned C interface. The [optional two-input filter prototype](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v1.1.0/upstream) buffers both inputs to the end. At 1080p the current pixel limit allows 64 frames per side. It is for bounded experiments. Long-file handling, additional color formats, broader toolchain checks and a design review remain open. No proposal has been submitted upstream.

## Steps to 1.0.0

These seven updates connect the [0.9.0 suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.9.0) to [1.0.0](CHANGELOG.md#perception-studio-100).

| Version | What changed | What to try |
| --- | --- | --- |
| 0.9.1 | Choose a test tape from the keyboard. | [Follow the walkthrough](PLAYER.md#try-a-missing-frame). Move with the arrow keys, press Enter to select a signal and press Enter again to start. |
| 0.9.2 | Check both source files when reopening a shared review, even if a replacement has the same size. | [Check access to the review and its media](SHARING.md). Give each revision a new path. An earlier signed link can still open a replacement at the old path until it expires. |
| 0.9.3 | Follow a saved comparison through an upgrade, restore and rollback. | [Reopen both encodes](INSTALL.md#upgrade-the-player-and-reopen-an-experiment) and [restore a TapeDeck backup](https://github.com/groovybits/tapedeck/blob/suite-v1.0.0/docs/native-storage.md#upgrade-and-roll-back-a-library). Compare the media, recipe, ratings and report for each revision. |
| 0.9.4 | Reopen the same local library across simulator launches and export a report with the share sheet. | [Run the iPhone or iPad pilot](desktop/ios/README.md#simulator-smoke-test), load the saved tape and choose **Report → Save CSV**. |
| 0.9.5 | See whether recording can replace B, when a preview is incomplete and where tapes are saved. | [Review the recording options](https://ensomnia.net/lab/features/#record-to-b). Check the original clip before treating a preview warning as a lost frame. Open **Models** to choose an available writer. |
| 0.9.6 | The FrameAlign command line and FFmpeg’s `framealign` filter use timing and motion in both directions to review quiet sequences near confirmed matches. | [Review a completed recording](RELEASE.md#recover-pairs-in-completed-files). Check the timestamps and neighboring pictures. Uncertain pairs stay out of quality scores. |
| 0.9.7 | The release workflow checks the source files before promoting the container image. | [Verify the downloads](tools/RELEASE-SYNC.md#check-the-source-downloads). Compare the ZIP, manifest, Compose file and checksums with the reviewed Git commit. |
| **1.0.0** | Use one release manifest for all four projects. | [Choose an installation](INSTALL.md), [inspect a recording](ANALYZERS.md#follow-a-finding) and [reopen an experiment](tools/QUEUE-TAPE.md). |

## Road to 1.0.0

### First use and community at 1.0.0

Start with the [player guide](PLAYER.md#try-your-first-comparison). For a recording of your own, save the original and a copy, compare them, then reopen the saved report. If you need help, include the player version and steps to reproduce the problem. [See the contributor guide](CONTRIBUTING.md) before sharing media or logs.

### Downloads on the Labs homepage

[Downloads](https://ensomnia.net/lab/downloads/) links to the browser player, source ZIP, command-line tools, container setup and the four releases. The [signed and notarized Mac app](INSTALL.md#install-videobench-on-a-mac) is available for Intel and Apple silicon Macs running macOS 14 or later. Keep the previous app and your saved tape folders until you can reopen each comparison.

### iPhone and iPad pilot at 1.0.0

The [simulator pilot](desktop/ios/README.md#simulator-smoke-test) checked tape recovery and opening the CSV share sheet. App Review remains open for [iOS 1.0 build 51](STORE-READINESS.md). Use the [web player](https://ensomnia.net/lab/videobench/) or TestFlight if invited.

## After 1.0.0

These are proposals for future work.

- **Station playout.** Schedule programs and breaks, keep a standby feed in sync and rehearse a return to live video.
- **Broadcast and streaming.** [Use one library for both paths](#one-media-library-for-broadcast-and-streaming). Carry the selected program between MPEG-TS and adaptive HLS while checking timestamps, audio, captions and splice cues.
- **Viewer access.** Explore a searchable catalog, program guide and resume playback. Apply permissions and viewing windows to each stream.
- **Cloud encoding.** Explore [optional temporary workers](#aws-cloud-encoding) for larger batches. Keep the job limits, outputs and measurements with the experiment.
- **Review clips.** Prepare side-by-side clips and captions for review. Let the author decide when and where to share them.

## Earlier releases and plans

The sections below preserve earlier milestones and their original goals. See [current plans](#in-progress-and-next) for the next app milestones.

## Steps to 0.9.0

The [0.9.0 suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.9.0) combines these five player updates.

| VideoBench | What to try | Progress |
| --- | --- | --- |
| 0.8.1 | See whether this device can read the source and record the selected format before starting. | [Changes](CHANGELOG.md#videobench-081--perception-studio-080) |
| 0.8.2 | Compare known changes in motion, frame rate and detail using built-in test tapes. | [Changes](CHANGELOG.md#videobench-082--perception-studio-080) |
| 0.8.3 | Check the recorded file against the requested size, rate, audio and caption timing. Identify anything that could not be verified. | [Changes](CHANGELOG.md#videobench-083--perception-studio-080) |
| 0.8.4 | Review interlaced and heavily compressed pictures. Count wrong, missing and lost pairs separately and preserve real gaps. | [Changes](CHANGELOG.md#videobench-084--perception-studio-080) |
| 0.8.5 | Cancel and retry a recording. Switch encodes, reopen the right audio, captions, ratings and VMAF, and check receiver recovery. | [Changes](CHANGELOG.md#videobench-085--perception-studio-080) |

## Steps to 0.8.0

| VideoBench | Focus | Status |
| --- | --- | --- |
| 0.7.15 | Camera recordings | [Changes](CHANGELOG.md#videobench-0715--perception-studio-070) |
| 0.7.16 | Review and scoring | [Changes](CHANGELOG.md#videobench-0716--perception-studio-070) |
| 0.7.17 | Four diagnostic tapes | [Changes](CHANGELOG.md#videobench-0717--perception-studio-070) |
| 0.7.18 | Frame matching | [Changes](CHANGELOG.md#videobench-0718--perception-studio-070) |
| 0.7.19 | SRT reconnection | [Changes](CHANGELOG.md#videobench-0719--perception-studio-070) |
| 0.7.20 | Camera sound | [Changes](CHANGELOG.md#videobench-0720--perception-studio-070) |
| 0.7.21 | TapeDeck review | [Changes](CHANGELOG.md#videobench-0721--perception-studio-070) |
| 0.7.22 | Compressed pictures | [Changes](CHANGELOG.md#videobench-0722--perception-studio-070) |
| 0.7.23 | Upgrade and replay | [Changes](CHANGELOG.md#videobench-0723--perception-studio-070) |

**0.8.0** brings the fixes together across the four projects. Check camera recordings, playback, stored results, captions, sound and quality scoring on the same test tapes. Track correct frame pairs, incorrect pairs, lost matches and real gaps separately. Check sharing permissions and expiration with generated material in isolated storage.

[Follow the public plan](https://ensomnia.net/lab/roadmap/#road-to-1-0) · [Check the encoding controls](ENCODER-PLAN.md)

**Try it now.** Record a copy from A to B and compare bitrates in **Report**. Use **Ratings** to score a copy or compare two encodes blind. Choose **Show gaps → Next gap** to inspect unpaired pictures.

## Release history · 0.7

### Perception Studio 0.7.0 · Released

[Install the suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.7.0) from the source archive, which includes Mac build 23.0 source, or use the current browser player.

**Recovery workflow** · Save a master and two encodes, close the experiment and open it in a fresh library. Pick either version and see the same picture, measurements, ratings and recipe. Change one setting, rerun it and keep both results.

**Try the workflow** · [Reopen audio](tools/QUEUE-TAPE.md#reopen-saved-audio), [compare saved reviews](tools/QUEUE-TAPE.md#compare-two-saved-reviews) and [check a replay](tools/QUEUE-TAPE.md#check-a-replay). Include a restored source tape, its reviewed program copy and both queue renditions.

1. **Restore the full comparison.** Reopen the right program, video and audio tracks, time range and graphs for each revision. Keep audio levels, sync, picture, packet timing, ratings and offline VMAF together. Keep packet readings with the correct program and revision.
2. **Compare two saved revisions.** Show both recipes and their results side by side. Return to the selected excerpt, picture and metric. Label uncertain pairs and capture gaps separately. Keep unpaired pictures visible and unscored.
3. **Make the recipe repeatable.** Start with H.264 or a delivery preset. Show where the job will run and which options that encoder supports. Rerun one saved recipe from the player, command line or worker queue. Compare the requested settings with the actual file.
4. **Restore the library somewhere new.** Run two variants on two workers, interrupt one and resume it. Restore both reviews in an empty library. Verify media identity, selected programs, ratings and separate broadcast, live, catch-up and on-demand decisions.
5. **Verify and publish 0.7.0.** Repeat that workflow on the web, Mac and command line. Check the container builds, downloads, Homebrew packages and Rust crates against one release manifest. Publish the four projects together and verify the live pages.

### VideoBench 0.7.1 · Player update

Play one or both tapes, inspect either deck and read offline quality in the same report. Turn on **Stats** to check each picture or create a separate annotated review. See the [player changes and limits](CHANGELOG.md#videobench-071--perception-studio-070).

### VideoBench 0.7.2 · Player update

Choose **Record A → B** or **Replace B** from a preset or [Advanced settings](ENCODER-PLAN.md#delivery-editor). **Analyze on load** starts the comparison when the copy is ready. [Compare bitrates](ANALYZERS.md#compare-bitrates) by file, track or transport PID. This player update keeps the [0.7.0 suite versions](suite.json).

### VideoBench 0.7.3 · Read both tapes at a glance

Check resolution, frame rate, codec and bitrate on A and B. Select the strip under either tape for track details. Changing the program or encode updates that tape. The browser can [record H.264 in MOV or MP4](ENCODER-PLAN.md#delivery-editor) and check the copy before replacing B. Open **Test Tapes** for a caption delay or a damaged caption sequence.

### VideoBench 0.7.4 · Captions on both tapes

Load one or two local transport streams. Open **MPEG-TS → Closed captions & teletext** to compare the selected services. Follow the text on a picture or choose a transcript line to inspect the timing. Try **Test Tapes → Captions → Teletext** to see the delay, interruption and recovery.

### VideoBench 0.7.5 · Browser capture and frame rates

Choose **Tuner** on either deck to record a camera or shared screen where supported. Compare frame rates in **Report**. Separate tabs in **MPEG-TS** group programs, PIDs, rates, timing, arrival intervals and captions.

### VideoBench 0.7.6 · Mac camera and caption timing

Mac build 23.6 adds camera capture with an optional microphone. The caption test tapes carry explicit limited-range BT.709 SDR tags. Use the flash test to check a half-second delay on B.

### VideoBench 0.7.7 · Track rates and delivery checks

Open **Service check** below the transcript to compare wording, clears and missing services. The controls stay in place between cues. Check a [local TS export or a continuous HLS rendition](transport/CAPTION-DELIVERY.md). Compare measured Matroska and WebM track rates separately from tagged bitrates.

Mac build 23.7 can review one supported HLS rendition on B or record an 8-bit AV1 MP4. When playback requires an H.264 copy, TapeDeck and VMAF keep the AV1 original.

### VideoBench 0.7.8 · Camera recordings and review clips

On a phone, stop the recording and choose **Use recording on A** or **Use recording on B**. The controls stay visible below the preview. If the browser can read a finished MP4’s dimensions and duration, you can use it before the first preview frame appears. If the preview fails, choose **Retry preview** or **Save clip** to keep a copy.

The [review export](SHARING.md#share-a-video-or-a-chart) can fit or center crop the preview, adjust the wipe independently, and limit an excerpt to a chosen duration. Choose a wide, square or vertical frame. The copy is silent and has no caption track. Keep both tapes private by sharing only the timing chart when pictures are unnecessary.

### VideoBench 0.7.9 · Repeated pictures

[Review repeats](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) on short steady-rate comparisons. A second pass maps the retained previews. Check distinct sample coverage on both decks, extra uses and unmapped samples. The original pairs, gaps and scores remain available.

### VideoBench 0.7.10 · Recording and review

Save progressive H.264 MPEG-TS and compare a stream copy on B. A camera interruption can leave a partial recording for review. Keep annotated clip settings with a matching A/B tape. The [post editor](SHARING.md#optional-help-with-the-opening-line) can ask an available on-device model for an opening question after you choose to share three measurements with it.

### VideoBench 0.7.11 · Review sound, captions and sharing

Choose one tape for sound and either tape for captions or teletext in [Annotated MP4](SHARING.md#share-a-video-or-a-chart). Each export starts silent with text off. **Copy media link only** leaves the post and measurements out of the clipboard. See [sharing and access](SHARING.md).

### VideoBench 0.7.12 · Review a delivery

[Package the finished encodes](tools/VARIANT-QUEUE.md#make-adaptive-hls-and-transport-streams-together) as HLS and individual MPEG-TS files in one pass. Use **TapeDeck → Open delivery** to check the local streams against their receipt and load a rendition on either tape. [HEVC export review](ENCODER-PLAN.md#delivery-editor) is also available for compatible players.

### VideoBench 0.7.13 · Use a camera recording

Tuner checks WebM timing even when the browser defers the first frame. Tap **Stop** and choose **Use recording** for the selected deck. If the preview fails, retry or save the clip locally.

### VideoBench 0.7.14 · Recording and streaming rates

Select **TapeDeck → Open delivery**. The list shows the TS file average. Below it, compare that rate with the HLS segment average and peak. Packaging overhead can make those rates differ even when the encoded pictures match.

<a id="available-now"></a>

### Earlier player updates

**0.6.16** reopens unscored gaps and shows which H.264 settings can be checked against a finished file. Mac, CLI and worker runs of one generated test excerpt matched on all 24 decoded pictures and timestamps.

**0.6.15** puts two saved reviews side by side. New Mac recordings with a supported audio track also keep the original audio PID and packet share.

**0.6.14** remembers the selected Picture graph in a saved comparison. Load a saved transport tape to see the program, video PID and packet measurements from the original recording. [Reopen the graphs](tools/QUEUE-TAPE.md#reopen-picture-and-transport-graphs).

**0.6.13** restores Apple Intelligence in the iPhone web menu through Writing Tools. [Create a post](https://ensomnia.net/lab/share/) from a matched-pairs CSV and share the clock chart as a PNG or link.

**0.6.12** links timed VMAF results to the preview, adds a zoomable two-graph view and keeps audio readings with a saved revision. Mac users can run a two-receiver test and play supported AV1 MP4s through a temporary copy.

**0.6.11** adds on-device ratings, file-based replies and group averages. The Mac tuners can monitor A and B together, and the command-line receivers support continuous monitoring. Compare completed samples, two programs from a local multiplex, or overlapping excerpts from a supported HLS master. The next steps for 0.7 are to retain the remaining audio and packet readings, program selection and recipes across revisions and workers. Continuous picture matching and hosted review links remain future work.

**0.6.11** remembers the selected preview pair, full-file VMAF row and metric independently for each eligible saved comparison. [Return to a pair](EXPERIMENTS.md#return-to-a-saved-pair) to inspect the preview difference graph and personal ratings. Shared experiment history and additional analyzers remain in 0.7.0.

**0.6.10** keeps the shelf in place as you switch tabs. Under **Test Tapes**, choose SPTS or MPTS to send a five-second UDP or RTP stream. Use **Send & capture** in the local container or Mac **Live Tuner**. The hosted player offers a downloadable sender. See [how to run a test](tools/transport-iat/README.md#send-a-test-stream). Local tapes can remember the broadcast delivery form and the Mac checks which encoders and pixel formats are available.

**0.6.9** adds **Test Tapes** beside **TapeDeck**, with seven picture previews, local tape thumbnails and illustrated analyzer tabs. A ready built-in writer is the default. Switching writers keeps the conversation. Find optional writing controls under **Advanced settings**. Use **Encode → Broadcast & streaming** to set up a delivery in the browser or render it on a Mac with FFmpeg.

**0.6.8** groups the controls around the tapes. Open **TapeDeck** above the tapes. Use **Encode**, **VMAF** and the **Analyzers** gear below them. In that iPhone browser interface, open **Use Apple Writing Tools** below the conversation. A writer can draft a post about measured results for review.

**0.6.7** puts Apple Writing Tools at the top of the AI tab on iPhone. Measurements remain available without a writer. TinyBERT searches notes on request. A short AAC delay now carries through from a selected MPEG-TS program to its MP4 copy.

**0.6.6** starts preview analysis on local file selection. Play takes priority. Replacing a clip clears the previous report. Saved full-file VMAF graphs reopen with eligible pairs. The updated matcher checks picture order on quiet footage and follows each side of an edit independently.

**0.6.5** opens TapeDeck on **My tapes**. Load your own A and B recordings, reopen a comparison or resume a saved experiment. **Test tapes** keeps seven optional examples together, including single-program and multi-program MPEG-TS.

Each milestone has a demonstration. The workflow count tracks completed checks, separately from frame matching accuracy.

| Milestone | What to demonstrate |
| --- | --- |
| [0.6.0 · Field testing](#06--field-testing-and-everyday-reliability) | Compare recordings, inspect gaps, keep the selected program and sound, and recover interrupted capture and encoding jobs. |
| [0.7.0 · Encoder controls and TapeDeck history](https://ensomnia.net/lab/roadmap/#tapedeck-history) | Compare saved revisions, check the source, program, timing, models and settings, replay a recipe locally or on workers and restore the experiment in a fresh library. |
| [Frame alignment · after 0.7.0, before 0.8.0](https://ensomnia.net/lab/roadmap/#alignment-parity) | Target 100% of the expected frame pairs on a fixed set of mapped comparisons, with zero incorrect pairs and no loss of verified pairs. Preserve real gaps and report uncertainty separately. |
| [0.8.0 · A reliable video lab](#steps-to-080) | Capture, encode, compare and revisit results. Inspect [captions and teletext](#captions-and-teletext-in-080) on both tapes. |
| [0.9.0 · Compatibility](#steps-to-090) | Try everyday files and different devices. Check export settings, permissions, recovery and clear guidance for unsupported formats. |
| [1.0.0 · Installation and recovery](https://ensomnia.net/lab/roadmap/#release-1-0) | Repeat key tasks after a clean install, upgrade, rollback and restore. Check accessibility, privacy, operator guides and the four projects across GitHub, web, Mac, containers, Homebrew and crates.io. |

**Field checks.** Eleven field workflows have been checked. A generated dialogue track and one deliberately omitted picture provide a controlled timing check. A recorded conversation remains a separate field check. SRT restart and quiet-sample retention passed separately in the published images. One combined restart with a quiet input timed out under AMD64 emulation. See the [field results](https://ensomnia.net/lab/roadmap/#field-tests).

### Frame alignment in 0.8.0

The optional file rate map has merged in [FrameAlign](https://github.com/groovybits/framealign/pull/7) and the [FFmpeg filter](https://github.com/groovybits/ffmpeg-phalign/pull/4). The [comparison CLI](tools/framealign-lab) and the player offer a separate review. Only one-to-one pairs count toward scores.

When two recordings drift apart, find the first picture where their timing changes. Compare shifts in both directions and look ahead across a sequence. If a still picture repeats, use the pictures on either side to decide whether the timing held, an edit moved the next scene or a frame-rate conversion used a picture twice. Keep genuine gaps visible. A plausible pair stays separate from the verified score.

Check both the standalone matcher and the FFmpeg filter against known picture IDs. Report missed, incorrect and lost pairs separately. The 100% goal applies to these mapped comparisons. It does not promise that every repeated picture in an arbitrary recording has a uniquely identifiable partner.

### Start with the next export

In **Record**, start with **Smaller file**, **Balanced** or **Fine detail**. Open **Advanced settings · Broadcast & streaming** for more formats. [Check the output](ENCODER-PLAN.md#delivery-editor) before choosing **Record A → B** or **Replace B**. For an H.264 or HEVC sweep in the browser, choose **Export an FFmpeg recipe instead of encoding here**.

1. **0.7.0** keeps each review tied to its media, cues, settings and available readings. Check where the encode will run, then compare the finished file with the recipe. Restore each review separately and keep unpaired pictures unscored.
2. **0.8.0** checks camera recording, player state, analyzer results, sound and frame matching with repeatable examples.
3. **0.9.0** checks the complete lab workflow with different inputs and export settings, including private drafts, cancellation and retry.
4. **1.0.0** requires a newcomer to finish and reopen an export. Verify access control, backup, restore and rollback. Document the tested limits of each configuration.

After 1.0.0, plan delivery profiles with crop, sound, captions and size previews, A/B wipes and optional post drafts for Facebook, LinkedIn, YouTube, Instagram and X. Require approval before posting.

### Test Tapes library in 0.8.0

The 0.8.0 shelf included 17 experiments. Open [Test Tapes](https://ensomnia.net/lab/videobench/#test-tapes) to try those and the two additions in 0.9.0, **Water cut** and **Night drive**. Start with [Express, Orbit, Pulse or Lanterns](DEMO.md#four-diagnostic-tapes) to check a rate change, a freeze, swapped channels or lost shadow detail. Filter by Picture, Timing or MPEG-TS. Try Sails, Night, News, River or Avocets and open **Source and experiment** for viewing tips. Load the master on A, make a copy on B, then compare the pictures and sound. Save the recipe, ratings and results in TapeDeck.

- **Real scenes** will cover fast sports and camera motion, faces, dialogue, water, foliage, dark scenes, grain and fine texture. Use only material with verified public-domain status for both picture and sound. Include the creator, source and rights record with every item.
- **Generated tests** will include animation and line art, scrolling text, gradients, flashing sync marks, color bars, clocks, channel identification, quiet passages and deliberate audio offsets.
- **Broadcast and streaming** examples will include progressive and interlaced pictures, multiple frame rates and bit depths, SPTS, MPTS and adaptive HLS. Include captions, cue points and documented timing faults so operators can compare their findings against known events.

Keep the starter set available immediately. Show size, duration, format and resolution before downloading larger examples on demand. Let users filter by problem or format. Keep this practice library separate from the fixed accuracy tests.

### Camera and screen inputs in 0.8.0

**Available in supported browsers since 0.7.5** · Open **Tuner** on A or B. Pick a camera, window, tab or screen where the browser supports it. For sound, select the microphone or shared audio before **Start preview**. Give the browser permission, check the picture, then press **Record**. Press **Stop** to release the input and review the clip. **Save clip** keeps a local copy. Choose **Use recording on A** or **Use recording on B** to replace that tape. **Analyze on load** starts the analysis automatically when enabled. **Discard** leaves the tape unchanged and drops the unsaved recording.

Use a secure origin. Short clips use memory and stop near 256 MiB. For longer takes, choose a [storage option](PLAYER.md#compare-a-camera-recording) where available. The browser chooses a supported recording format. Playback and comparison depend on local decoding. A playable recording may still require a conversion before VMAF. On Mac, use **Camera** for a local recording. The [iPhone and iPad player](desktop/ios/README.md) is a development target.

### Captions and teletext in 0.8.0

**Available in VideoBench 0.7.4** · Choose a program on each recording and select [CC1–CC4](transport/CAPTIONS.md), a [supported digital service](transport/DIGITAL.md) or a DVB teletext page. See [how to review text](ANALYZERS.md#closed-captions-and-teletext). The separate transport report remains available under **Streams**.

**After 1.0.0** · Verify each selected service through adaptive HLS rendition changes and the return to TS. Identify preserved, converted and lost text. Keep text out of shared reports and burned-in reviews unless deliberately included.

### Sharing a comparison in 0.8.0

**Available today** · [Export a report or ratings file](SHARING.md), share it directly or copy a link from your own storage. A post can link to the player with instructions for repeating the comparison.

**Verified with synthetic data** · Switching reports clears the previous draft and viewing URL. In a network-disabled MinIO test, a recipient could read the selected chart while the other objects stayed private. Withdrawing public access left an existing signed link usable. Expiry and withdrawal of the object were checked separately. Access on another service depends on its sharing settings.

**Review through 0.9.0** · Restore the comparison settings and prompt for missing media. Let a reader open the same A/B pair after access checks. Verify the actual recipient view with Google Drive, another file service, S3 or MinIO. Keep ratings separate from measurements. Test the complete local workflow without a paid account.

### Security reviews before 0.8.0 and 1.0.0

- **For 0.8.0**, trace the data in the result link, PNG, draft, AI-assisted text, clipboard, saved exports and logs. Check that each contains only the selected information. Keep private paths, names and credentials out of generated text. Verify the recipient, signed-out and revoked views with generated exports in isolated storage, including disposable MinIO. Cover expiration, changed permissions and restored drafts. A chart link is editable and carries no proof of authenticity.
- **Before 1.0.0**, repeat these checks across the website, packaged apps, APIs, containers and workers. Review user and object permissions, storage isolation, private model settings, log redaction, dependencies, build artifacts, backups, restore and rollback. Use local fixtures and authorized test accounts. Record scope, findings, owners and fixes, rerun the affected checks and document remaining risks before release.

### One program for broadcast, streaming and on-demand viewing

Imagine a show premiering at 8 pm. The station sends the same approved version to a transmitter and to a live streaming channel. At 9 pm the episode appears in the catalog for viewers who have access. If an online license excludes one segment, the broadcast continues while online viewers get an approved replacement. Each output has its own history.

| Target | What to build | How to demonstrate it |
| --- | --- | --- |
| **0.7.0** | Associate each reviewed encode with a title, episode and the reviewed source copy. Record separate decisions for broadcast, live streaming, catch-up and on-demand viewing. | Restore both tapes, import decisions and verify each link. Check that drafts and missing grants fail the requested outlet check. These local checks do not control live delivery. |
| **After 1.0.0** | Send the same program to MPEG-TS and adaptive HLS together. Keep unrelated services separate. Verify clocks, keyframes, audio, captions, ad markers and metadata. | Play a selected program through both paths. Switch rendition while monitoring the broadcast output. Recover each independently. |
| **After 1.0.0** | Schedule a premiere, repeats, catch-up and expiry with explicit time zones. Preview eligibility by viewer, channel, region and time. Route a blackout slate or substitute independently per output. | Rehearse a restricted segment, a schedule correction and an expired grant. Check both recordings against the as-run log and verify the online schedule after restart. |
| **After 1.0.0** | Prove simultaneous station and streaming operation under load. Verify access enforcement on the origin and recheck permission when playback renews. | Interrupt one destination, restart the scheduler and restore the library. Verify continuity on the other output, no duplicate events and no unauthorized access to restricted files. |
| **1.1 proposal** | Launch a viewer service with accounts, groups and subscriptions or invitations. Browse permitted series, episodes, live channels and upcoming releases. Add search, a watchlist, resume and a program guide. Deliver through an optional CDN in front of a private origin. | Two accounts see different catalogs and playback choices. Test release, expiry, revocation, cached playlists, direct segment links, subtitles and artwork. A stale URL must stop granting access within the documented policy window. |

Keep the original, private measurements, unpublished cuts and credentials outside the delivery catalog. A viewing grant is separate from edit, export or scheduling permission. Only approved renditions and metadata enter delivery. Review provider, region, cost, rights and any content protection requirements before a real launch.

### 0.6 · Field testing and everyday reliability

The field checks started with [0.5.0](https://github.com/groovybits/videobench/releases/tag/suite-v0.5.0). Each row describes one workflow. If a step fails, keep the original input and repeat that step after the fix. A sampled preview gap alone cannot prove a missing frame.

| ID | Use the studio | What establishes a pass |
| --- | --- | --- |
| F1 | Open a 30–60 second portrait, variable-rate HEVC recording with AAC. Encode at two rates, compare, run offline VMAF and reopen in phone-sized WebKit and Chromium. | Orientation and timestamps survive. Each rendition reopens with the right summary. State when audio or HDR conversion is unavailable. |
| F2 | Compare a conversation, fast sports, a dark scene and fine text. Use an identical control, an encode and a known one-frame omission. | Check frame identity against the decoded originals. Explain sampling gaps, retain the intentional omission and keep audio audible when stepping back into playback. |
| F3 | Take a single-program TS and a multiplex through Mac and browser. Switch programs and available audio tracks, encode, then return to the first. | Preview, output, PID map and report follow the selection. Verify the saved output by decoding it, including any promised audio. |
| F4 | Receive paced UDP, multicast and RTP. Introduce a late packet, a repeat, a missing packet and a burst separately. | Compare sender and receiver logs. Inspect arrival spacing, RTP sequence gaps, late packets and TS continuity separately. Identify unavailable counters. |
| F5 | Receive SRT on Mac and in the published container. Interrupt the sender and restart it. | Report the stop or retry, bound the wait, reopen the sample and check for a duplicated prefix. Keep an existing file intact. |
| F6 | Sample rolling HLS and RTSP. Interrupt a segment or session. Try unsupported master playlists and separate camera tracks. | A supported sample reopens with the expected program and clocks. An unsupported input explains the limitation. A failed retry leaves no partial success. |
| F7 | Run four variants on two workers using the published image. Interrupt one job, retry and restore the experiment. | Four distinct verified outputs, no duplicated jobs. Keep the reference, settings and results associated with the right variant. |
| F8 | Save locally, back up to a disposable MinIO store and restore to a fresh library. Try a changed source, an interrupted upload and low disk space. | Compare media digests and saved readings. Explain any omitted measurements. Protect the originals and allow a safe retry. |
| F9 | Play, scrub, step, expand and return to the console. Switch A/B audio across gaps, then switch variants and reopen the report. | No stale values, silent jumps or controls hidden at narrow widths. Test the installed Mac app and desktop and mobile browser layouts. |
| F10 | Ask about compression, transport and sync with no model, a small local writer and a larger writer. Repeat with missing evidence. | Answers preserve values, units and deck identities. An unavailable reading remains unknown. Check privacy, cancellation and the measured fallback. |
| F11 | Replay the same material while changing one setting at a time. | Record the quality, processing time, memory and failure rate. Repeat the best candidate on a different source before changing a default. |
| F12 | Recover verified originals after heavy compression, frame-rate conversion and deinterlacing. | Rust CLI and the Rust-backed FFmpeg filter agree in both directions. Preserve every verified match with no additional false or duplicate pairs. Keep uncertain pictures unscored. |

**Live capture.** The controlled UDP, multicast and RTP checks (F4) and HLS and RTSP interruption checks (F6) passed in isolation. For F5, pull the candidate image from the registry, interrupt and restart an SRT sender, then reopen the saved recording. Check for a duplicated prefix, mixed sessions and accidental replacement of an earlier file. A short clip alone cannot establish why a stream stopped.

**How to tune.** Begin with defaults and save a reproducible control. For file work compare source size, 1080p and 720p where applicable, then bitrate, GOP length, rate handling and audio policy separately. Inspect matched-picture quality alongside coverage, file size and elapsed time. For live work begin with 5, 15 and 30 second windows, vary one sender condition at a time and log acquisition time, receive rate, continuity, timing and recovery. Use repeated windows to find resource growth. Test a continuous session separately when supported. Run VMAF only on finished files and only on request.

**How to count.** Track the twelve workflows as passed, blocked, failed or untested. Keep field observations separate from the [386 fixed comparisons](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md). Use the 176 development cases for changes and reserve the 210 evaluation cases for the coordinated candidate. Count correct pairs, wrong pairs, missed originals and untested ranges separately. A recording without verified ground truth can expose a bug but cannot establish accuracy. Publish only reusable, cleared examples.

### After the field pass

Use the [milestone table](#road-to-100) for the sequence. A rehearsal stays isolated. Public transmission, store distribution, pricing, managed cloud capacity and CDN deployment need separate decisions.

* **Saved results on every tape.** Keep a versioned results history per master and rendition, with the media identity, analysis window, settings, scores, pair map, exclusions, audio and transport measurements, ratings and review notes. Label missing, skipped and outdated readings. Restore a read-only report without rerunning the job. Reanalyze into a new revision and verify local and private S3 recovery. Saving a tape should never send a conversation or private media elsewhere without a choice.
* **Station playout.** Start with the [rundown rehearsal](#one-media-library-for-broadcast-and-streaming). Live transmission, managed encoder fleets, CDN deployment, store distribution and paid options remain separate follow-ups.

## Earlier milestones

### 0.3.0 · One working studio

[VideoBench 0.3.0](CHANGELOG.md#videobench-030) connects the studio tools. Choose **Test Tapes → Quick test card → Run reel** to follow a moving target around the vintage test card. The copy omits frame 10 and softens the fine lines.

| Start with | Follow through |
| --- | --- |
| [VideoBench](https://ensomnia.net/lab/videobench/) | Compare two clips. Follow packet findings into picture, sound, service and PID. [Receiver timing](transport/README.md#network-timing) links to the matching recording when its fingerprint and packet count agree. |
| [LLM AI 🧠](ANALYZERS.md) | Start from measured evidence. Select a finding, adjust the suggested experiment and run it when ready. Model ranking is optional. |
| [Encoder workers](tools/VARIANT-QUEUE.md) | Inspect local progress, cancel or retry work. [Replay an interruption](tests/queue/restart.py) with four encodes on two workers and [check the results](tests/ui/queue-review.cjs). |
| [TapeDeck](https://github.com/groovybits/tapedeck/tree/suite-v0.3.0) | Keep the master, encodes, recipe, tracks and review history together. Reopen the selected pair after restart. Private MinIO or S3 storage is optional. |
| [FrameAlign](https://github.com/groovybits/framealign/tree/suite-v0.3.0) and [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.3.0) | The 0.3.0 suite kept the [0.2.0 matching baseline](tests/suite/RC1.md). |

[Start with a five-second recording](INSTALL.md#test-a-recorded-program-on-two-workers). Identify the service and video PID, copy the selected program to MP4, run four encodes on two workers and open the verified export in TapeDeck. Keep the original transport recording and receiver report for packet analysis. [Save a batch review](tools/QUEUE-TAPE.md#resume-a-batch-review) to reopen the selected encode and cues. Compare again to check the timing before returning to your pair or gap.

[Repeat the recording checks](ANALYZERS.md#repeat-the-recording-checks) for one or several programs, damaged packets, timing and model recovery. The model can choose the first finding. Measurements and experiment setup remain available without it.

### 0.4 · Trust the pairs

The Rust CLI and the FFmpeg `framealign` filter now check neighboring motion and picture detail to recover matches after compression, field-order changes and frame-rate conversion. Timestamps can suggest a pair. The pictures still have to agree in both directions.

**[386 fixed comparisons](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md)** · On the 210 evaluation cases, the tools found 11,704 of 18,354 eligible pairs (63.77%), up from 10,675 (58.16%). The other 176 cases guided development. Across both sets, the tools kept all 20,412 previous matches and added 2,428 without a wrong or duplicate pair. They correctly returned no pairs in all 70 cases without targets.

**What remains unresolved** · Of 10,879 missed pairs, at least 1,440 conflict with the accepted ordering. At most 9,439 could fit without changing that order. The images may still be ambiguous. [Review the counts and CPU time](RELEASE.md#verification-scope). Browser previews use smaller pictures. Check both sides of a gap and distinguish samples outside the comparison windows from pictures without a confident partner.

### 0.5.0 · Free public release

The [release checklist](RELEASE.md) covers five workflows. The 386 native comparisons stay fixed for regression. In **LLM AI 🧠** you can [customize instructions and choose a writer](ANALYZERS.md#local-model-setup) or [review an optional external request](ANALYZERS.md#optional-openai-review).

| Work | What you should be able to do |
| --- | --- |
| 1 · First run | Open the demo, choose a file or a transport program, make an encode, step through the pictures and hear the selected audio across gaps. Use keyboard, touch, short landscape and full screen. All file analyzers start enabled except optional full-file VMAF. Keep slow analyses off live inputs. |
| 2 · Understand the evidence | Separate sampled, unpaired, untested and scored pictures. Follow an LLM AI 🧠 interpretation to the underlying readings, change tapes and check that old answers disappear. Keep measured summaries useful without a model. Confirm before sending any question or evidence to a paired device. |
| 3 · Keep your work | Save the selected variant, recipe, ratings, cues and available measurements. Reopen them after restart and keep the two encodes distinct. Check a new private MinIO connection, back up one generated tape and restore to a separate library. Verify the files and the review together. Keep credentials in the native service. |
| 4 · Recover from interruptions | Restart a worker during four encodes, recover the batch once, then load the variants. Upgrade from the signed-off 0.4.0 archive and rehearse rollback with the original tape and results intact. |
| 5 · Deliver the suite | Follow the public setup and recovery instructions. Check privacy, accessibility, notices, support links, installers, both container architectures and the model-free path. Publish one tested set across GitHub, Labs, Mac, the registry, Homebrew and crates.io. Document the mobile browser workflow and native iOS feasibility. |

### 0.2.0 · Milestone history

[Beta 14](#beta-14--saved-experiments-and-exports) keeps a master and two encodes together for blind picture review, reversible cuts and local export. [Beta 15](#beta-15--live-inputs-and-archive-storage) adds bounded live capture and storage. VMAF runs only on finished recordings.

| Milestone | What changes |
| --- | --- |
| [Beta 12](#beta-12--picture-and-audio-instruments) | Compare picture preparation, timing, quality and audio. Publish the tested format matrix. |
| [Beta 13](#beta-13--decks-analysis-and-experiments) | Choose a program, follow the report to a gap or scene change and try two bitrates. |
| [Beta 14](#beta-14--saved-experiments-and-exports) | Reopen both results, compare blind, undo cuts and export a rendition. |
| [Beta 15](#beta-15--live-inputs-and-archive-storage) | Monitor feeds, rehearse handoff and restore a sample from optional S3 storage. |
| [Beta 16](#beta-16--install-upgrade-and-roll-back) | Package all four tools in Perception Studio. Upgrade and roll back with saved tapes intact. |
| [RC1](#rc1--freeze-and-reproduce) | Freeze one build set and evaluate the held-out material. |
| [Stable 0.2.0](#stable-020--ship-the-tested-set) | Verify downloads and publish the tested set with limits and recovery instructions. |

### MVP · Product release plan

**Start with a master. Finish with a decision you can repeat.** Make or load encodes, compare the same moments, understand a problem and keep the evidence with the tape. Use the same tools to investigate a recording from a live feed.

| Start here | What it does |
| --- | --- |
| [VideoBench](https://ensomnia.net/lab/videobench/) | The browser and Mac workbench for experiments, playback, scopes, audio, transport and offline picture quality. |
| [TapeDeck](https://ensomnia.net/hls-video-gallery/) | The public HLS library and the saved tape shelf. A public tape is separate from the files you save locally. |
| [FrameAlign](https://github.com/groovybits/framealign) | Rust frame matching for the CLI and shared engine. Keep matched pairs, gaps and source timestamps. |
| [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign) | Use the Rust-backed `framealign` filter or the native `phalign` filter in a graph. Send synchronized outputs on to other filters. |

LLM AI 🧠 helps choose checks and explain evidence inside the bench. The bench uses local rules, a small optional packet classifier and, where available, an installed language model to explain measured observations. Use [Inspect gap pictures](ANALYZERS.md#inspect-gap-pictures) to review the unpaired previews and their verified boundaries. An installed image-capable browser model can suggest a visual check on request. The metrics and comparisons work without a model.

**The MVP is stable 0.2.0.** A user should be able to ask why an encode looks worse, review a measured explanation, try a change and save a reproducible comparison. The same project should reopen after an upgrade. Additional matching research belongs on separate branches after MVP.

### Two coordinated betas remain

| Milestone | What a user can prove before we tag it |
| --- | --- |
| **15 · Monitor and archive** | Select a live source, identify a timing or packet issue and rehearse a safe handoff. Save a bounded sample and inspect it offline. |
| **16 · Install** | Install one current set and recover a saved tape or report after an interruption. |

The numbered steps below are work within each beta. The [release manifest](suite.json) tracks coordinated tags. Changes land on main. Release the app, site and containers together at the numbered milestone. Keep the existing regression set fixed, check affected workflows during development and run the full regression at the coordinated candidate. Reopen matching work only for a regression. Keep independent results separate from the regression set. Defer new ideas to the next release unless they prevent one of these workflows.

**Earlier releases · Betas 7–13**

## Beta 7 · Review the same moment

Use one player for the browser and Mac. Load the master in A and up to six local encodes in B, keep each start time and reuse a verified reference. Compare, wipe, loop, step, zoom, switch audio and inspect the report. Unrelated clips still play independently. Keep the graphs tied to presentation time, show gaps and export personal ratings separately from measured data. Try a short local encoding experiment on the Mac or through the companion CLI.

This is a testing release. The experimental AVC reader is optional. WebKit can report inconsistent capture warnings. Keep original timestamps and limitations in the report.

## Beta 8 · Functional repairs and clear results

**Verified · 8.3** · The [Rust CLI](https://github.com/groovybits/framealign/blob/1102fe8d54f566ca561d9726872af10450d6786f/README.md#read-the-clocks-and-field-order) and [FFmpeg checks](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_clock_runs.py) covered 583 decoded timestamps, eight fixed rates, variable timing and changes in field order. Reporting preserved the tested output hashes and timestamps.

**Tape archive preview** · [TapeDeck](https://ensomnia.net/hls-video-gallery/) is the streaming front end for the public test tapes. Open both renditions, save local decks and preview data, and reopen them in another [bench window](https://ensomnia.net/hls-video-gallery/bench.html#shelf). TapeDeck presents the two native maps separately when they disagree. Beta 9 covers storage failures and desktop integration. Carry saved tapes into the Beta 10 experiment workflow. From Beta 8 the coordinated set is VideoBench, FrameAlign, FFmpeg PHAlign and TapeDeck. Historical tags keep their original names and components.

| Step | Deliverable | Acceptance check |
| --- | --- | --- |
| 8.1 · Closed | Keep the existing regression cases fixed. | Completed 386 comparisons in both directions. No new wrong pairs or lost correct pairs. The fixed suite now checks for regressions. |
| 8.2 · Passed · Output controls and gaps | Let the user limit the number of emitted pairs independently of input length. Show missing sections, repeats, lead-ins, possible substitutions and discontinuities. | The CLI and both filter outputs agree. A limit of 37 on 60 available matches emits the first 37. Show omitted matches separately from gaps. Leaving the limit off preserves output. |
| 8.3 · Passed · Cadence and clock reporting | Explain field order, rate conversions, timestamps, repeats, inserted and dropped frames using existing matches. | Verify reports against known timestamps for standard broadcast rates and variable-rate video. Keep generated pictures separate from original source frames. |
| Output fix · Passed | Keep independent filter consumers running. | [74 checks](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_drain.py) covered downstream trims, empty maps and frame limits. A seven-frame trim leaves all 60 frames on the untrimmed branch. |

The existing regression suites protect working behavior. A new feature that breaks it must be corrected or held back. Known misses stay visible, with no percentage target for moving on. The two independent sources were opened once for the RC1 review.

## Beta 9 · Playback and reliability

**Beta 8.1 · Player repairs** · Stabilize graphs and loaded decks, follow the selected sound, and restore each completed local comparison on switching encodes. Save individual results in the browser by choice. The Mac preview keeps them for the current window. The native engine and both crate versions stay on Beta 8.

**Checked · 9.1** · Tested buffer limits, cancellation and [incomplete reports](https://github.com/groovybits/ffmpeg-phalign/blob/e4816163b2a0b3d00893fae4578358ee0384f6fd/verify_delivery.py). The [VMAF preview](https://github.com/groovybits/videobench/blob/4d0d73497e52db23be827860796645d027e8c8f4/NATIVE-VMAF.md) scores short matched SDR clips in development.

**Checked · 9.2** · Controlled playback, retry and export tests passed. The browser can still miss pictures under load.

**Checked · 9.3** · Chrome and Mac tests reopened local tapes. Both Mac launches returned the same 18 pairs on generated clips. The test supplied the file choices.

**Checked · 9.4** · The [Mac decoder tests](https://github.com/groovybits/videobench/blob/e24541c58827f7dae054f91bca774ff800f9182d/desktop/macos/README.md#empty-edits-and-real-black-pictures) preserved all 45 timestamps in each of four generated clips and kept recorded black frames. The SDR profile rejected PQ and HLG inputs on either deck.

**Beta 9 · Released** · [Matched VMAF](NATIVE-VMAF.md), playback, local tape recall and decoder timing are in the [four-project prerelease](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-beta.9). The fixed regression retained all prior pairs across 386 comparisons in both input orders. Native coverage stayed at 10,675 of 18,354 eligible evaluation pairs. The [test scope](RELEASE.md#verification-scope) explains the remaining misses.

| Step | Workflow | Acceptance check |
| --- | --- | --- |
| 9.1 | Stop or interrupt a comparison | Confirm both input orders, pixel limits, peak memory and safe cleanup. |
| 9.2 | Play, switch and export | Verify long playback, WebKit warnings, Firefox fallback, background operation, source changes and exports. |
| 9.3 | Reopen tapes | Exercise explicit local saves, quota errors, source replacement and the shared web and Mac player. |
| 9.4 | Check decoder timing and exports | Skip empty edits, keep recorded pictures and compare both input orders against known timestamps. |

**Distribution** · [Synchronize the active channels](tools/RELEASE-SYNC.md) at every numbered suite beta, release candidate and stable release. Continue direct Mac and browser updates.

## Beta 10 · Run and save experiments

**Beta 10 player update** · Choose **Encode**, pick a local master, then **Encode to B**. Run [VMAF](NATIVE-VMAF.md) directly on compatible completed clips. Browser encoding produces one silent H.264 copy. Mac 10.1 can make up to six copies. Recipes and saved reports are optional.

**Beta 10 · [Encoding experiments](EXPERIMENTS.md)** · Use a local master and save each run in its own directory. Repeat with different settings. Compare signal changes only when the underlying picture pairs and times agree.

Open a master, plan a set of encodes, choose a clip or the full file and run a queue. Use the same versioned settings and job runner from the Mac interface, standalone command line, batch files and scripts. Support explicit codec, quality, bitrate, speed, GOP, B-frame, pixel format, scale, rate and audio choices as available. Show unsupported settings before encoding.

Keep the sources, actual commands, tool and model versions, settings, frame maps, warnings, timing, size, scores and notes together. Reopen a saved run, change one variable and compare a second run without overwriting the first. Cache by source identity, interval and decoding settings. Include generated fixtures for every supported playback path. Local tape recall is available. Optional S3 archives remain future work.

**Exit check** · Reproduce the same measurements from the GUI and a clean CLI run. Exercise interrupted runs, insufficient disk, file changes, zero matches and partial coverage.

## Beta 11 · Synchronized MPEG-TS inspection

**Beta 11 · [Recorded transport](transport/COMPARE.md)** · Open a local comparison report in **Streams**. Select a packet or paired picture to inspect the original clocks, program tables, splices, video metadata and supported captions. Unpaired pictures stay visible.

The [native analyzer](transport/BUILD.md) handles short, trusted recordings. A file cannot establish live arrival jitter. A splice cue alone cannot establish which ad aired. See [what a recording can establish](transport/FILE-EVIDENCE.md) for the supported checks and limits.

Use [ltntstools](https://github.com/LTNGlobal-opensource/ltntstools/tree/00a42be5ee9fb55d05c23d8333f7e5ae11722d56) and [libltntstools](https://github.com/LTNGlobal-opensource/libltntstools/tree/c0dbb901915c175ed24d37019e729dbde360cacd) through the existing [Rust bindings](https://github.com/LTNGlobal-opensource/libltntstools/tree/c0dbb901915c175ed24d37019e729dbde360cacd/rust) to compare two recordings at the same point in the program. Show which transport events coincide with a picture or sound change.

Inventory the public nic_monitor functions. Classify each as available from TS packets, requiring capture timestamps or requiring a live input. For files, expose program and PID inspection, PSI and SI tables, PAT and PMT changes, continuity and transport errors, per-PID and multiplex rates, PCR, PTS and DTS, discontinuities, clock wrap, SCTE-35 events and applicable TR 101 290 checks. Link each finding to its packet position and decoded program time. Preserve both raw clocks.

| Phase | What the operator can check | Test before enabling |
| --- | --- | --- |
| 11.1 · Transport | Compare programs, PIDs, table changes, error counters, bitrate and clocks on the same timeline. | Use known remuxes, PID changes, transport errors, wrap and clock resets. Separate file evidence from live arrival data. |
| 11.2 · Splices | Compare SCTE-35 commands, descriptors, event IDs, adjusted splice times, durations, cancellations and returns. Evaluate [libklscte35](https://github.com/stoth68000/libklscte35). | Test missing, duplicated, shifted and cancelled cues across A and B. Label a cue as signaling. It cannot prove what actually aired. |
| 11.3 · Video metadata | Inspect AVC and HEVC SEI messages, including registered and unregistered user data. Associate each event with a decoded picture where possible. | Preserve unknown payloads as typed, bounded records. Test reordering and metadata dropped or altered by a transcode. |
| 11.4 · Closed captions | Start with CEA-608, then verify CEA-708 services separately. Select a service, overlay captions on each deck, step through cues and compare text, timing, placement, style and missing intervals. Evaluate teletext and OP-47 carriage separately where present. | Check roll-up, pop-on, erase, service changes, delayed cues, missing captions and discontinuities. Keep raw timing, decoded text and rendered appearance distinct. |

Start from the public [caption analyzer](https://github.com/LTNGlobal-opensource/ltntstools/blob/00a42be5ee9fb55d05c23d8333f7e5ae11722d56/src/caption_analyzer.c). Record support by codec, carriage, service and decoder. Distinguish a missing service from a service we cannot decode. Evaluate [libklvanc](https://github.com/stoth68000/libklvanc) for ancillary data where applicable.

**Exit check** · Run known remuxes, PID changes, packet loss, splices and clock resets. Compare A and B by program, track and aligned frame. A click on a graph seeks the corresponding pictures. Export the same evidence from the CLI. Show unavailable measurements when arrival timestamps are absent.

## Beta 12 · Picture and audio instruments

**Player update · Mac 11.2 and the shared web bench** · **MPEG-TS** graphs packet share, clock spacing and errors directly from a recording. Choose programs independently on A and B. Mac can play a supported service from a multiplex. [Paired reports](transport/COMPARE.md) follow the chosen programs and video PIDs back to the original packets. **Tapes** opens the local archive. **VMAF** scores eligible completed files on request. A converted playback preview cannot be scored as an original.

**Beta 12 · [Picture and audio instruments](PICTURE-QUALITY.md)** · Check field timing, scaling and color range before comparing measurements.

**12.1 · Development verified** · [Mac and CLI field preparation](PICTURE-QUALITY.md#compare-interlaced-and-progressive-video) keeps source times and field identity. Progressive inputs bypass deinterlacing. Repeated fields need separate telecine review.

**12.2 · Development verified** · [Mac and CLI picture preparation](PICTURE-QUALITY.md#compare-different-picture-sizes) fits both decks to the reference display or a chosen size. Check crop, borders and range for each input. The CLI records original luma excursions. VMAF still checks the original files separately.

**12.3 · Development verified** · [CLI precision and pair replay](PICTURE-QUALITY.md#measure-precision-before-conversion) measures Y, Cb and Cr at the higher working depth and flags possible precision loss. [Offline VMAF](PICTURE-QUALITY.md#offline-vmaf-in-the-browser-and-mac-app) in the browser and Mac app fits B to A with bicubic scaling by default. Try the 192-frame Alpine Light 360p and 180p MP4s.

**12.4 · CLI development verified** · [Review frame rates and gaps](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) on a shared clock. Exact and nearest-time views report elapsed coverage, expected rate omissions and reuse without changing the scoring map.

**12.5 · Picture defects** · [Locate picture defects](PICTURE-QUALITY.md#locate-picture-defects) on each deck. Review near-black and still intervals, precision, levels, blockiness and motion. Keep unmatched positions separate from evidence of an added defect. Check the [format matrix](tests/broadcast/BROADCAST.md) and native measurements when interpreting results.

On Mac, trace selected SPTS and MPTS services to the original video packet in **MPEG-TS**. Check the program, video PID, audio PID when present, and 90 kHz clock. Positions require a verified packet header, unique timestamps and one clock translation. Unverified positions remain unavailable. Use the [separate recording report](transport/COMPARE.md) for supported caption and splice details.

Run VMAF on completed files only, on request. Keep live monitoring independent. For browser scoring, [replay the matched picture list](tests/quality/REPLAY.md) from both local originals and compare full-resolution results with native scoring. Check browser encoding separately using the [offline MP4 experiment](tests/browser-encode/README.md).

Keep Report first and offer per-stream and aligned graphs with exact values, units, zoom, cursor, keyboard navigation, missing intervals and CSV or JSON export. Make filters individually selectable. Include VMAF and its model settings, CAMBI, PSNR, SSIM, blockiness, banding, black and frozen intervals, luma and chroma differences, color shifts, whole-frame and 3×3 perceptual activity, cadence, frame rate changes, field order and precision warnings.

Support SD, NTSC and PAL forms, odd dimensions, scaling, crop, letterbox and pillarbox, progressive and interlaced sources, deinterlaced output and residual combing. Test 4:2:0, 4:2:2 and 4:4:4 at 8 and 10 bits, range conversion, SDR, HDR transfer and luminance handling, and MXF through native decoding. Retain the source pixels and label the working space. Publish the tested format matrix, including unsupported browser paths.

Use AudioAlign and AVAlign to compare fingerprints, channel layout, levels, silence, clipping, sample rate, offset and relative A/V drift. Show confidence, discontinuities and unmatched spans. Missing, dubbed or unrelated sound must leave video-only operation available.

**Exit check** · Match graphs to native measurements and known synthetic defects. Distinguish browser previews from native, full-resolution analysis. Preserve both audio tracks and active speaker selection during review.

## Beta 13 · Decks, analysis and experiments

**Available in Beta 13** · Follow [measured notes](ANALYZERS.md) to a picture or packet interval and [test two bitrates](EXPERIMENTS.md#test-two-bitrates). Save a proposal with both clocks, paired samples and clips in TapeDeck. Optional local models can classify packet error patterns or prioritize an existing note. The measurements work independently.

**Transport and local assistance** · [Choose a program](ANALYZERS.md#choose-a-transport-program) per tape for browser comparison and offline VMAF. Inspect gaps with the surrounding pictures. [Check local model availability](ANALYZERS.md#local-model-setup) before opting into help with report notes.

**13.1 · Analyzers** · [Select optional measurements](ANALYZERS.md), inspect program PIDs, review ten-second thumbnails and try local LLM AI 🧠 hints. Test bounded command-line feed samples. Keep offline scoring separate from live work.

**13.2 · Scene review** · [Inspect cuts, flashes, brief changes, repeats and possible breaks](ANALYZERS.md#review-markers). Keep unpaired samples on their own clock. Save the marker evidence and available partner times as CSV. The generated controls exercise short sampled sequences. No automatic cuts or changes to matching.

**13.3 · LLM AI 🧠 reports and experiments** · Inspect the largest paired preview difference with its sample coverage. Change the suggested rates, review before encoding and reopen the test from a tape. The initial proposal uses a fixed rule. The cause remains uncertain until you check the pictures and test a change.

**13.4 · Start with the decks** · The idle Report shows which source is loaded and offers the next action. For a multiplex, jump to the video selector for the missing deck. Choose **TapeDeck** to reopen a saved test. [Run the deck checks](tests/ui/deck-guide.cjs) and [compare two programs](tests/ui/ts-video.cjs) using generated clips.

**Release check** · Load, eject and replace a source, choose each program independently and compare the intended pictures. Review an unpaired picture without adding it to the score. Open the evidence behind a proposed test and approve the settings before encoding.

## Beta 14 · Saved experiments and exports

**14.1 · Keep both results in TapeDeck** · [Development build and checks](EXPERIMENTS.md#keep-both-encodes-in-tapedeck). Save a master and two encodes with their settings, sizes, versions, measurements and unpaired counts. Reopen either copy at its saved start, then save a new tape without overwriting the original.

**14.2 · Compare blind** · [Rate two encodes](EXPERIMENTS.md#compare-blind) at shared reference positions. Randomize X and Y, repeat a round, reveal the identities and save individual votes and notes. Review scene coverage and preview error separately from whole-file size, rate and runtime. Check a proposed setting against the measured result and leave missing evidence unknown.

**14.3 · Reversible edits** · [Review ranges on the reference clock](EXPERIMENTS.md#review-a-cut-without-changing-the-master). Check repeats, candidate breaks and possible coverage of gaps by another tape. Keep, remove or reorder with approval and undo. Preview silently, export the decision list and render supported local originals with aligned sound using the CLI.

**14.4 · Local renditions** · [Check two finished copies](EXPERIMENTS.md#check-an-export) for framing, size, audio, separate caption tracks, preview error and coverage. LLM AI 🧠 uses local rules to suggest settings and draft text from measured facts. Review and approve the chosen MP4 and text before saving locally. Future posting requires approval of the exact media, text, account and audience.

**Exit check** · Reopen a saved test, compare the two outcomes blind, undo a cut and verify a locally exported rendition. Confirm that cancelling sends nothing and changing the draft clears approval.

## Beta 15 · Live inputs and archive storage

**15.1 · File or Live** · [Start a bounded UDP, multicast or RTP capture](desktop/macos/README.md#monitor-a-live-transport-stream). Inspect datagram arrivals in 250 ms windows and separate continuity errors, transport flags and RTP skips. Reopen the sample to read PCR spacing or play a compatible program. A recording alone cannot recover network timing. Generated loopback tests check the [receiver](desktop/macos/tests/live-receiver/) and [Mac controls](desktop/macos/tests/live-panel/).

**15.2 · Receivers and load** · Use the [same player image](HOME.md#capture-a-feed) for a bounded HLS, RTSP, SRT, UDP or RTP recording. The Mac app includes the SRT caller. Check overload, timeouts and an optional reconnect. Only UDP and RTP report datagram timing. Run VMAF offline.

**15.3 · Primary and spare** · [Rehearse on recordings](README.md#rehearse-a-handoff) using picture timing and optional audio evidence. Preview each feed and check the suggested hold. No automatic switching.

**15.4 · TapeDeck storage** · [Save a completed recording or tape folder](https://github.com/groovybits/hls-video-gallery/blob/suite-v0.2.0-beta.15/tools/tape-archive/STORAGE.md) locally, with on-demand MinIO or to an explicit external S3 destination. Restore verifies every file against the inventory. Plan HLS intervals across discontinuities without assuming every TS chunk is independently playable.

**Exit check** · Rehearse a handoff with two feeds. Check both clocks, audio continuity, stale input, lost packets, quiet content, latency and memory limits. Save a bounded recording and restore it with the same timestamps. Automatic on-air switching stays separate.

## Beta 16 · Install, upgrade and roll back

**16.1 · Install Perception Studio** · [Install the suite](INSTALL.md) and list the four component versions directly from the manifest.

**Final brand and workflow check** · Use the same names, artwork and version labels in VideoBench, TapeDeck, Labs, the direct Mac build, demos and downloads. Follow the path from opening a tape through playback, comparison, export and reopening. Fix confusing controls and broken links before the freeze.

**16.2 · Protect saved work** · [Reopen both encodes](INSTALL.md#upgrade-the-player-and-reopen-an-experiment) with their selected cues and results. Cancelling a pending **Delete all** now aborts the write up to the point where the browser commits it.

**16.3 · Package and restore** · Verify Docker, Compose, Podman and GHCR images on ARM64 and AMD64, default one-at-a-time jobs, queue progress and configurable concurrency. Keep local files on the device in the web player. Confirm bounded resource use, malformed-input handling, interrupted jobs and isolated local services. Check desktop browsers, mobile layouts, Mac builds, Homebrew, Cargo, FFmpeg aliases and reproducible demos. Keep a matching rollback set.

**Exit check** · Install the current suite, recover a saved tape and reopen an experiment. Compare output maps, quality models, resource hashes and public release notes to the installed binaries.

## RC1 · Freeze and reproduce

**RC1 · [Reproduce the review](tests/suite/RC1.md)** · The fixed 386 comparisons reproduced the saved traces. Two held-out sources contributed a separate 68 comparisons. Neither input order produced a wrong or extra pair. Coverage and the number of comparisons with no answer are reported separately for each group.

## Stable 0.2.0 · Ship the tested set

**Released · Stable 0.2.0** · [Install the suite](INSTALL.md) and [reopen saved work](INSTALL.md#upgrade-the-player-and-reopen-an-experiment). The release uses the [RC1 frame matching results](tests/suite/RC1.md). Capturing a feed creates a bounded sample. VMAF runs on completed local files.

See [supported formats and scoring limits](NATIVE-VMAF.md), [run a repeatable experiment](EXPERIMENTS.md) or [start a home container](HOME.md).

## After stable

The [road to 1.0.0](#road-to-100) covers the video lab, saved experiments and recovery. Station rehearsal follows 1.0.0.

### Optional local model research

Compare Rust Candle on CPU and Metal with browser WebGPU and WebAssembly. Verify Intel, NVIDIA CUDA and mobile acceleration on supported systems before offering them. Check any suggested settings against measured outcomes on separate material. A model can explain an observation or propose a test. It cannot authorize commands, change a match map or substitute a score.

### One media library for broadcast and streaming

The goal is one media management system for recording, scheduling, playback and playout. A producer should be able to use the same tape, cues, captions, quality evidence and schedule for an on-air channel and an internet stream. The conversion and station rehearsals below are planned after 1.0.0. Public transmission is outside those rehearsals.

**Station rehearsal before transmission** · Schedule a program with a hard start, pre-roll, a timed commercial break, station ID and return to program. Allow join-in-progress, live holds, operator take or skip, and filler for early returns. Check exact durations, timecode, captions, audio tracks and cue boundaries before playback. Keep the preview and on-air paths separate. A missing or late item should raise an alert and take the designated slate or standby feed. Compare the scheduled rundown against an as-run log and a recording of the output. Verify SCTE-35 cue-out and cue-in timing on the transport and corresponding HLS break markers before enabling a live destination.

1. **Record and schedule.** Turn an ingest window into a tape with original clocks, service identifiers and a recording log. Build a rundown with cue points, time zones, repeats, conflicts, missing assets and fallback media. Rehearse playback before scheduled playout. Keep an as-run log and record the output for comparison.
2. **Package TS as HLS.** Map each service to its own presentation. Group synchronized renditions of the same content in a multivariant playlist. Reuse compatible encodes or create a ladder. Align segment boundaries and retain supported languages, captions, color metadata and ad cues. Follow [Apple’s HLS authoring specification](https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html) and [HLS variant rules](https://www.rfc-editor.org/rfc/rfc8216.html#section-6.2.4).
3. **Build broadcast outputs.** Select an HLS rendition and its associated tracks for a single-program TS, or multiplex several services into an MPTS. Recreate program tables, PIDs, timestamps, PCR and bitrate pacing. Map supported SCTE-35 and timed metadata in each direction. Retain unmapped data with the source and report any omissions. Validate A/V sync, captions, cues, discontinuities and picture coverage on a round trip. Preserve the source for exact restoration.
4. **Rehearse live delivery and cloud operation.** Start with file conversion, then test bounded live pipelines in both directions with reconnects, overload and failover. Measure sustained speed, latency and clock drift for each profile before claiming real-time support. VMAF stays offline. Reuse the local and S3 archives, with AWS as the first cloud deployment target. Keep storage, processing and public distribution separately controlled.

### AWS cloud encoding

Keep encoding local by default. A future AWS option could run larger experiments on temporary workers, independently of the existing S3 backup feature. An S3 save alone must never launch an encoder.

1. **Review the job.** Select approved inputs and a TapeDeck recipe. Show the region, expected compute, transfer and storage costs, worker cap, time limit and budget before asking to run it.
2. **Run the ladder in parallel.** Queue one job per rendition and launch a temporary fleet of Amazon EC2 workers. Pin the suite, encoder and model versions. Give each worker access only to its job’s inputs and output location. Start with whole-file encodes. Consider splitting one rendition only after verifying joins, clocks, captions, audio and keyframes.
3. **Collect the evidence.** Return the output, actual settings, bytes, elapsed time, cost and checksums to the original experiment. Compare the same reference times. Run VMAF only on completed files when requested. Missing or failed results stay unscored.
4. **Stop cleanly.** Bound retries and avoid duplicate outputs. Stop scheduling at the budget threshold. On cancellation or timeout, preserve finished work and terminate remaining workers. After completion, scale the fleet to zero and report ongoing storage charges.

**Acceptance check** · Compare a local and cloud recipe, interrupt one worker and resume only the missing work. Reopen the verified results from TapeDeck. Check that completion, cancellation and timeout all leave zero running workers and that no other experiment’s media is accessible.

Keep edge-case recovery research and new matching methods on separate branches after MVP. Explore a full multitrack editor after the first release. Measure cold and repeat bandwidth before a Bunny CDN trial for public player assets. Test cache invalidation, rollback and cost separately from the local media workflow. Keep production automatic switching and any upstream FFmpeg submission subject to their own engineering review.

</details>
