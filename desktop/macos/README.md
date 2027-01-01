# Perception Studio for macOS

[Downloads by platform](https://ensomnia.net/lab/downloads/) · [Install or upgrade](../../INSTALL.md#install-videobench-on-a-mac) · [Troubleshooting](../../SUPPORT.md)

**Latest direct Mac download · 2.0.0 (40.0)** · Get the [VideoBench 2.0.0 disk image](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532.dmg) and its [SHA-256 checksum](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532.dmg.sha256). Follow the [installation steps](../../INSTALL.md#install-videobench-on-a-mac) to verify it before opening it.

**[Source · VideoBench 2.0.0 · Mac build 40.0](https://ensomnia.net/lab/downloads/VideoBench-macOS-2.0.0-555c1532-source.zip)** · The [hosted player](https://ensomnia.net/lab/videobench/) is 2.0.0+b1b9da70. Internal TestFlight offers **2.0.0 (73)** on Mac Catalyst, iPhone and iPad.

**10-bit 4:2:2 to B** · Choose a local progressive source, open the delivery settings, select MP4 and choose 10-bit 4:2:2 with H.264 High 4:2:2 or HEVC Main 4:2:2 10. Choose AAC or no audio. A compatible local FFmpeg build is required. The player checks the original before accepting an 8-bit H.264 playback copy. Choose the B format card and Download to keep the original. File-backed selection can handle originals above 256 MiB when storage and playback permit. Native VMAF checks both identities but is limited to 256 MiB per input; use eligible short clips for scoring. High-precision TS and HLS are folder outputs only. Other playback measurements can describe the review copy.

Use the standalone app for **Camera**, live network tuners, local tape folders and native encoding. Install external Homebrew FFmpeg, FFprobe and Python 3 for native encoding. Available codecs depend on your FFmpeg build.

For longer RTP captures, [record to disk](#monitor-a-live-transport-stream). For file-backed output and version recall, [save to disk and inspect B](#save-a-large-file-and-inspect-it-on-b).

[Build instructions](../../INSTALL.md#build-the-mac-app) · [Web player](https://ensomnia.net/lab/videobench/)

Choose **ENC** on A or B. Check **From** and **To**, then use **Frame rate (fps)** under **Codec, color, timing and variants** to re-encode H.264 with local FFmpeg. Select an AAC bitrate to encode sound. The [browser editor](../../PLAYER.md#re-encode-h264-at-a-different-frame-rate) uses **Output fps**.

[Current browser layout](../../docs/monitor-decks.png) · [Which build do I have?](../../ROADMAP.md#available-now) · [Delivery settings](../../ENCODER-PLAN.md#delivery-editor) · [Encoding roadmap](../../ROADMAP.md#encoding-and-delivery)

## Local Candle answers

The standalone Mac download includes the Candle helper. Model files are separate.

In development builds that show **Use Candle** under **LLM AI → Models**, choose it to verify and select the saved 0.5B model. If no copy is present, the app asks before downloading the model and tokenizer. If a saved copy fails verification, the app leaves it in place and offers manual selection. An existing selection stays available if setup fails.

To use your own local files, including in builds with only a file picker, follow these steps.

1. Keep a supported Qwen2.5 Instruct Q4_K_M model (0.5B or 1.5B) and its matching `tokenizer.json` on your Mac outside iCloud.
2. Open **LLM AI → Models**. Under **Candle · local Mac answers**, click **Choose model and tokenizer…**. Choose the GGUF file and its tokenizer. Wait for the app to verify both files.
3. Select **Candle** and ask about a reading or the whole report. Check the answer against the measurements. Use **Clear selection** in Models to stop using the files.

## Record a camera take

1. Save any current work before replacing a deck. Try **Test Tapes → Quick test card → Run reel**. Look for 23 matched pairs and one gap.
2. On A, choose **Camera** beside **Tuner**. If that deck is receiving a stream, stop and keep the sample first. For an existing phone video, skip capture and use **Choose file**.
3. Check **Include microphone** for sound if needed, then **Start preview**. Allow the selected inputs. Choose **Record** and pan across a printed page. Choose **Stop**, review the clip and select **Use recording on A**.
4. For [a quick copy](#make-a-quick-copy), use **Source** for frame size and frame rate to keep the original size and timing. Compare the moving print with the wipe. [Save a local tape](#local-tapes-on-the-mac) to keep the comparison.

## Reopen a recording and compare the original

Choose **File → Recent Local Tapes** to reopen a saved experiment or find its folder. For a manual restore, select the folder containing `Tape.json`. A failed score cannot be recovered from a tape that never completed scoring.

For a local AV1 MP4, check the source information on B. When playback needs an H.264 copy, the original AV1 file remains the scoring source. Choose a matching display aspect when comparing camera recordings.

If an H.264 recording has contradictory range metadata, use **File → Prepare Camera Copy from A…** only when you can confirm the sample levels. For the supported camera profile the command verifies a separate copy, including picture and timing checks. Load the copy on A, record a new B at source frame rate, then run VMAF. If the levels are unknown, keep the original and check a known test pattern through the same capture path before scoring.

## First run

To compare local clips, use the file pickers on A and B. Keep a copy of your recordings and [save a local tape](#local-tapes-on-the-mac) before quitting.

The test card and basic comparisons work without Homebrew. [Quick encoding](#make-a-quick-copy) uses Homebrew FFmpeg, FFprobe and Python 3. See the separate requirements for [live inputs](#monitor-a-live-transport-stream) and [matched VMAF](#matched-vmaf). Developers can [build from source](#build-from-a-checkout-or-source-archive).

After comparing clips, choose **LLM AI 🧠 → Summarize**. When a finding has a suggested test, open **Plan an experiment**, select the finding and review the analyzer settings or two bitrates. You decide when to run the test.

Keep a master and two encodes together throughout an experiment. [Save both copies, rate them blind and check an export](../../EXPERIMENTS.md#keep-both-encodes-in-tapedeck). The in-app edit preview is silent. Rendering with audio requires the command-line helper and a supported master.

This build also includes **Show gaps** and [LLM AI 🧠 visual gap review](../../ANALYZERS.md#inspect-gap-pictures). The local picture and timing checks run inside the player. The optional multimodal suggestion needs a browser with the installed image model interface. This build has no bundled vision language model.

The app selects Apple Intelligence when available. Open **LLM AI 🧠 → Models** to check readiness or switch sources. On a supported Mac running macOS 26 with Apple Intelligence ready, the [on-device text model](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel) can explain a measured report in **LLM AI 🧠**. It receives your question, optional instructions and a short set of measurements. Choose a writing style and use **Send** or **Summarize**.

In a standalone Mac build from this source, open **Models → Set up AI on this Mac** to [test an installed Ollama model](../../ANALYZERS.md#use-ollama). The active engine changes only on a usable sample answer. Remembering the model name is optional. It never enables automatic summaries or starts Ollama.

In the earlier Mac Catalyst beta **1.8.27 (66)** and the standalone **1.8.30** app, Apple Intelligence automatically summarized eligible file reports when ready and selected. Turn off **Auto-summary** in **Report** or **LLM AI** to stop for this session. Automatic requests omit your draft question and media. Live inputs require a manual request. With [local Ollama](../../ANALYZERS.md#use-ollama), use **Models → Download and use** to install a preset or custom model. No model or Apple account is required for measurement.

To [compare two saved reviews](../../tools/QUEUE-TAPE.md#compare-two-saved-reviews), open a saved A/B folder and choose **Compare with tape…** in Report. The second folder is checked without replacing the active recordings. New transport reviews include the audio PID and packet share when the Mac remux retains audio.

Use **Choose file** on each deck to select the desired transport program. The Mac makes a temporary playback copy, retaining compatible audio when possible. A re-encoded playback proxy cannot be used as an original in VMAF. **Scan A** and **Scan B** on Mac inspect raw packets only.

Build 12.9 added a [two-bitrate experiment](../../EXPERIMENTS.md#test-two-bitrates) to the shared report. Local tapes can retain the cited pair and two rates. Earlier tapes open without a proposal. Open **File → New Encoding Experiment…** to [edit a recipe](../../EXPERIMENTS.md#first-run-on-a-mac), inspect [broadcast and streaming recordings](../../ANALYZERS.md) and keep local media in TapeDeck. The app retains the native encoder. It supports [portrait and rotated phone recordings for VMAF](../../NATIVE-VMAF.md#phone-recordings). It includes [scene review](../../ANALYZERS.md#review-markers), TapeDeck and [automatic analyzer defaults for TS recordings](../../ANALYZERS.md). The app uses the shared web player. The optional Candle CLI runs separately.

The Mac app wraps the [shared VideoBench player](../../lab/videobench/) in a Swift AppKit window. It uses system WebKit with native file selection and report saving. Local recordings stay on the Mac. Loading remote media, downloading models or opening an external link uses the network.

For [optional OpenAI review](../../ANALYZERS.md#optional-openai-review), quit the app and launch its executable from a terminal with `OPENAI_API_KEY` already set. Choose **Check connection** in **LLM AI 🧠**. Only **Send once to OpenAI** shares the reviewed question, evidence and optional stills with OpenAI. You can download the report without a key.

Use **TapeDeck** to open a local tape folder or save the active selection, just as in the File menu. To keep a measured A/B comparison alongside the recipe and worker readbacks, [record a new TapeDeck revision](../../tools/QUEUE-TAPE.md#reopen-a-verified-comparison). **MPEG-TS** and **VMAF** have their own tabs beside the stream and picture instruments.

For a complete [worker export](../../tools/QUEUE-TAPE.md#open-on-mac), choose **Open local tape…** on the folder containing `Queue.json`. After the app checks the recipe and all recording hashes against that index, a new window opens with the master on A and up to six encodes on B. Switch B to compare each rendition. To authenticate a restored index against a separate export digest, verify it before opening. The app’s own two-encode experiments still open both slots together.

Use **TapeDeck → Save review** to [resume this worker batch](../../tools/QUEUE-TAPE.md#resume-a-batch-review) after quitting. Reviews use a separate local folder under Application Support. Open the original export again to restore cues and see the saved measurements. Compare to decode new pictures and return to the saved position.

## Monitor a live transport stream

Choose **Tuner** beside deck A or B, or **File → Live Tuner…** (⌘L). The sheet pauses playback. Choose a bundled test below or listen to an MPEG-TS feed you have permission to receive.

**Continuous** is the default. Each deck has its own receiver. Start A, select B in the sheet, and start a second feed on a different address or port. Both rates stay visible while you inspect either feed. **Back to decks** keeps active receivers running. The deck buttons show **Live** and their tooltips show TS bitrate and packet count. Reopen either tuner to see its graphs. **Stop & keep sample** finishes the selected monitor. **Discard** stops it without saving. Closing the window discards unsaved samples and stops both tuners.

**Longer RTP recordings.** Record the transport stream to disk and allow enough free space for the full capture. Analysis follows a rolling window as recording continues. The 32 MiB limit applies to the retained monitor sample. The disk recording can grow beyond that window. For VMAF, finish recording first and check [scoring requirements](#matched-vmaf).

**Load deck A** or **Load deck B** replaces only that deck and leaves the other tuner running. **Duplicate to both** loads one recording on both decks. **Compare captures** uses each tuner's own finished recording and starts picture analysis.

### Compare two captures

1. Start with both tuners idle and empty. Leave **SPTS** selected on both. Use **UDP** or **RTP** with two different local ports. The defaults are `127.0.0.1:5000` on A and `127.0.0.1:5001` on B.
2. Choose **Test A and B**. Once both receivers are ready, the app streams each selected five-second test tape on this Mac only. After about six seconds, both decks should show **READY**. For SPTS, check that each tuner reports all 2,261 packets matched.
3. Choose **Compare captures**. The app uses Homebrew FFmpeg and FFprobe to prepare both recordings for playback. If you chose **MPTS**, select a program when prompted. Open **MPEG-TS → Network timing · IAT** and switch decks under **Receiver timing** to compare datagram arrivals.

If the test is unavailable, use **Discard** on an empty listener. To keep a live feed, choose **Stop & keep sample**. Save any recordings you need with **Save TS…** before using **Clear** on each tuner.

### Send a bundled test tape

Keep **UDP** and `127.0.0.1:5000`. Under **Test Tapes**, select **SPTS** (one program) or **MPTS** (two programs) and choose **Send & capture**. Switch to **RTP** for payload type 33. The app starts the receiver, waits for its first update, then sends the shared player's five-second reel once over a real socket. It sends up to seven TS packets per datagram at an even pace. The six-second capture allows time to start and finish. The test sets its own sender filter and leaves your normal sender and duration settings unchanged.

The default test stays on this Mac. To try multicast locally, enter a group such as `239.255.41.17:5000` with interface `127.0.0.1` (TTL 0). For an authorized LAN test, enter the group and your Mac’s LAN interface IPv4 address, choose **Test on LAN…** and confirm the destination (TTL 1). Other devices on the LAN may receive the test. The sender accepts only the two bundled reels. Off-host unicast is unavailable for tests.

Watch the live graph and packet count. If you selected a PID, **Multiplex bitrate** includes every accepted 188-byte packet across all PIDs. The app compares the recorded bytes to the reel. **Inspect packets** opens the recording with arrival timing. A match checks the path back to this Mac and cannot verify reception on other devices. **Cancel capture** or closing the window stops both the test and its capture. Returning to the decks lets the test finish.

### Capture an existing feed

1. Choose **UDP** or **RTP**. Enter the local IPv4 address and port receiving the feed, such as `127.0.0.1:5000`. For a multicast group, enter the group and port in that field and this Mac’s interface IPv4 address in the field that appears. Use a port from 1024 through 65535.
2. To restrict the sender, enter its IPv4 address and source port. Otherwise the first valid sender wins. The receiver expects complete 188-byte TS packets. RTP requires payload type 33 and keeps one SSRC.
3. Set **Alarm if peak IAT exceeds** for this tuner, then choose **Listen only**. Continuous UDP/RTP uses one socket with no session deadline. The timeline scrolls across 30 seconds in 250 ms windows. The histogram, packet counts, continuity errors, TEI flags and RTP skips cover the whole session. The rate uses up to one second of complete TS windows.
4. Hover to read an interval. Click to hold it until it scrolls off, or choose **Latest** to follow. A blank interval means there was no timing measurement. A skipped RTP sequence number can still arrive late. Socket timing includes buffering and scheduling. Kernel drops are unknown.
5. **Stop & keep sample** retains up to the latest 32 MiB of whole accepted datagrams. Earlier bytes roll out of memory. **Save TS…** writes the retained packets to a new local file. **Inspect packets** works even without playable video. Playback requires a decodable keyframe, FFmpeg and FFprobe.
6. For a matched timing report, select **Timed**, set 1–30 seconds and choose **Timed receive only**. These recordings stop at the requested duration, 32 MiB or the [receiver input limits](../../tools/transport-iat/README.md). Use **Save TS…** and **Save IAT…** before replacing the sample. In **MPEG-TS**, scan the saved TS and choose **Network timing · IAT → Open IAT report** to [find packet arrival windows](../../transport/README.md#network-timing). A rolling sample cannot be paired with session-wide timing.

**Freeze the graphs** · During continuous UDP or RTP reception, choose **Freeze** to inspect a snapshot of the last 30 seconds and the histogram at that moment. Reception, recording, alarms and session counters continue. **Resume** returns to the newest readings. Stopping or clearing the input also releases the snapshot.

**PID rates** · Before starting UDP or RTP, enter one decimal PID (0–8191) in **PID · optional**. Hover or step through **Timeline** to read the whole multiplex, full packets on that PID and its [TS payload](../../tools/transport-iat/README.md#follow-one-pid) in bits per second. A complete 250 ms window with no packets on that PID reads zero. A partial window has no rate yet. The recording still includes all PIDs.

**Arrival alarms** use complete 250 ms windows. Times mark the end of each window. A peak interarrival time (IAT) above your limit triggers one entry. A measurement at or below the limit rearms it. After data arrives, four empty windows in a row mark the tuner **QUIET**. The next accepted datagram appears as a return when its window closes. A pause in accepted traffic alone cannot establish a network failure. Each tuner keeps the latest 32 events until you clear the capture or start another.

For **HLS**, **RTSP** or **SRT**, enter a [supported stream address](../../tools/live-sample/README.md). Continuous mode shows delivery rate, PID count, packets, continuity errors and TEI flags as data arrives. These protocols do not expose per-datagram arrival timing. Stop verifies a recent clip of up to 30 seconds and 32 MiB. End of stream, a disconnect, timeouts or a failed check can end reception. **Retry once** allows one fresh attempt before media arrives. A timed capture can also retry after a disconnect. Attempts stay separate. After an SRT timeout, **First recording kept** identifies the original verified clip.

These clients need Homebrew Python 3 and FFprobe with the fd protocol. Unencrypted SRT caller support is bundled. Use trusted networks. VMAF runs only on compatible completed files.

## Compare different sizes

Load both local movies, then open **Cadence → Size & luma**. Enable picture fitting, choose the reference size or a custom target and select **Analyze**. Use Homebrew FFmpeg, FFprobe and Python 3. The [picture guide](../../PICTURE-QUALITY.md#compare-different-picture-sizes) explains the two range selectors, crop margins and output borders. The Mac reads the same plan as the CLI. The source luma counts are available through the CLI. For [matched VMAF](#matched-vmaf), leave picture fitting off to use A’s display size automatically.

## Deinterlace an input

Load the local files with **Choose file** and open **Cadence → Deinterlace**. For 25 interlaced frames per second with the top field first, choose **Top first · one per field** to compare with 50p. Leave the progressive deck on **Off**. Choose **Analyze** or **Inspect**. Step the monitor to see the retained field and source PTS. The order override appears when your choice disagrees with the flags.

Field preparation uses Homebrew FFmpeg and FFprobe. When comparing fields, load two local movies with the file pickers. Both decks use the same FFmpeg preview conversion. An Off or progressive input skips BWDIF and retains its original timing. With both controls off, the normal player stays in use. The Mac checks up to 32,000 input pictures and uses at most 256 MiB of temporary RGBA data per prepared deck. A compatible TS stream copy uses its own movie clock. To trace raw TS timestamps use the [two-file command](../../PICTURE-QUALITY.md#compare-interlaced-and-progressive-video) with one video stream. Converted playback proxies cannot supply fields.

After building the app, run `python3 -IB desktop/macos/tests/fields/compare.py` from the repository root in a logged-in desktop session. The [background harness](tests/background/README.md) checks the real WebKit comparison and CSV with generated interlaced and progressive MP4s in both deck orders. It uses a temporary test app and leaves the installed one alone.

## Open a transport recording

Use **Choose file** on A or **Choose files** on B for a local 188-byte MPEG-TS recording up to 256 MiB. Dragging a TS file onto the deck cannot grant the native reader access. Install Homebrew FFmpeg and FFprobe locally. Choose the program and track when the recording has several options. **Source tag** reports the audio language from one scan. The temporary MP4 carries that tag when the stream and program agree. Missing, conflicting or multiple labels appear as **unknown**. Listen to confirm the intended track, especially when two tracks share a language or the recording includes program changes.

The player puts H.264 or HEVC pictures and compatible AAC, AC-3 or E-AC-3 audio in a temporary MP4 without re-encoding. The list flags video-only choices. Picture starts at the first usable keyframe. Earlier sound can play before the first picture. Packets that depend on pictures before the recording began cannot be recovered. Keep the original for transport analysis.

If this Mac cannot decode that copy, you can choose a temporary H.264 preview. The app checks the picture times and labels the converted deck. Measurements on this preview describe the converted video. Choose the original instead for VMAF, encoding or saving an archive tape.

The **MPEG-TS** tab now graphs the original recording automatically after selection. **Scan A** or **Scan B** reads packets alone and also works with video the Mac cannot play. Select a program or PID to inspect its traffic without changing playback. The graphs use complete packets and mark a partial final packet separately.

In the hosted web player, the MPEG-2 TS VMAF check used a Test Tapes master. For packet analysis, open the TS directly. **Streams → Open transport report** on both platforms still reads a report from the [recorded transport reader](../../transport/README.md). Use the original TS files to verify that report. A program copy does not include the source packet counters or cue data.

## Open an AV1 MP4

Choose a local AV1 MP4 on either deck. Newer source builds also check track descriptions in the middle of the file. If native playback fails, the app uses Homebrew FFprobe to confirm the codec before FFmpeg makes a temporary H.264 playback copy. It checks the picture and audio timestamps. The original and the copy can each be up to 256 MiB.

A filename ending in **(AV1 playback).mp4** identifies the temporary copy used for playback and preview measurements. **Run VMAF** reads the original AV1 file when it meets the [scoring requirements](#matched-vmaf). Encoding also reads the original. Keep it in place and unchanged while you work.

## Make a quick copy

Choose **ENC** on A. Pick a local SDR MP4, MOV or a supported recording with its video program selected in A and choose **Smaller file**, **Balanced** or **Fine detail**. The Mac presets use CRF 28, 22 and 17 respectively. Open **Codec, color, timing and variants** to adjust the interval, codec, frame rate, size and audio or add variants. Choose **Record A → B** or **Replace B**. A keeps the original.

Quick encoding requires Homebrew Python 3, FFmpeg and FFprobe. Start with 336 MiB free on the temporary volume. The app keeps one to six temporary MP4s with a combined limit of 48 MiB. Choose **Save MP4** to keep the active copy. Check the preview in **Report** or choose **Run VMAF** for [compatible short MP4s](../../NATIVE-VMAF.md). For larger jobs and reusable output folders, choose **File → New Encoding Experiment…**.

## Save a large file and inspect it on B

**Save from B without replacing it.** Pick an original local MP4 or MOV on B. Open **ENC** on B and leave **From** and **To** on B. Choose **Advanced settings**, check the preset and choose **Encode B to folder…**. Confirm the source name in the folder sheet. This uses the same local encoders as A. It creates a new delivery folder even with A empty. Playback copies, dropped files and selected TS programs are excluded. If the file changes, select it again. Use **Return to Mac settings** for a quick replacement on B.

**Save from A and load B.** Choose a local MP4 or MOV on A. Open **ENC → Advanced settings** and pick a supported single-file MP4, MOV, MPEG-TS, MXF or WebM preset. Use **Save to file & load B…** and choose the parent folder. The app writes the result into a new delivery folder, checks it and puts file details on B. Use **Encode to folder…** if you want to keep B unchanged or deliver an HLS package.

**Compare saved versions.** Keep A in place and use **Save to file & load B…** twice. The picker on B shows up to eight successful saves in this window, newest selected. B1 and B2 refer to the order you saved them, even if both files are named `output.mp4`. Selecting one checks it again and shows its file details. For playback, choose **Open picture** and pick the file from that delivery folder. For VMAF, a checked AV1 review MP4 or complete AV1 WebM can use its saved original directly.

**Check a saved transport stream.** For MPEG-2, the labeled review copy is for playback. Preview measurements describe that copy. For a progressive H.264, HEVC or MPEG-2 TS up to 256 MiB, look for the program number, video PID and the message that VMAF uses the saved TS. You can score the original without opening the picture. With **Analyze on load** and **VMAF after analysis** enabled, closing the encoder or selecting a verified version requests a comparison. If B says **Stats only**, keep the file and inspect its program in **MPEG-TS**. [What the Mac checks](../../NATIVE-VMAF.md#saved-transport-streams-on-mac).

If the file has changed or moved, B keeps its current selection. Replacing or ejecting either deck outside this workflow, reloading the player or closing the window clears the list. The files stay on disk, including older saves that leave the list.

The saved file is outside the temporary deck’s 48 MiB allowance. This route needs Homebrew FFmpeg, FFprobe and Python 3, enough free disk space and a job that finishes within six hours.

### Keep part of a recording

In **Advanced settings**, choose progressive H.264 in MP4, 8-bit 4:2:0, with AAC or no audio. Omit separate captions. Choose **Save to file & load B…** and pick a folder. During encoding, you have two choices.

- **Stop and save partial MP4** lets FFmpeg finish buffered frames. VideoBench checks the file and decodes it before saving `partial.mp4`. Check the duration on B. A stop close to the end can keep the whole clip. Use a trim when the endpoint matters.
- **Cancel encoding** discards unfinished work and keeps the previous B. If the file was already saved, the message gives its folder. The file stays there even if you cancel the review.

After a stop request, FFmpeg has 30 seconds to finish. VideoBench allows five minutes for the decode check. If either step fails or times out, the unfinished file is discarded and B stays unchanged. Letting this MP4 encode finish normally saves `output.mp4`.

B shows the reported frame dimensions, video and audio codecs, duration, file size and average file bitrate when available. **Show still** asks FFmpeg for the first picture. **Open picture** checks whether the player can open the saved movie. You can keep the file and read the statistics even if neither picture option works. These figures describe the saved file. They do not establish playback, audio continuity or picture quality.

**Save a checked AV1 MP4 in a standalone Mac source build.** Choose [AV1 review for B](../../PLAYER.md) and **Save to file & load B…**. This uses the local FFmpeg tools and checks the private file before saving. B opens with file statistics. Keep the local reference on A. Close the encoder to start VMAF on the original `output.mp4` with **Analyze on load** and **VMAF after analysis** enabled. Choosing a saved version on B can start the same check. You can also choose **VMAF → VMAF options → Run VMAF** manually. The 256 MiB file limit is separate from the 48 MiB direct playback limit. Review still requires up to HD, 120 seconds, 3,600 pictures and 4 MiB per video sample. A failed file check leaves B intact. Keep the master if the source uses an audio or caption track you did not select.

**Which file does VMAF use?** When the Mac delivers an AV1 MP4 to B with a separate H.264 playback copy, the VMAF dialog identifies the original as the measurement source. Keep both decks selected. The note applies to that delivery and clears when you eject B or choose another file.

**Saved AV1 WebM in a standalone Mac source build.** Complete AV1 WebM files up to 256 MiB support the same automatic and manual checks. The Mac verifies the current saved file against the report even if WebKit cannot play it. **Open picture** is optional. If your build specifically asks you to pick the file, select the original from its delivery folder. Both files still need to pass the native decoder and VMAF input checks.

In development builds, if **Open picture** cannot show the first frame, the Mac can still offer **VMAF** for a verified, complete MP4, MOV, WebM or MXF delivery on B. Keep a local reference in A. Open **VMAF → VMAF options → Run VMAF** to request a check of the two original files. Each file must fit the native 256 MiB limit and pass the usual codec, picture and color checks. A preview, still or successful file selection alone cannot establish a score.

This fallback leaves B in statistics mode. Playback, encoding from B and saving B to a tape still need a playable picture. For files that require a picker, trying **Open picture** again clears the previous picker selection for scoring. This fallback excludes partial recordings. Saved TS files use the separate program and video PID checks described above.

To archive a local tape, first open a compatible movie on B or eject B to archive A alone. Ejecting a disk-backed file leaves it in its delivery folder.

## Select an experiment interval

Choose **File → New Encoding Experiment…** and enter a start and length in whole seconds. Check **To end** to process the rest of each master. Start at zero with **To end** for the whole file. The same interval applies to every encode in the batch. If it exceeds 100,000 frames per master, choose a shorter interval. The runner rejects oversized selections without truncation.

## Choose the codec, pixel format and rate per encode

Choose **H.264** (libx264) or **HEVC** (libx265) for each row. Both offer 4:2:0, 4:2:2 and 4:4:4 at 8 or 10 bits when supported by your installed FFmpeg. Older recipes default to H.264 with 8-bit 4:2:0. A higher bit depth or more chroma samples cannot recover detail missing from the master. Use SDR video. These settings apply to the experiment encodes only.

Choose **CRF** for a quality setting from 0 to 51, or **Target kb/s** for an average video bitrate from 1 to 1,000,000 kilobits per second. A target of 1000 means 1 Mb/s. Actual bitrate can vary, especially during short clips. Each row saves just the selected mode and value. You can mix modes in a single experiment. Earlier recipes reopen in CRF mode.

## Set output size, frame rate and audio

Switch to **Size, FPS & Audio** in the experiment editor. The same six rows stay in place. Leave width and height blank to keep each master's size, or enter both in pixels (16–3840 wide and 16–2160 high). Use even dimensions for 4:2:0 and even width for 4:2:2.

**Source** keeps the original frame timing. Pick a fixed frame rate to test dropped or repeated frames. For example, 30000/1001 is about 29.97 fps. Choose **Silent** for a video-only encode or an AAC bitrate from 96 to 320 kb/s if the master has audio. The same choices are saved for repeat runs. Older settings keep the source size and timing with silent output.

## Repeat an encoding experiment

Choose **File → Repeat Encoding Experiment…** and select a completed Mac or CLI run folder. Supply the original master or batch and a new destination. The saved settings open in the editor. After changing a setting, open the report to compare encodes by slot. The [shared runner](../../EXPERIMENTS.md#repeat-a-saved-experiment) checks the master files by content and keeps both runs.

## Empty edits and real black pictures

A video track can start later than the file clock. In one test, AVFoundation supplied a black picture at zero even though the first recorded picture was at 2 seconds. The Beta 9 reader checks the track’s empty edit intervals before counting pictures. A real black frame still counts, including one at the exact end of an empty edit. The source clock stays intact.

Run the [reader check](tests/movie-reader/edits.py) from the repository root on macOS with Swift, Python 3, FFprobe and FFmpeg with libx264, libx265 and v210. Choose the second command to include exports in a temporary test window, using the player assets from a matching preview build. It supplies the file choices. Add `--keep NEW_DIRECTORY` to keep the six silent clips for display checks.

```sh
python3 -IB desktop/macos/tests/movie-reader/edits.py
python3 -IB desktop/macos/tests/movie-reader/edits.py --app desktop/macos/build/VideoBench.app
```

| Generated control | Result on Apple silicon, macOS 26.6.2 |
| --- | --- |
| H.264 black video, with and without a two-second delay | The old reader returned 13 pictures on the delayed copy. The corrected reader returned all 12 coded black pictures on each copy, with identical preview bytes and no extra row. |
| [Timing chart](../../tests/suite/cadence_hdr.py) with PQ and HLG tags in 10-bit v210 MOV and HEVC MP4 | Each of the four clips went from 46 preview pictures to the 45 timestamps in FFprobe. The first was at 2 seconds. The 500 ms interval between pictures remained visible. |
| Two 16 fps encodes of the same two seconds of motion | All 32 rows matched the expected sample numbers and clocks at zero offset, then with the delayed encode on B and on A. The offset changed to +2 seconds and −2 seconds. Hash distances, preview MSE and PSNR stayed the same. |

The preview uses 8-bit sRGB. The test checks motion and step order on synthetic patterns. It does not measure panel luminance, certify HDR color or verify an actual Spaces gesture. For [native VMAF](../../NATIVE-VMAF.md#which-clips-work), compare BT.709 SDR files or run the separate signal check on two compatible 10-bit HLG files. The HLG result cannot predict HDR viewing quality.

## Local tapes on the Mac

Open **Report → Check export** on a pair to compare destination requirements, review the text for each copy and [save the selected MP4](../../EXPERIMENTS.md#check-an-export) with a separate local review.

In **Picture → Edit reference A**, preview an edit, approve or undo each operation and export a decision list. The monitor plays a silent preview. Use the [local renderer](../../EXPERIMENTS.md#render-an-approved-list-locally) from the checkout for a supported master with sound.

After measuring both copies or reopening a measured pair, choose **Ratings → Compare blind**. Rate X and Y, repeat, then reveal both identities. [Save the review](../../EXPERIMENTS.md#compare-blind) to keep notes outside the measurement report. New paired jobs retain the elapsed FFmpeg time. Earlier tapes can leave it unknown.

[Save a two-encode run](../../EXPERIMENTS.md#keep-both-encodes-in-tapedeck) from **TapeDeck → Save both encodes…**. Choose a private folder with space for all three files. This action is available for a verified two-copy job created in the player or a reopened two-copy tape. **Open local tape** checks the files before loading both slots in a new window. To make a new branch, change the cue, compare again and save to another tape. Earlier builds can still read ordinary active-only tapes.

**Save just the active decks**

1. Use **Choose file** to select a local MP4, M4V, MOV or WebM. Set the start on either deck and choose an analysis length. If you loaded several encodes in B, select the one you want to keep. Compare first to include a preview map.
2. Choose **File → Save Local Tape…** and select a private destination folder. **Save Copies** creates a new folder. It stores the complete active files even if you inspected a short excerpt. Allow enough room for both. **Show in Finder** reveals that new folder.
3. Quit and reopen the development app. Choose **File → Open Local Tape…** and select the folder containing `Tape.json`. It opens in another window after checking the media. The original clips can be offline.
4. Check the cues and saved warnings. Play or compare to compute a new report. The earlier sample times, pair indices and flags remain in `Tape.json`. Export a separate CSV to keep detailed measurements. Ratings, native VMAF reports, inactive encodes and live playback position are outside this tape format.

The folder contains ordinary unencrypted copies and the original filenames. Choose local storage if you want the folder to remain on one device. Moving a tape into a synced folder can copy the media elsewhere. To remove a saved tape, move its entire folder to Trash in Finder. Clearing the player only clears the window.

### Test the Mac tape workflow

Run from this directory with the macOS build tools, FFmpeg with libx264, Python 3 and a logged-in desktop session. Use a fresh build folder.

```sh
sh tests/tapes/check.sh
python3 -B build.py --preview --arch "$(uname -m)"
python3 -B tests/tapes/run.py build/VideoBench.app
```

The storage check covers cancellation, partial copies, changed files, links, malformed metadata and single-deck tapes. The second test runs a hidden WebKit test copy in separate processes with generated two-second, 16 fps clips. It exercises both the legacy active selection and a real two-encode job. It removes the generated originals before reopening, switches the selected variant and checks the media and preview evidence after another save. The test supplies the file and folder choices.

## Matched VMAF

Load two compatible completed files in A and B, then choose **VMAF → Run VMAF**. This requires a Homebrew FrameAlign build with `--vmaf`, the matching FFmpeg filters, FFprobe, Homebrew Python 3 and libvmaf with the 3H model. Use **Open a saved report → Choose report…** for a previous player or FrameAlign report.

Try the **Alpine light** 360p and 180p MP4s in A and B. The app scales B to A’s display size before scoring ordered matches. To change the target, crop or kernel use **Cadence → Size & luma**. A tagged full-range input can be mapped to limited range. For missing tags, confirm limited-range BT.709 SDR only when known. The public demo pair is recognized by content hashes.

Supported containers include MOV, MP4, WebM, Matroska and MXF. Select progressive BT.709 SDR or a pair of tagged 10-bit HLG clips. Review the [working grid, precision and HLG limits](../../NATIVE-VMAF.md#which-clips-work). The HLG diagnostic compares base-layer code values only.

The app allows one native VMAF run across all windows. Changing a deck or closing the window cancels it. The bridge ignores shell settings and rejects paths supplied by the page. Work files are temporary. The native command has a five-minute deadline and the app accepts at most 4 MiB of validated JSON.

To check a development binary from this directory, use generated MP4s that meet the requirements above. The test runner takes an explicit trusted binary for testing only. Ordinary builds always use the fixed Homebrew installation.

A separate Apple silicon test target built with `VMAF_DEVELOPMENT` uses a development-only app identifier and title. It requires the CLI in `Contents/Helpers/framealign` to match the digest in the signed app metadata. That helper is outside the WebKit server. This test target still needs the local FFmpeg, Python and model dependencies. The ordinary build and its `--preview` option never enable it.

```sh
scratch=$(mktemp -d) || exit 1
xcrun swiftc -target "$(uname -m)-apple-macos14.0" Sources/VMAFJob.swift tests/vmaf/main.swift -o "$scratch/test"
"$scratch/test" /path/to/framealign reference.mp4 encode.mp4
```

## Earlier builds

**Standalone Mac 1.9.0 · build 37.0 · player `b8f56a58`**

**[Download VideoBench 1.9.0 for Mac · DMG](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58.dmg)** · [SHA-256 checksum](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58.dmg.sha256) · [Source for build 37.0](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58-source.zip) · [Source checksum](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58-source.zip.sha256)

The following notes describe historical builds. For this checkout, go to [Build from a checkout or source archive](#build-from-a-checkout-or-source-archive).

## Beta 8.1 · Mac build 8.1

The Mac app bundles the same player files as suite `0.2.0-beta.8.1`. The picture monitor stays in place as the chart values change. The app retains its existing bundle identifier. Finder shows `0.2.0` with build `8.1`.

Use **Report** to export a comparison you want to keep on the Mac. The app chooses a new local server port at launch. WebKit treats different ports as separate storage origins, so browser saves cannot reliably carry over between launches.

## Beta 8 · Mac build 8.0

Build 8.0 packages the shared Beta 8 player and matcher from this checkout. The bundled manifest records the suite version `0.2.0-beta.8` and hashes for the player files. Finder shows `0.2.0` with build `8.0`. The standard build keeps the existing application identity. Use `--preview` for a separate installation.

The new timing reports and output controls are available through the matching FrameAlign and FFmpeg tools. The Mac app uses the shared browser player for comparison and installed tools for encoding experiments. The separate tape archive preview, physical Spaces testing and on-device iPhone checks remain outside this release.

## Earlier preview 7.3

Choose **File → New Encoding Experiment…** to [run a local sweep](../../EXPERIMENTS.md). The experiment uses installed tools. The comparison player is bundled. Keep the app open and the Mac awake. For background comparison use the native picker on both decks.

The native picker now recognizes WebKit’s rounded file timestamps while checking the original file identity. A hidden-window test with real local files retained 32/32 pairs, then 32/32 with a different encode and the same reference. Both directions retained 240/240 on a high-rate control and 228/228 after a 12-picture cut. The test did not simulate a Spaces swipe. This preview includes 37 shared player assets and uses a separate app identity.

## Earlier preview 7.1

The universal local preview includes the shared Beta 7 player. The package and loopback checks verified all 36 assets, both executable architectures, byte ranges and idle timeout. This ad hoc test build has its own app identity. Physical Intel operation and public distribution are unverified. Use the native picker for local media. The [optional browser experiment](../../tests/ui/PREVIEW.md) is separate.

## Background comparison in Preview 6.6

Use **Choose file** on each deck for a local MP4 or MOV. Choose **Compare** or **Inspect** and switch apps. You can cover or minimize the window. Leave VideoBench running and the Mac awake. Return to see the report or export CSV. **Stop** ends the job and discards incomplete results. The Streams panel identifies the Mac decoder and shows the decoded picture count separately from the retained sample count.

The app uses AVFoundation on a serial queue per window. The native picker authorizes each file for that window only. The page receives small batches of RGBA previews and original presentation times. It cannot pass an arbitrary path to the decoder. The application holds a macOS activity for the job and releases it when work ends, the page navigates or the window closes. It allows normal computer sleep. The shared player still handles alignment, the memory-limited timeline overview and the CSV.

For original playback, WebKit may stop rendering muted video while covered. The transport keeps time and lines up both decks when you return. This display clock never supplies comparison times. The original audio controls still select the listening deck.

The native path handles supported single-video-track MP4 and QuickTime files up to 4K UHD pixel count. Use the file picker for background access. URL clips, unregistered drops, WebM and files that require browser decoding still need a visible window during capture. Keep the regular website tab visible for browser analysis. The preview is 8-bit RGBA. Color and HDR fidelity require separate validation. Results below concern picture identity and timing.

### Measured on Apple silicon

* In a [native test window](tests/background/) the app was inactive and hidden. Cancellation exposed no partial result. A second comparison returned all 32 expected pairs without timing errors or capture warnings. Matched playback advanced and both original decks resumed together after the window returned.
* The same hidden-window test compared late four-second excerpts of [two numbered portrait files](../../tests/ui/IPHONE.md) at 60000/1001 fps. Both orders returned 240/240, then 228/228 after a real 12-picture cut, with exact source times and offsets. These are generated controls on a Mac. These results cover Apple silicon only.
* The [decoder checks](tests/movie-reader/check.py) compared 1,439 and 1,499 full-file timestamps and picture numbers separately against FFprobe and the encoded markers. They also cover rotations, variable frame rate, an optional 10-bit HEVC SDR input, exact excerpt boundaries and rejection of multiple video tracks. These counts describe decoding, not whole-file pair accuracy.

### Development revisions

* **6.6** includes the [capture counts](../../tests/ui/CAPTURE.md#what-the-browser-counted) and the [resume correction](https://github.com/groovybits/videobench/commit/6e739a6a48bba6003c0092c3087aeebbf464b98b). An earlier hidden-window trial left one deck 188 ms behind after returning. The player rechecks the muted deck against the audible one for the first 600 ms. Three fresh Apple silicon launches passed hidden comparison, cancellation and resumed playback. Both orders passed the late excerpt and cut checks above. Browser fallback reports the retained sample count separately from the browser total when they differ on a full capture. Missing presentation numbers and browser drops stay visible. The Mac decoder and the suite version are unchanged.

* **6.5** uses the shared player at `bd8aefc` and the native source at `924d1c3`. This local preview keeps the coordinated suite version at Beta 6. The full Beta 7 release still requires its other checks.

* **6.3** at `fdca3e3` reproduces the 33 player files from the hosted Beta 6 layout at `04ee177`.
* **6.4** includes the shared capture changes at `fbc35ed`. The suite version remains Beta 6 until the coordinated release. The experimental MP4 reader stays in the test harness. The native window uses WebKit playback.

## Build from a checkout or source archive

**Local build defaults** · Check `build.py` for the default app version and build number. Check the embedded player revision in the [release manifest](#one-player). Store builds are numbered separately.

For local answers with the optional native runner, follow the [universal Candle build and paired source checks](../../tools/DEVELOPER-ID.md#optional-native-candle-helper). The helper runs only with the same verified signing team as the app. The build does not include model files. In a signed build, open Models, choose the model and tokenizer, then ask about a measured reading or the whole report. The numbers remain available without loading a model.

Use macOS 14 or later, Apple Command Line Tools with Swift, Python 3.12 or newer, CMake, pkg-config and Rust 1.74 or newer. The universal build needs both Rust targets. With rustup, use `rustup target add aarch64-apple-darwin x86_64-apple-darwin`. A single-architecture preview only needs the matching Rust target. Start at the repository root. No player downloads, website credentials or Git history are needed.

```sh
mkdir -p desktop/macos/build/sources
curl -fL https://ffmpeg.org/releases/ffmpeg-9.0.1.tar.xz -o desktop/macos/build/sources/ffmpeg-9.0.1.tar.xz
curl -fL https://github.com/Haivision/srt/archive/refs/tags/v1.5.7.tar.gz -o desktop/macos/build/sources/srt-1.5.7.tar.gz
python3 desktop/macos/tests/test_assets.py
python3 desktop/macos/build.py
python3 desktop/macos/scripts/test-server.py
python3 desktop/macos/scripts/package-app.py
```

With Homebrew FFmpeg installed, run `sh tests/delivery/check.sh` from `desktop/macos` for generated delivery checks, including Stop and save, late cancellation and independent decoding. With Playwright installed, run `node tests/ui/saved-file-b.cjs` from the repository root and repeat with `VIDEOBENCH_WEBKIT=1` to exercise the controls with a simulated Mac bridge.

Run `sh desktop/macos/tests/arrival-alarms/check.sh` from the repository root to check [arrival alarms](tests/arrival-alarms/main.swift) offline with Swift. Generated UDP and RTP reports exercise threshold crossings, silence, recovery, overlapping windows and separate tuner limits. This check needs no app build or network connection.

The signed receiver is built from [transport-iat](../../tools/transport-iat/) and placed in `Contents/Helpers` outside the player. No Rust installation is required to launch a built copy. To check the receiver and controls, run `python3 -IB desktop/macos/tests/live-receiver/check.py` and `python3 -IB desktop/macos/tests/live-panel/check.py`. These checks use generated video, FFmpeg with libx264 and local loopback sockets. Set `LIVE_LONG_CHECK=1` for the receiver check to run beyond 35 seconds. The panel check exercises both bundled signals, TTL 0 multicast on `127.0.0.1`, simultaneous UDP and RTP, returning to the decks during reception, A+B and replacing just B. Use `python3 -IB desktop/macos/tests/stream-receiver/check.py` for local HLS and RTSP fixtures.

The build checks both archive hashes before extracting and signing the SRT library. For an offline build, point `GVB_SRT_SOURCES` at the two previously downloaded archives in one directory. The app includes the build script and notices in `Contents/Resources/Receivers/Notices`.

Find the app and the locally signed ZIP in `desktop/macos/build/`. Open the app there for a manual smoke test. Nothing is installed automatically. For a single architecture, pass `--arch arm64` or `--arch x86_64` to the build. For a separate output use `--output-dir dist`, then pass `--app desktop/macos/dist/VideoBench.app` to the two scripts. The default build verifies both architecture slices. Execution tests apply only to the host architecture.

This local build produces an ad hoc signature. Use a checkout outside iCloud Drive for direct signature checks. Finder can add metadata to the outer app after signing. Packaging copies the file contents and Unix modes to a temporary directory, then verifies the strict signature and assets both there and after extracting the ZIP. The [public Mac download](../../INSTALL.md#install-videobench-on-a-mac) goes through separate [release signing and notarization](../../tools/DEVELOPER-ID.md).

## One player

Make changes under `lab/` and run the normal [browser checks](../../tests/ui/). Rebuild the app after each change. The build uses the same file list and matcher checks as [tools/verify.py](../../tools/verify.py), including WebAssembly, notices and corresponding source. Keep generated bundles and copied player resources out of Git.

`Contents/Resources/release-manifest.json` records the suite version, matcher and content hashes. Its revision identifies the exact player files even between suite tags. The asset manifest is reproducible from those files. Compiler and signing output may vary by toolchain. To catch stale resources without rebuilding, run

```sh
python3 desktop/macos/scripts/stage-assets.py --check desktop/macos/build/VideoBench.app/Contents/Resources
```

The shell serves only bundled assets on a random loopback port with a per-launch path. It never maps selected clips to HTTP paths. The server test runs without opening a window. It checks access rules, ranges, timeouts and the contents of every asset.

## Playback and exports

Run the moving test card demo and check that B skips sample 10 of 24. Try both file pickers, switch sound from A to B, scrub, open Tools, save a CSV, then cancel a second save and close the window. For a full-length test using two **different encodes of the same zero-based sequence**, export the pairs report and compare it with both decoded timelines using FFprobe.

```sh
python3 desktop/macos/tests/check-export.py pairs.csv reference.mp4 encode.mp4 --require-clean
```

Without `--require-clean` the check reports clip-wide warnings separately from timestamp coverage. A warning repeated in every row describes one clip. The check cannot establish pixel identity. Use the [capture tests](../../tests/ui/) for picture controls. Original playback and fallback capture use WebKit. To test native analysis from the checkout on a logged-in Mac, use the following commands with FFmpeg, FFprobe and Node installed.

```sh
python3 desktop/macos/tests/movie-reader/check.py
python3 desktop/macos/tests/background/run.py --phone
```

For an automated smoke test, install Playwright with WebKit, Node 20 or newer, FFmpeg and FFprobe. Run the following after the server check.

```sh
node desktop/macos/tests/player.cjs
```

The headless browser opens the actual bundled server, checks the 23-pair demo, then compares two generated four-second clips and downloads a report. Pass two same-clock MP4s to repeat with other controls. Add `--require-clean` to fail on a capture warning. The browser test does not exercise native dialogs.

### Test worker review recovery

Use the four-encode test export from [the interruption test](../../tests/queue/restart.py). From the checkout root run the following with the generated export folder.

```sh
python3 -IB desktop/macos/tests/reviews/check.py /tmp/vb-recovery/export
```

The test runs the storage checks and opens a hidden WebKit window twice. It compares the generated master with two encodes, quits, restores the selected slot and checks both positions after decoding again. It uses temporary copies and a separate review directory.
