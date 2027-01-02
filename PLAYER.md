# Using VideoBench

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install](INSTALL.md) · [Test tapes](#run-a-demo-without-bringing-a-clip) · [Camera](#compare-a-camera-recording) · [Playback](#get-started) · [Quality](#full-resolution-quality) · [Help](SUPPORT.md)

[Desktop controls](docs/monitor-decks.png) · [Phone controls](docs/monitor-phone.png) · [H.264 settings](docs/encode-options.png) · [Which build do I have?](ROADMAP.md#available-now) · [Encoding options](ENCODER-PLAN.md#delivery-editor)

## Check the output

- **Check a browser answer.** In **LLM AI**, ask about a measurement on the loaded tape. The measured answer stays visible. A verified browser suggestion appears below it. If writing stops, read the reason beside the answer. You can continue using **Measurements** without a model.

- **Find out why the picture is silent.** When a selected MPEG-TS program has only an unsupported audio track, the player shows its type and packet identifier (PID) before playback. A program with no listed audio gets a separate message. If several tracks include AAC, choose one under **Listen A** or **Listen B**. Choose the track to save separately under **ENC → Audio to keep**.
- **Keep the selected audio language on Mac.** The standalone Mac writer checks the selected track’s language in direct H.264 and HEVC MP4 exports, including temporary movies for B. For H.264, **Stop and Save** checks the partial file under its final name. A track with no declared language can still carry sound.

- **Check the audio before saving.** In the standalone Mac editor, open an original MP4 or MOV. Advanced settings list the selected audio track and the tracks that will be left out when the file can be read. Check the index even if both tracks have the same language. If a requested track is missing, choose another or select **No audio**.
- **Read the finished picture settings.** After a supported browser HEVC MP4 encode, open **Output details → Video** for the level recorded in the file. This can differ from the level requested from the encoder. The original codec identifier stays visible.
- **Keep the previous result handy.** After a browser encode, you can reopen the external FFmpeg choices without losing the Save action for the current take.

The standalone editor changes apply to builds made from this source. Installed Mac apps and TestFlight update separately. Browser HEVC still requires a compatible encoder and a confirmed color format. Inspect the actual output before delivery.

## What can I do on this device?

Start with **Test Tapes → Quick test card → Run reel**. Check for **23 matched pairs**, turn on **Gaps** to find the extra A picture, then open **Report → Save CSV**. The file has one row per matched pair. A missing score is different from a score of zero.

| Task | Web app, including Windows and Android | iPhone and iPad app | Full Mac app |
| --- | --- | --- | --- |
| Compare a phone recording | Choose a playable local file | Choose from Photos or Files | Choose a local file |
| Record a camera take | **Capture** when available | Use the phone’s Camera app first | **Camera** beside **Tuner** |
| Capture a screen | **Capture** if the browser offers screen sharing | Import a saved recording | Import a saved recording |
| Make a smaller B from A | Supported H.264 encoder in the browser | Supported device encoder | [FFmpeg, FFprobe and Python 3](desktop/macos/README.md#make-a-quick-copy) |
| Check a broadcast | Inspect a recorded TS or compatible public HLS | Try an included MPEG-TS reel | [Tune two live feeds](desktop/macos/README.md#compare-two-captures) or open a file |
| Save a comparison | TapeDeck in this browser profile | TapeDeck in the app | [Local tape folder](desktop/macos/README.md#local-tapes-on-the-mac) |

These are the controls to look for. Device, codec and permission checks can limit them. [See the tests and their limits](#what-the-tests-cover) or [choose an installation](INSTALL.md).

## Compare a camera recording

**Try a slow pan.** Film five seconds of a bookshelf or a printed test chart. Hold still for a moment, then pan across the lettering. To check sound too, clap once in view with audio enabled. Compare an encode of this same take so that motion and timing match.

* **Phone or saved file** — Record with the phone’s Camera app, then choose the file on A. Tap the slot itself to open the picker. Try a short H.264 MP4 or MOV if the original cannot play. In the iPhone and iPad app the system picker handles imports.
* **Supported browser** — Open [VideoBench over HTTPS](https://ensomnia.net/lab/videobench/) and select **Capture** on A. Choose **Default camera or webcam**, **Front camera** or **Rear camera**. For a software demo, choose **Screen, window or tab** if offered. Check what is visible before sharing a window.
* **Full Mac app** — Use **Camera** on A while the deck’s network tuner is idle. [Use Tuner for a stream](desktop/macos/README.md#monitor-a-live-transport-stream).

For a live take, save any work on A before replacing it. [Capture stays on this device](SECURITY.md).

1. Select **Include microphone** for sound. It starts off. Screen sharing has a separate **Include shared audio if available** option.
2. For a short clip, leave storage unchecked. This mode stops near 256 MiB. For longer takes in a browser with this feature, choose one of the following before starting the preview.
   * **Record MP4 in browser storage** writes parts as you record, within this site's quota. Choose the browser default or a bitrate target. Recording can stop early if space runs low or the estimate becomes unavailable. Browser cleanup or eviction can remove saved takes. Save a separate copy of footage you need.
   * **Choose folder to record**, where offered, writes to a new recording folder on the selected volume. Check free space yourself. The browser cannot measure this volume's reserve. Keep the files together, including the recording index.
3. Choose **Start preview** and grant access only to the inputs you want. The preview is muted. Leave the tab open and visible. Press **Record**, then **Stop**. Wait until the recording has been checked.
4. Review the take. Choose **Save clip** to keep a separate copy if offered. **Use recording on A** replaces the deck. **Discard** leaves it alone.

Choose **Keep in browser** when offered to reopen from **Saved in this browser** in the same profile. After an interruption, choose **Check interrupted recording** or **Open recording folder** and select the individual take. If a partial MP4 is available, only confirmed material is included. Check the ending. A failed or incomplete recording may have no recoverable media. Long captures still depend on browser support, available space and write speed. They do not change playback, analysis or encoder limits.

**Check the framing before you encode.** In builds with the camera framing update, **Start preview** shows the picture dimensions and aspect ratio once the browser reports them. For example, a 640 × 480 camera gives you a 4:3 picture. In **ENC**, keep the source size to avoid bars on that recording. If you choose 640 × 360 instead, the copy keeps all four edges, with a 480 × 360 picture and 80 black pixels on each side. A wider source in a narrower frame gets bars above and below. The bars are part of the saved video.

Some recordings use rectangular pixels. The direct H.264 MP4 reader can convert supported upright progressive material to square pixels when the movie and video headers agree. A 720 × 576 picture can represent 4:3 or 16:9. If the player cannot verify the shape, check the original recording and export a square-pixel copy with the correct display ratio. To repair an older stretched copy, start from the original.

With the recording on A, [make a copy on B](#record-a-copy-on-a-phone-or-in-a-browser), use the [Mac encoder](desktop/macos/README.md#make-a-quick-copy) or load your own encode. The report starts automatically for supported local files. Pause on a matched picture while the camera is moving and drag the wipe across the letters. Open **Audio** to inspect the clap if both files have sound. Check that you have the same scene on both decks before interpreting a gap or low score.

## What has been tested?

| Check | Evidence | Limit |
| --- | --- | --- |
| First comparison | The [keyboard walkthrough test](tests/ui/first-run.cjs) checks pair 10, the gap and all 23 CSV rows. | The short card exercises preview matching. Use **Heavy compression** for a full-file quality test. |
| Test tapes | [Six signal pairs](tests/ui/check-diagnostic-reels.py) passed local decoding and timing checks. In [Pulse](DEMO.md), A and B have the same 120 pictures with the stereo channels reversed. | This verifies the test files. To check playback, watch the channel meters and listen at low volume. |
| Camera and sound | [Capture tests](tests/camera-input.mjs) passed with simulated inputs, including permission denial, microphone opt-in, switching cameras and cleanup. [Audio checks](tests/quality/sync.mjs) cover delay, gaps and silence. | The simulations exclude real cameras, OS permission prompts and shared audio. |
| QuickTime camera files | [Generated MOV tests](tests/camera-record-clock.mjs) verified picture timestamps and compatible AAC timing, including variable frame intervals. The [portrait test](tests/ui/camera-quicktime.cjs) checks orientation and audio with **Balanced** and **Smaller file**. | These tests cover generated files. They do not verify capture on a phone. |
| Picture quality | [Native FFmpeg checks](tests/quality/check.mjs) passed all 16 metric combinations on a generated 11-pair comparison. [Graph checks](tests/quality/graphs.mjs) cover distinct clocks and gaps. | Results describe those samples. Check the pair count and the actual pictures in your clip. |
| Timing and captions | [Cadence](tests/quality/cadence.mjs), [caption](tests/caption-reader.mjs) and [teletext](tests/teletext.mjs) tests passed on generated inputs including repeats, missing pictures and data loss. | Verify the program, service and timing on your own recording. |
| iPhone and iPad | [Simulator checks](desktop/ios/README.md#simulator-smoke-test) reopened a tape and reached the CSV share sheet in the earlier pilot. | The pilot stopped at the share sheet. It did not verify delivery to another app or behavior on a physical device. |

For the input formats, measured counts and expected errors, see [measurement checks](MEASUREMENT-CHECKS.md).

## Start at the decks

Click the empty slot or the loaded cassette to choose files. Dropping files on the slot works too. The name on the label identifies the current clip. Eject removes the clip from the deck and leaves the file on disk.

* **A** holds the reference. In the web player, choose up to six complete videos at once. The first loads on A and the others join the working tape. Switch clips with the tape menu. Save the tape before closing the page.
* **B** holds the encode. Choose up to six local versions and switch between them with the B selector. Each version keeps its own start time. The standalone Mac picker accepts one reference on A. Open transport recordings one at a time.
* **URL** opens an address field in the same row. The letter shows which deck will receive the clip on a phone. **Load** contacts the host. The **i** button explains link requirements. Close the field with **×** or Escape to clear it.
* **Capture** opens the browser camera or screen picker where supported. In the standalone Mac app, **Tuner** opens the network receiver and **Camera** opens device recording. In the iPhone and iPad apps, choose an existing recording from Photos or Files.

[See the side-by-side phone decks](docs/monitor-phone.png) or [see the stacked desktop decks](docs/monitor-decks.png). The console artwork in the header opens **About Perception Studio** with your current build.

Choose **Settings → Console finish** to change the casing. Light Silver is the default. It uses brushed gray panels, silver keys and pale dials. Select Classic Dark for dark panels and luminous readings. Macroblock draws a fresh arrangement of colored tiles when you open the player. The picture and color scopes keep their original colors. The choice stays on this device when local storage is available.

* Load a master in A and choose **ENC** on A, then **Quick settings → Balanced**. Choose **Encode A → B** for an H.264 MP4. If B already holds a clip, save any comparison you want to keep before choosing **Replace B**. A stays unchanged.
* In the Mac app choose **Tuner** beside A or B to watch two network feeds. The live meters keep running when you return to the decks. Stop and keep a sample to compare pictures. Timed captures also support datagram timing export.
* In a browser choose a reference program on A from a local multiplex, then **Compare another program on B**. For supported public HLS masters, choose **URL**, paste the link, press **Load** and pick the two renditions. The highest advertised bitrate is a suggestion. VideoBench checks for overlapping fragments before replacing the decks.
* **Ratings** saves scores on this device for matching local clips and settings. [Share and collect scores with a tape](EXPERIMENTS.md#share-and-collect-ratings).

### Download the clip on A or B

1. Select the take you want on either deck. Tap its resolution and frame rate to open **Stream info**.
2. Check the deck letter and filename. Choose **Download** beside **Done**. This also works after you close **ENC** or reopen a saved tape with the complete file.
3. The browser saves the selected file with its existing audio and other tracks. It does no additional encoding. For a transport stream you get the whole recording, including other programs. Check those tracks before sharing.

**Standalone Mac builds with Original TS.** When a local program opens as an MP4 copy, its size describes playback. Look for **Original TS** and the full byte count in **Stream info**. Choose **Download**, then pick a folder without a file of the same name. This saves all programs and tracks from the selected recording. Keep the original available until saving finishes. When you switch between takes on B, the Mac checks the selected file and any linked original before changing the picture. If the file has changed, B keeps the current take, its start time and its download. Reopen the changed file to use it.

If the player has only a preview, read the message beside **Download**. For a direct URL, choose **Record clip** first when offered. An HLS excerpt cannot stand in for the full recording. A verified AV1 original is labeled separately when its playback copy is on B. Keep the original if you are leaving the session.

## Record a copy on a phone or in a browser

**Either ENC button opens the same settings.** If A is loaded, both buttons start with **A → B**. With only B loaded, both start with **B → B** using the selected take. With both decks empty, choose a source video. Check the route, take and filename before starting. To re-encode B while keeping A as a reference, select **From B → To B**. Your selection stays in place while you adjust settings. Opening ENC again restores the default for the loaded decks. Confirm a same-deck replacement before encoding. The new version becomes the selection after checks pass. Keep the working tape in TapeDeck to reopen it later.

For a quick copy of a short local MOV or MP4, choose **Quick settings → Balanced**. For two target rates, choose A → B and enter the second target under **Size, audio and two bitrates**. On older players the three quick presets appear first.

1. Check the duration before choosing **Encode A → B** or **Replace B**. For supported long movies, the copy begins at the start and stops at 120 seconds or 3,600 frames, whichever comes first. The full original stays on A.
2. Wait for the first picture check. The player stays paused. Choose **Save MP4** to keep a single copy. If a completed copy fails to open, [save it before closing Record](SUPPORT.md#recording-and-playback).
3. With **Analyze on load** enabled, review the counts of paired and unpaired pictures and choose **View report** when ready. Otherwise choose **Analyze** in the encoder or **Compare clips** on the bench. Choose **Play B** to watch the result.

For a quick H.264 MP4 copy on the web, review **From**, **To**, picture size, bitrate and audio. When you copy from A to B or B to A, the browser checks the same settings it will use to record. Some checks need the first decoded pictures. If the browser suggests [a different size or rate](SUPPORT.md#recording-and-playback), review the new settings before you start.

<a id="full-file"></a>

**Encode the whole recording.** Try a local 1920 × 1080 H.264 MP4 or MOV with limited-range BT.709 video and 48 kHz stereo AAC. Supported vertical MOV recordings fit between black side bars. WebCodecs encodes the pictures and a separate FFmpeg module packages them.

1. Choose **ENC** and check **From**. Select **To B** if you want a new version on that tape. Use one output and leave recipe export off. The full-file panel has its own settings and ignores deck trims.
2. For an eligible local MP4 up to 256 MiB choose **Custom fps · 720p or 1080p**, then **Full file · MPEG-TS or HLS ZIP**. For a larger input or the original clock choose **Original fps · 1080p** when offered. An eligible MOV may offer a separate **Local MOV decoder** option. Use only the controls enabled for the selected file.
3. On the custom route, start with **Source** size or 1280 × 720. Choose the frame rate, High or Main profile, maximum level, video target and keyframe spacing. Choose a preset or, in web 1.8.28 or later, select **Video target → Custom · kb/s**. Type 3000 to 12000 in whole kb/s. For example, type **7525** to request **7.525 Mb/s**. Press Enter or leave the settings area. Changing a nearby menu checks both edits together. Review the new rate and estimated space before starting. TestFlight build 66 offers the presets. A frame rate change skips or repeats pictures to keep duration. Check the selected AAC track and any omissions. Keep the original for exact audio trims, captions and metadata.
4. Check the B option before choosing **Encode full file**. The custom route selects B by default when eligible. Leave it unchecked for a download without changing decks. Keep the window open. Confirm replacement if prompted. The earlier B remains on the working tape. Pick it again from the B menu.
5. Read **Video target**, **Encoded H.264 avg** and **TS file avg** together. The H.264 rate counts the encoder output. The TS average includes audio and transport overhead. Both use the finished video duration. **Constant request** asks the browser to regulate the video rate. The result can vary, and the TS itself has no fixed broadcast rate. If the encoder returns an unexpected picture time, try the next higher target or another browser.
6. A checked TS can load on B up to **256 MiB** on the custom route or **96 MiB** on the original-rate route. Available local storage and playback support can lower those limits. Custom results above 96 MiB need a temporary recovery copy. If the player offers recovery, reopen the same source and settings and confirm the take. Keep a separate copy of important recordings.
7. Choose **Save TS**, then **Verify saved file** to compare the download. Save download-only results before leaving the panel. **Save HLS ZIP** packages the same eligible TS. Extract the archive and keep the playlist and parts together. Nothing is broadcast. To keep the working tape after closing the page, use **TapeDeck → My tapes → Save tape**.

To inspect a download later, choose **MPEG-TS → Scan B**. Loading a file up to 256 MiB can replace B. Larger files up to 8 GiB get a packet summary and leave both tapes alone.

This requires a build with the [optional writer](docs/file-ts/README.md), browser storage and compatible codecs. The standard local server and container omit it by default. On the original-rate route, a single picture track with one audio track can use up to 8 GiB of source data. A second sound track or recognized timecode track lowers the input limit to 3.5 GiB. The output limit is 8 GiB of TS data. Available storage and the per-track limit of 250,000 entries can reduce these limits. Try Chrome if your browser cannot verify the decoded color range.

<a id="transport-delivery"></a>

**Encode to B and save an HLS download.** Use a build with the transport writer, available since 1.8.12. For a first try, load a short, complete H.264 MP4 with progressive BT.709 SDR pictures and stereo AAC on A.

1. Choose **ENC → Advanced settings → Delivery preset → MPEG-TS · H.264 · 1080p · AAC**. Keep the preset service and stream IDs. Choose Source timing or an available H.264 output rate. Review the track information. A compatible mono or stereo AAC track keeps its original 32, 44.1 or 48 kHz sample rate. Choosing **No audio** discards sound from the copy.
2. Choose **Encode MPEG-TS → B**. If B is occupied, save it first and choose **Replace B with MPEG-TS**. The device encodes H.264 and the local FFmpeg writer packages program 101. Video uses PID 256 and the optional AAC track uses PID 257. A stays intact.
3. Choose **Save TS** for the recording or **Save HLS ZIP** for a playlist and its parts. Unzip the package before using it. Keep the parts beside `index.m3u8`. The archive contains one on-demand rendition and may have just one segment. The player never publishes your files.
4. Close ENC and inspect B in **MPEG-TS**. Later, choose **Scan B** to reopen the saved TS from disk.

**Portrait video.** The 1080p transport preset keeps a 1920 × 1080 frame. Check the framing note before encoding. A vertical picture fits between black side bars. A picture wider than 16:9 gets bars above and below. The bars are part of the saved video and its HLS segments. If an earlier version stretched a copy, load the original on A and encode again.

Keep the original for edit timing, audio trims, separate captions and metadata. The service name changes to VideoBench. The intermediate movie can use up to 64 MiB and the transport stream up to 96 MiB. The size estimate is advisory. If the file grows too large, check the measured size beside the retry button. Reduce **Video kb/s** or use a shorter source. The player keeps your settings and the previous B. Some fragmented camera takes require preparation. If the playlist cannot safely include the last audio packets, keep the full TS instead. See [source and rebuild instructions](tools/transport-remux/README.md).

<a id="browser-hevc"></a>

**Browser HEVC.** Load a complete, upright H.264 MP4 on the source deck. Open **ENC → Advanced settings → Delivery preset** and choose **MP4 · HEVC · 8-bit · Source**. This route requires a progressive picture with limited-range BT.709 tags and a compatible WebCodecs decoder and encoder. Choose the target bitrate. Select **AAC** to copy compatible original audio, or **No audio** for a silent copy. Separate captions are omitted.

**Compare an HEVC MP4 on B.** The browser player can verify [encoder order](#re-encode-h264-at-a-different-frame-rate) for an eligible HEVC Main MP4. Encode the complete file from A to B, with both starts at zero and the length set to **To end**. Keep both decks loaded. If the browser cannot verify the color settings or the saved picture order, keep the original and review the limitation shown in the player.

Before you start, the player encodes one generated gray picture locally to check the color settings and HEVC headers. Some browsers advertise HEVC yet report a different color range. If the check fails, **Switch to H.264** keeps your size, bitrate and audio choices. It waits for you to start the encode. If it passes, choose **Encode A → B** or **Replace B**, then **Save MP4**. The player checks the HEVC Main 8-bit 4:2:0 headers and tries to open the picture before replacing B. A saved copy offered after a playback error still needs a playback check elsewhere. Keep the master for other tracks, color formats and edits.

<a id="browser-av1"></a>

**Compare an AV1 MP4 on B.** Starting in 1.8.34, encode a complete clip from A to B with both starts at zero and **To end** selected. Check **Encoder order** before comparing. At 24 → 50 fps, two seconds contain 48 distinct pairs and 52 repeats. At 50 → 24 fps, 48 pairs remain and 52 inputs are skipped. Keep both takes loaded. The verified link ends when you reopen or replace either take.

**Browser AV1 since 1.8.13.** On builds with **MP4 · AV1 · 8-bit · Source**, load a short, complete H.264 MP4 on the source deck. Use upright, progressive, limited-range BT.709 video with square pixels. Open **ENC → Advanced settings → Delivery preset** and choose that source preset.

1. Set the target video bitrate and maximum GOP length. Select **AAC** for a compatible original track or choose **No audio**. Keep the master for analysis, other tracks, captions and metadata.
2. Wait for the local check. Check the effective output size and whether B will use a playback copy. The local software path fits the picture inside 1280 × 720. When unavailable, the decks stay intact. **Switch to H.264** is an explicit choice.
3. Choose **Encode A → B** or **Replace B**. The browser checks the AV1 Main headers, decodes the saved pictures and verifies their times and sizes. The player opens a picture before replacing B. Review the measured level, average bitrate and GOP under **Output details**.
4. Choose **Save AV1 MP4** and reopen the download to check playback. This file contains AV1 video. Playback capability and analyzer support vary independently.

**Standalone Mac source builds with AV1 review for B.** To make a new MP4 for browser review, load the local master on A. Choose **ENC → Advanced settings → MP4 · AV1**. Set a fixed frame rate, progressive 8-bit 4:2:0, limited range and BT.709 for compatible footage. Omit text tracks. Choose a present soundtrack for mono or stereo AAC at 44.1 or 48 kHz, or select **No audio**. Enable **AV1 review for B** and choose how to load B.

The option disables AV1 screen content tools and checks the original MP4 before selection. Use 320 × 180 through 1920 × 1080 in either orientation, up to 120 seconds and 3,600 pictures including hidden pictures. Each video sample must fit within 4 MiB. A shorter clip can reduce total size. For a large individual sample, reduce the bitrate or picture size.

- **Encode A → B** checks playback before changing B. The original AV1 movie and any H.264 playback copy must fit within 48 MiB together. If B already holds an eligible local MP4 or MOV, the new take is selected and the earlier take stays in the B picker. Switch takes to return to each start time. Open **Stream info → Download** to save the selected original, including when an H.264 copy plays on screen.
  - Keep the original files accessible. If the previous file is missing when encoding finishes, B stays unchanged. If it goes missing later, switching back leaves the current take selected.
  - Direct review keeps up to six takes in this session. Save the takes you need before starting a new set. Folder saves use the separate list below.
  - To encode a checked AV1 take again, select it on B, open **ENC**, select **From B → To B** and choose **Advanced settings → Encode B to folder**. When the player shows an H.264 playback copy, check that the panel says it will encode the AV1 original. Both decks stay loaded. Keep that original available.
  - To work from a saved AV1 MP4 in a new session, choose the original file on B with the Mac file picker. If the Mac creates a playback copy, check for **AV1 original** in the folder settings before encoding. Selecting a playback copy by name cannot restore the original. If the file changes, select it again.
- **Save to file & load B…** saves the checked original up to 256 MiB in a new folder. B shows file statistics first. Close the encoder to start VMAF on the saved original with **Analyze on load** and **VMAF after analysis** enabled. For a manual run, choose **VMAF → VMAF options → Run VMAF**. You can leave **Open picture** alone. The Mac still needs a compatible decoder for scoring.
- **Encode to folder** and terminal recipes use ordinary AV1 settings. On a Mac build that only offers direct review, turn off review to save an ordinary file.

For a second version, keep the same reference on A and use **Save to file & load B…** again. The standalone Mac source build selects the new save and lists up to six recent versions on B. Choose a version to return to its statistics. A checked AV1 review MP4 or complete AV1 WebM up to 256 MiB can start scoring again on selection. Use **Open picture** for playback. [How saved versions work](desktop/macos/README.md#save-a-large-file-and-inspect-it-on-b).

A saved MP4 can still exceed the scoring limits or require a decoder unavailable in another player.

**Check an AV1 recording.** Load the original MP4 on one deck and your comparison on the other. Open **VMAF** to see progress or choose **Run VMAF** if automatic analysis is off. A compatible decoder can now read a sample that holds pictures for later display. Keep the original if the player flags inconsistent headers. See [AV1 input limits](NATIVE-VMAF.md).

**Changing the frame rate in the web player.** Choose **ENC**, check **From** and choose **Browser → Advanced settings** and one of the 8-bit MP4 presets above. The preset starts at **Source**. Change **Output fps** to an available rate from 23.976 to 60. Check the destination, picture size, bitrate, keyframe interval and audio before starting. To re-encode a compatible H.264 recording already on B, select **From B → To B** and confirm replacement. Cancel to keep the current version.

The browser drops or repeats pictures to keep the original duration. A 30 fps source at 60 fps repeats pictures. It cannot add motion detail. A dimmed rate may exceed the 3,600-picture limit or be unavailable for that encoder. The player checks again before it commits the file. If a check fails, choose another rate or codec explicitly. **Full file** and the dedicated Apple encoder keep source timing.

Check **Output details** for picture count and average rate. Save the MP4 and open the download on an empty deck. After the picture scan, open [Graphs](#see-scenes-on-a-graph) and inspect the same cut. A browser preview samples pictures and can start later than the movie.

**Sound on AV1 and HEVC browser copies.** The source needs one compatible mono or stereo AAC-LC track to carry sound. If the format or number of tracks prevents copying, the player explains the problem before encoding. Use **Switch to video only** to deliberately omit sound or prepare a compatible track first. A source without an audio track stays silent. The encoder checks packet timing and data before submitting pictures. Keep the original for separate captions and other tracks.

**H.264 profiles.** For High 10, High 4:2:2 and High 4:4:4 MP4 sources, Encode uses the local decoder. The browser copy is 8-bit 4:2:0. Keep the original if you need its full bit depth or chroma resolution.

**QuickTime camera files.** Use a completed MOV. ENC reads additional Apple timing information for pictures stored out of display order and can keep compatible AAC audio. ENC accepts a delay of up to 250 ms before the first picture of a continuous recording at normal speed. The copy starts at the first picture and keeps the intervals between pictures, even when they vary. Copied audio keeps its timing relative to that picture.

Check the orientation of a portrait copy. If the message says the device rendered the colors, compare the copy with the original before sharing. For incomplete files or timing errors, keep the original and [check the recovery steps](SUPPORT.md#recording-and-playback).

[Recording limits](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser) depend on the input, device and encoder. For a supported Mac workflow, see [Make a quick copy](desktop/macos/README.md#make-a-quick-copy).

## Make a broadcast or streaming copy

Choose **ENC** on A to check the source and selected encoder before recording. The browser reads movie metadata and asks WebCodecs about the H.264 settings when it knows the picture size and timing. For a selected TS program or a phone video that needs the local decoder, it may need to read pictures during recording to finish the check. On Mac, use **Advanced settings → Check again** to refresh the list of FFmpeg encoders. These checks leave B unchanged.

**Play an MPEG-2 recording.** Open **MPEG-TS**, scan the original on A or B and check the selected program before pressing Play. Switch the speaker to the deck you want to hear. For an interlaced source, check the field order and step through a moving edge. Keep the original for packet inspection. The display can show a deinterlaced picture even when the original cannot be scored. If the audio clock stalls, picture playback continues with a notice. Recheck the selected program and track before retrying.

**Review a saved MPEG-TS on Mac.** In the standalone Mac app, load a local MP4 or MOV on A. Choose **ENC → Advanced settings**, a progressive H.264, HEVC or MPEG-2 TS preset and **Save to file & load B…**. Check the program number and video PID on B. When B says VMAF uses the saved TS, close the encoder to start automatic review or use **VMAF → VMAF options → Run VMAF**. Keep A in place to compare another save. [Eligibility and limits](NATIVE-VMAF.md#saved-transport-streams-on-mac).

### Re-encode H.264 at a different frame rate

In the **Browser** editor, **Advanced settings** opens on either deck. Choose a local MP4 or MOV, leave the codec at **H.264 / AVC**, then change **Output fps**. The destination stays selected. Use **Replace B** to load a new version without a Save dialog. To keep a separate file, use Save on the completed result.

**Compare a rate change.** For a short local Browser encode from A to B, choose H.264 MP4, H.264 MPEG-TS, HEVC Main MP4 or AV1 Main MP4, set both starts to zero and leave the length at **To end**. Keep both clips on the same working tape. When the player verifies the submitted pictures and the clocks of both files, **Encoder order** appears in the report. Use **A/B**, Play and the step keys to compare the first occurrence of each retained picture. To inspect the repeats or skipped inputs, turn on **Gaps**.

**Try it.** In **Test Tapes → Heavy compression → Encode master**, use the ten-second 24 fps master. Choose H.264, 352×288, 500 kb/s and 50 fps. Try MP4 and MPEG-TS separately. With the full order verified, 240 pairs and 260 repeats account for all 500 output pictures. Choose **Source** instead to check 240 pairs without repeats. The 352×198 picture has 44 rows above and 46 below. Paired preview and scoring use the verified picture area once. Saved files keep the bars.

A ten-second 24 fps clip converted to 60 fps has 600 output pictures. With the full order verified, 240 distinct pictures contribute to the comparison and 360 repeats are listed separately. VMAF still requires a supported source and decoder. You can save the VMAF JSON or export the preview rows as CSV. The encoder order stays in this session. A saved tape or a freshly opened file does not carry that proof. To read the report on its own, clear both decks first.

**Source** retains the original presentation times. Choose 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps to drop or repeat pictures. The fractional choices use 24000/1001, 30000/1001 and 60000/1001. The last picture holds until the original end, so a short clip’s average can differ slightly from the target. Compatible AAC is copied with its original timing in the movie. MPEG-TS cannot carry movie edit trims. See the note before saving a TS.

**Rate control** starts at **Target bitrate**. If the browser confirms support for the selected H.264 settings, choose **Constant bitrate** to request steadier video output. Check the measured average in **Output details**. A short or static shot can use far fewer bits than requested. MPEG-TS transport rate is a separate setting.

To compare two encodes, keep **From A → To B** for both passes. Change only **Video kb/s**, **Frame size**, **Output fps**, profile or the keyframe interval between passes. Check **Output details** for the measured result. A 30 fps clip encoded at 60 fps can reach the 3,600-picture limit in one minute. The editor stops a conversion that would exceed the limit. A full-file job has its own settings.

Dimmed choices require a different combination or encoder. Use **External FFmpeg** on A → B to generate a command for a separate computer. Use **Load finished file into B…** to open a playable output. The dedicated Apple device encoder keeps source timing. The standalone Mac app has a **Frame rate (fps)** control under codec and timing settings.

**Why are Copy and Save unavailable for a transport stream?** The track numbers in a terminal command can point to a different program or soundtrack in the original file. This restriction applies to every original TS input, including a single program. To use a terminal command, open an MP4 or MOV of the intended program on A and check its picture and sound first. For a supported browser copy, choose the program and **Audio to keep** directly in VideoBench.

**Export an original from B on Mac.** In the standalone development build, pick a local MP4 or MOV on B and open **ENC**. Set both selectors to B. Under **Advanced settings**, choose a supported preset and select **Encode B to folder…**. The Mac writes a separate file or package and leaves both decks in place. A can be empty. To replace B with a quick copy instead, use **Return to Mac settings**. Playback copies and transport programs need the original movie.

On Mac, **Encode A → B** or **Replace B** uses FFmpeg for supported MP4 and MOV copies up to 48 MiB. B changes after the movie passes a playback check. For HLS, **Save HLS + review on B** saves the package and opens a playable MP4 copy made from its segments. If the review copy cannot play or exceeds the limit, the package stays saved and B stays unchanged. Choose **Record to folder…** to save without changing decks. [Delivery controls and limits](ENCODER-PLAN.md#delivery-editor).

**MPEG-2 video in MPEG-TS on builds with Key placement.** In the Mac or external FFmpeg editor, open **GOP, prediction & buffer**. Leave **Encoder target** selected for the usual GOP request. Choose **Force at intervals** to request key pictures at frame zero and every GOP interval. At 25 fps with 25 frames per GOP, this requests a key picture each second. Scene cuts can add more. Later GOPs can remain open, so verify independent playback before segmenting. For tapes that need to open in older Mac versions, keep the default or leave **Keep these settings with my next tape** off.

## Run a demo without bringing a clip

Open **Test Tapes → Heavy compression → Run reel**. Deck A loads a 720p MP4 master with sound. B uses heavy compression. Drag the wipe to compare detail, then open **Audio** and **VMAF**. Both checks run on the actual files after picture matching. Turn either off in **Analyzers** to skip it. The demo files load on demand.

For a four-second exercise, try **Test Tapes → Scenes → Hard cuts · 1 s and 3 s → Run reel**. After picture analysis, open **Graphs → Range & limits → Analysis range**. Look for scene starts at 0, 1 and 3 seconds. The preview can miss brief changes. [Choose among 15 exercises](DEMO.md#four-second-exercises) for cuts, framing, motion and sound.

In **Test Tapes**, choose **6 missing frames** to see an edit at four seconds, **Audio 200 ms late** to investigate a soundtrack delay or **720p to 360p** to check scaling. Press **Run reel**. The menu describes the edits we made. The graphs show what the analyzers measured.

Use **Encode master** or **Encode copy** in Test Tapes to load either source into A without first comparing. You can also start on an empty bench with **ENC → Load demo master** on A. Set a bitrate, create a new B and compare it. For a reusable FFmpeg plan, open the recipe settings and export the configuration.

## Try a missing frame

Choose **Quick test card** in **Test Tapes**, then **Run reel**. This short preview uses generated samples and does not run full-file VMAF. The test card includes moving targets. A has 24 samples from a three-second, 24 fps clock. The burned-in timecode advances three frames per sample. B skips sample 10 at `00:00:01:03`. Choose **Loop** and **Play** to repeat the 23 matched pairs. The graphs and report count each pair once.

**Try it from the keyboard**

If Tab skips buttons on your Mac, try Option+Tab. Use Shift with the same keys to move back.

1. Tab to **Test Tapes** and press Enter. Tab to the thumbnails. Arrow keys move between visible tests. Home and End go to the first and last. Press Enter on **Quick test card** to focus **Run reel**, then Enter again to run it.
2. Tab to **Report** in the Analysis tabs. Press → three times for **Scopes**. Pair 10 shows A at 1.250 seconds and B at 1.125 seconds. Home returns to **Report**.
3. Use Shift+Tab to move back to **Gaps**. Press Space, then Tab and ←. The monitor shows **Unpaired · A only**.
4. Tab to **Save CSV** and press Enter. The file keeps the 23 matched pairs even with gaps visible.

In **Cadence**, select **Gap ›** to inspect the missing picture with its neighbors. Use **Before** and **After** to switch between the surrounding pairs. Or step back one pair, then forward again. The reference advances from sample 9 to 11 while the encode advances from 9 to 10. Drag the wipe, switch to the amplified difference view or compare the waveform and vectorscope. Switch the speaker between A and B to hear two test tones. **Audio** graphs both tones immediately. **A/V sync** measures a 125 ms change after B skips a picture. For your own videos choose **Measure A** and **Measure B** in **Audio** after comparing clips.

## Try your first comparison

Open **TapeDeck** above the tapes to find your recordings. Load the original in A and a copy in B, or make a copy with **ENC**.

* Both **ENC** buttons start with **A → B** when A is loaded. With only B loaded, both use the selected take on B for **B → B**. You can also choose **From B** when both tapes are loaded. Change **To** to **A** to send a copy there instead. Encoding back to the same tape asks for confirmation and leaves the source file on disk unchanged. Opening the settings leaves both tapes unchanged.
* Choose **Play A** on tape A or **Play B** on tape B to watch one recording at a time. Use these buttons when the previews have no shared timeline.
* Load one clip to inspect it. Add a second for a comparison. Open **Report** to see the readings.

The center **Play/Pause** keeps the current view. After you select **Δ×8**, playback stays in the difference view. Choose **A/B** to return to the split picture. With two local movies loaded, you can also switch from a single deck to **A/B** while paused. Drag the divider to adjust the split.

**⏏** at the right end of the playback row clears both decks, the current report and the working tape. If the working tape has entries, confirm the prompt or cancel to keep them. Saved tapes and the original files stay intact. Use a deck’s own Eject key to unload just that deck.

To score the files, open **Analysis → VMAF**. With two files loaded, choose **VMAF options** to check the settings, then **Run VMAF**. With an empty deck, start with **Choose VMAF clips**. The 1.1.0 apps also have a VMAF shortcut below the decks.

By default, VideoBench inspects the first local clip and compares the pair when you add the second. Replacing either recording clears the old report.

**Returning to the web player.** If automatic picture analysis pauses when you switch tabs, return to the same tab without changing the clip or settings. The player can keep sampled pictures when one local video is being read continuously. If the file was still opening, the player was seeking or it couldn’t pause safely, analysis may restart from the selected start. Reloading the page loses this progress.

**Stop** cancels the inspection. Returning to the tab leaves it stopped. With **Analyze on load** enabled, press **Play** or the deck’s **Play A** or **Play B** to watch the original and retry unfinished analysis. Pause or let playback finish to see the report when it’s ready. [Trouble resuming?](SUPPORT.md#my-picture-analysis-stopped-when-i-switched-tabs)

**Manual mode.** On the picture, open **Settings → Analyzers** and turn off **Analyze on load** for this session. Play now controls playback alone. Use **Inspect** for one recording, **Compare clips** for the pair or **Report → Compare again** to run a previous comparison again.

With **Analyze on load** on, recording to B starts a fresh VMAF run for each eligible copy. To skip full-file scoring, turn off **VMAF after analysis** in Analyzers. Canceling a replacement keeps the existing B and its results.

To make your own B, choose **ENC** on A, select **Quick settings → Balanced** and start recording. Watch **ENC** and the elapsed time. **Stop encoding** cancels the job. Keep the tab visible. With **Analyze on load** enabled, VideoBench starts comparing the local pair as soon as B is ready, even with the recording window open. Choose **View report** when the comparison finishes. With automatic analysis off, choose **Analyze** in the encoder or **Compare clips** on the bench.

**Save MP4** keeps the copy. **VMAF** scores supported full files separately and follows the comparison if enabled. Save the pair in TapeDeck after scoring to reopen the graphs later.

In the standalone Mac development build, **ENC → Advanced settings → Save to file & load B…** can [keep part of an H.264 MP4](desktop/macos/README.md#keep-part-of-a-recording). **Stop and save partial MP4** checks the result before replacing B. **Cancel encoding** discards unfinished work.

**Recording on a phone?** The web preview [makes upright copies from supported MOV files](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser), including rotated H.264, HEVC and ProRes 422. If B already holds a clip, choose **Replace B**. The result tells you whether compatible AAC audio was copied. The player reads supported local MOV and browser-encoded pairs directly from the files. If either side cannot use the decoder, both switch to playback. Check the capture note before drawing conclusions about missing pictures.

## Choose a start for each deck

Load a local MP4, MOV or WebM on A, B or both. The browser must support the codecs. Local files can be up to 4K UHD, with no fixed file size or duration limit. Enter **Start A** and **Start B** in seconds, with up to three decimal places. The buttons move one second at a time or reset to zero. Keep the tab visible. Changing a start clears the previous result. Your files stay intact.

Newly opened files start muted. Tap the **A** or **B** speaker to listen. The lit key shows your choice and a crossed-out speaker means muted. Tap the lit key again to mute it, or tap the other key to switch. A new encode keeps a single speaker choice or mute. Press **▶** to start.

For simultaneous listening on a shared timeline, enable **Settings → Advanced playback → Allow both speakers**. Each speaker toggles independently. With both on, the player requests half the volume for each deck. If the player says **Use device volume**, lower the device volume before mixing. The device controls the output level in that case. Tap each lit key to mute both. Disabling the setting while both are on silences them. Opening a new source clears the mix. This session setting affects monitoring only. The track you export is chosen separately in ENC.

Playback continues to the end by default. [Self-hosted playback limit](RELEASE.md#what-to-try-in-the-player). Scrub, loop, adjust speed, switch the A/B speakers or drag the wipe. Both decks follow elapsed time from their chosen starts. A shorter deck holds its last picture and goes silent while the other continues. This view uses native playback and can show unrelated footage. It does not establish correspondence or compute a score. After you pause or scrub, **Play** resumes there. **↺** returns to the chosen starts. The **1×** dropdown beside Play changes speed. The oval arrows light up when looping. **⏏** on the far right offers to eject both decks. Use the gear, expand and full-screen controls on the picture to change settings or screen size.

**Analysis length** defaults to **To end** from each local start. To limit both decks to the same duration on the web, tap **To end** and type total seconds, even above 59. Leave the other boxes empty. For a clock, fill **HH**, **MM** and **SS**, or paste a complete timecode into any box. Allow at least three pictures per loaded deck.

| Enter | What it means |
| --- | --- |
| `1.5` or `00:00:01.500` | One and a half seconds. Use up to three decimal places. |
| `150` or `00:02:30` | Two minutes and 30 seconds. |
| `00:00:01:12` | One second and 12 frames. Choose **24 fps** for a duration of 1.5 seconds. |
| `00:01:00;02` | Drop-frame timecode. At **29.97 fps** this is the first valid label at the one-minute mark. |

For frames, enter the frame number in **FF** and choose the timecode rate. Tap the separator before **FF** to switch between `:` and drop-frame `;`. Check the duration in seconds, rounded to the nearest millisecond. [TapeDeck](#keep-and-compare-your-work) reopens that duration in seconds. [Fix invalid entries](SUPPORT.md#why-is-my-analysis-length-invalid) before analyzing or saving. **Full clip** clears all boxes and restores **To end** from each selected start.

The browser captures presented pictures and adjusts preview resolution to fit memory. For long selections, **Overview** samples across the interval, up to 16,000 pictures per deck. Match and timing reports describe the captured samples. Use native decode to check exact frame numbers.

* In manual mode **Inspect** on A or B checks a single source. With two loaded, **Report → Inspect separately** skips matching. Select A or B to play, step, scrub or loop that deck. Each keeps its own position. Sound starts muted. Choosing a speaker also selects that deck in independent mode. **Save readings** exports each loaded timeline to `videobench-signals.csv`.
* The comparison looks for the same pictures in both excerpts. For example, if B has a five-second introduction, try A at `0` and B at `5`. The paired CSV retains each source clock in `a_time_us` and `b_time_us`. The difference `b_minus_a_us` includes the chosen offset. The page, printout and CSV (`a_truncated`, `b_truncated`) flag excerpts separately from capture problems.
* **Zero pairs** means the matcher found no reliable correspondence in these excerpts. Both decks remain playable independently. A dash means matching was skipped, including for incompatible display aspect ratios or too few samples. In analysis mode, wipe, difference, pair scores and pair CSV require accepted pairs.

**Identical local files with the same start** can share one decode. VideoBench checks equal-sized files up to 256 MiB byte for byte. Larger files and inconclusive checks use independent decodes. In comparison mode the matcher still runs. In a paired CSV, `identical_files=1` records that both decks share one decode. This is a self-comparison and cannot test whether independent decodes dropped different pictures.

If playback stalls, VideoBench keeps the completed deck. It can keep a usable partial excerpt or retry only the affected deck by seeking. If the browser also blocks paused seeks, tap **Tap to play A** or **Tap to play B** on the monitor to continue. Cancel works while waiting.

**Seek preview** uses at most ten samples per second on each side. The completed side keeps the nearest captured picture per time slot and its original timestamp. The recovered side uses seek targets or the playback clock. The CSV sets `seek_preview` to 1. Treat timing as approximate. **Partial preview** marks early stops on screen, in print and in CSV (`a_partial`, `b_partial` for pairs, `partial` per deck for signals). Inspect these results visually and use native FrameAlign or FFmpeg for frame counts, edits and precise timing.

* Local files stay in the tab. No video goes to an analysis server. **Clear** releases both sources.
* If the browser reports no picture size, leave your original on A. For a complete local MOV or MP4, open **ENC** and check whether **A → B** is available. Use an empty B and review the audio choice before encoding. Check the copy with **Play B** and the B speaker. If the file is ineligible, try another browser or a compatible H.264 MP4.
* For a local HLS export, open one standalone `.ts` recording or the complete MP4 review copy. Choosing a local playlist (`.m3u8`) or a media fragment (`.m4s`) leaves both decks and all B variants in place. For a worker delivery, open **TapeDeck → Open delivery** and select `receipt.json` with the full `VB01.ts`, `VB02.ts` or other recordings you want to inspect.
* The optional URL loader contacts the selected host from your browser. Use trusted public HTTPS links with CORS access. The download limit is 20 MiB per direct clip. URL previews are limited to four seconds, 1080p and 240 samples. For a complete direct MP4 or WebM download, choose **Record clip** and confirm you have permission to keep it. The local copy uses the bytes already downloaded. It follows local file limits. HLS previews cannot become tape sources this way. It accepts MP4, WebM or one 1–4 second fragmented MP4 segment from an unencrypted HLS media playlist. For a supported master playlist, choose two renditions. VideoBench checks that their samples overlap. The playlists and fragments must share one origin. The host sees the requests. Redirects, credentials and continuous browser capture are unsupported. Use the two Mac tuners for ongoing monitoring, or [record a sample in a local container](HOME.md#capture-a-feed).
* Matching uses video only. The speaker follows the selected clip's timestamps. A gap can cause an audible jump. The browser can skip presentations, so inspect a gap before classifying it as an edit.
* In paired mode the CSV and printable report describe matched browser samples. A value of 1 in `a_capture_warning` or `b_capture_warning` means the browser reported missed or uncaptured pictures on that deck. A zero cannot establish a complete decode. The preview score pools RGB error on scaled pictures. Independent FFmpeg tests work on full-resolution pairs.

## Get started

**Check a gap.** After comparing two recordings, turn on **Gaps** and use **Next gap**. Step through the pictures on both sides. The report distinguishes samples outside the matching windows from pictures the matcher checked but could not pair. Neither count alone proves a drop.

**Step through a comparison.** Pause on a pair and use **−1 pair** or **+1 pair**, or press ← or → with the monitor focused. Turn on **Gaps** to include unpaired preview frames. The previews can be sampled. Before analysis, **Play** moves by seconds.

**Picture tools.** When frame readings are available, select the chart beside the settings gear to show or hide them. The tools sit in the lower right of the picture and move up to make room for captions or a gap notice. In a narrow view, A and B identify the two pictures.

**Full screen.** Select the four corners in the picture tools to go directly to full screen. The rectangular **Expand** control opens theater view first. Select **Hide** for an unobstructed paused picture and tap to restore controls. The player fills the available window when a browser denies system full screen.

| With the monitor focused | Action |
| --- | --- |
| F / Escape | Toggle full screen / return to bench |
| H | Hide or show the overlay in an enlarged view |
| K | Play or pause |
| ← / → or comma / period | Step back or forward by the unit printed on the keys |
| 1 / 2 / W / D | Reference A, encode B, wipe or amplified difference |
| [ / ] | Previous or next gap with **Gaps** on in an enlarged view |

Select audio A or B separately. Sliders keep their usual keys. A gap stays unscored even when both pictures are visible.

**Live inputs** · Use the [player container](HOME.md#capture-a-feed) or [Mac app](desktop/macos/README.md#monitor-a-live-transport-stream) to sample UDP, RTP, SRT, RTSP or HLS. Check datagram timing for UDP and RTP, then [locate the arrival window](transport/README.md#network-timing) for a packet in the saved recording.

### Read the report and ask a question

[Choose your checks](https://ensomnia.net/lab/videobench/#analyzers), compare two clips and open **Report**. **Results at a glance** shows how much of each preview matched and, when available, how many pairs contributed to VMAF. The measured results stay visible even without a model.

In the web player, choose a button under **Check against measurements**. For example, **VMAF** opens the score overview when a score is available. After an MPEG-TS scan, choose the button for deck A or B to [inspect its packet readings](ANALYZERS.md#check-the-report-summary). Press Enter on a focused button to open the reading. Return to **Report** to check another result.

Open **LLM AI 🧠** to ask about this comparison. The Mac, iPhone and iPad apps select Apple Intelligence when ready. The web player selects a ready built-in browser model. Use the **Model** menu to switch writers without losing your draft or previous replies. **Models** opens setup. Open **Sources** under an answer to check the readings. Try “How much bitrate did I save and where should I check for lost detail?” Choose **Send**, or leave the question blank and choose **Summarize**.

**Automatic summaries.** In TestFlight, Apple Intelligence automatically summarizes eligible file reports on your device when ready and selected. Switch **Auto-summary** off in **Report** or **LLM AI** for the session. For a supported browser model or local Ollama, choose **Report → Enable auto-summary** to opt in. Automatic requests omit the media and your draft question. Live inputs and paired services require a manual request.

* **Ask on iPhone or iPad in a browser.** After analysis, tap **LLM AI**. If your browser has no built-in writer and you haven’t chosen another model, **Measurements** brings **Ask about your results** into view. Tap the field to open the keyboard. You can ask about the readings without installing a model.
* **Summarize selected text.** On a supported Apple device, choose **Model → Apple Intelligence · Writing Tools → Select report text**. Tap the selection and choose **Writing Tools → Summarize**. Tap **Ask a question with Measurements** to return to your draft.
* **Write an answer.** Choose an [installed browser model](ANALYZERS.md#other-model-options), Apple Intelligence in an eligible native app or [local Ollama](ANALYZERS.md#use-ollama). The writing styles are Plain English, Scientific, Literary, Playful and Broadcast briefing. To install Ollama weights on the Mac or localhost, start the service with `./tools/start-local-model.sh --serve`, then open **Models** and choose a preset or custom tag → **Download and use**.
* **Find a note.** [TinyBERT](ANALYZERS.md#search-a-report-on-your-phone) searches existing findings. [Private HTTPS pairing](tools/PAIRED-NOTES.md) shares only finding categories by default. The computer owner can enable written answers with `--allow-answers`. Choose **Write with** to send a question and measured evidence to that computer.
* **Ask about a tape or a whole report.** In a desktop browser open **LLM AI → Models** (or **Set up a model**). When offered on ensomnia.net, **Download & use · 498 MB** fetches the reviewed Qwen2.5 0.5B Instruct Q4_K_M weights and tokenizer from Hugging Face. Only this action starts the transfer. Both file sizes and digests must match before the browser selects a saved pair. Choose **Use saved model** after reopening the player to verify and select it without downloading again. **Remove saved model** deletes the browser copy. Browser storage can be evicted. Keep your original files. You can also choose the two files manually. Model inference needs additional memory. If it cannot run, the measurements are still available. Select **Candle** and use **Ask about → Whole report** for a compact set of measured findings. Choose one reading to narrow the question. Long reports prioritize relevant readings and show when only part fits. **Clear selection** clears this page’s selections and leaves the files on disk.
* **Try the example.** Download the example in Models and open it in **MPEG-TS → Scan B**. Ask “How many continuity errors and TEI flags are in Tape B?” The scanner reports 2 continuity errors and 3 transport error indicators across 297 packets. These counts work without the model. The local interpretation can make mistakes. Check it against the measurements.
* **Get a summary.** With Candle selected, send an empty question for a summary, or turn on **Auto-summary** to add one to Report automatically. The browser worker receives the current question and selected measurements locally. Media, filenames, caption text and chat history stay outside the model prompt. A recording or encode takes priority. The model cannot change or run a job.
* **Work without a model.** Select **Measurements** to review the evidence, [test two bitrates](EXPERIMENTS.md#test-two-bitrates) and save a recipe in TapeDeck.
* **Get a second opinion.** [Download the report or request an OpenAI review](ANALYZERS.md#optional-openai-review). A download stays local. The standalone Python server and Mac app can send one confirmed question, report evidence and optional preview stills. API charges may apply.

**Plan an experiment** appears when LLM AI 🧠 has a finding to investigate. Choose a finding, read the suggested test and review the settings in **Edit in Analyzers** or **Edit two bitrates** when available. Opening the draft starts no jobs.

For an MPEG-TS scan, choose **Ask about → MPEG-TS A** or **MPEG-TS B** and ask about the reading. The experiment draft follows the same measurement. It points to the peak error section first, then an incomplete packet at the end of the recording if there are no mux errors. Check the byte offset in **Source**. A partial packet alone cannot establish network loss. To ask about a picture score, switch **Ask about** to **Whole report** or open **VMAF**.

With a [local encoder queue](tools/VARIANT-QUEUE.md), choose **Workers** or **Analyzers → Open encoder workers** to track each variant, cancel a job or retry a failure. [Reopen the finished test](tools/QUEUE-TAPE.md#reopen-a-verified-comparison) in TapeDeck with its recipe and recorded evidence. The hosted player has no access to your workers.

**Gaps** keeps unpaired previews on screen. Select **Next gap → Report → Inspect gap pictures** to [see the pictures and clocks around a gap](ANALYZERS.md#inspect-gap-pictures). Use the optional local image model for one extra suggestion if available.

## Playback and reports

**Play** uses the original media on your device. After comparison, replay follows the accepted pairs and their timestamps. Slow displays catch up to the latest due pair. Use the arrows to check each one individually. The browser can miss frames or take fewer samples on long clips. **Report** opens first. Choose another analysis tab to inspect individual measurements.

Follow an individual track in **Streams**. Open a local MP4 or MOV, choose **Inputs** if shown and move the slider. Switch to **Audio** for channel levels or **Picture** for video rates. [Read the chart scales and measurement limits](ANALYZERS.md#compare-bitrates).

## Explore the instruments

The bench opens with empty decks. In a desktop window at least 1,180 pixels wide, deck A sits above deck B on the left. The picture monitor is in the center and the selected instrument shows its readings on the right. Longer reports scroll with the page.

On phones, A and B sit side by side above the monitor. Tap **Edit decks** to restore the start times and analysis length during playback or after matching. The report and graphs follow the controls.

Switching instruments preserves playback position. Click **Report** to export or print the alignment map. The report describes captured samples. For decoded frame counts, use the native commands with the matching release.

* **Streams** shows display size, file duration, browser presentation statistics and sample intervals. [Compare bitrates](ANALYZERS.md#compare-bitrates) for the loaded files and individual MP4 or MOV tracks. For packet rates, use **MPEG-TS → Multiplex bitrate**.
* **Picture** switches between overview and level graphs. The [activity traces](SIGNALS.md#perceptual-activity) retain each deck’s clock, including when clips share no pairs.
* **Cadence** shows the rate ratio and gaps per deck. Select an unpaired picture to see it between its actual neighbors. Export the map as CSV.
* **Audio** measures the selected interval on each deck. Choose **Measure A**, then **Measure B**. Open **A/V sync** for video offset and, where there is sufficient evidence, relative drift.
* On the separate [tools page](lab/videobench/tools.html), **Quality** and **Media analysis** import native measurements. **Filters** offers 34 local commands and a searchable inventory from an installed build. See the [instrument guide and reproducible checks](SIGNALS.md).


## Follow a picture across graphs

**Inspect a quality drop.** After comparing two clips, open **Graphs**. Choose a measurement, add another with **Compare with** and zoom in. Use the arrows to step between readings. **Fit** shows the whole range again. New VMAF reports link to the preview by both picture timestamps. Older reports and packet arrival charts have separate clocks.

From **Scopes**, press Shift+Tab and Enter to open **Graphs**. On the Quick test card, tab to the position slider. Press ← once from pair 10. A reads 1.125 seconds and B shows a dash. Press → to see both clocks again. To reproduce the illustration, choose **A · Audio · Mono · Waveform** and compare it with **A · Peak regional activity**. Escape returns focus to **Graphs**.

![The shared cursor marks the waveform and peak regional activity on A at 1.250 seconds. B reads 1.125 seconds.](docs/graphs.png)

A missing picture shifts the numbering on one deck. Use the two time readouts to see which pictures are paired. If either clock disagrees with a timed VMAF record, the missing score stays blank. Packet arrival time needs a receiver clock and stays separate.

**Where did the picture change?** Open **Picture → Preview measurements → Intervals** for near-black and still runs. Check both decks and unpaired sections. [Inspect levels, precision, blockiness and motion in the CLI report](PICTURE-QUALITY.md#locate-picture-defects).

### See scenes on a graph

After the picture preview runs, open **Graphs**. When the player detects a cut, a numbered strip above the graph shows the scenes on that deck’s clock. The highlighted section follows the cursor. Zoom in for short scenes. The strip ends with the sampled preview even if audio or scores continue.

Open **Range & limits → Analysis range** to inspect one scene. **Picture → Scene cues** lets you step before and after a suspected cut. Flash markers stay inside the current scene. These are estimates from sampled pictures. A fast edit can fall between samples.

### Export graph readings

In the web player, pick a **Measurement** in **Graphs**. Open **Range & limits**, move to the first reading you want and choose **Set in**. Move to the last reading and choose **Set out**. Check the times beside **Selected**. Zoom in to inspect a detail or choose **Fit** to see the full plot. These controls change the visible **Window** and keep your selection.

Check the deck, measurement, unit and row count above **Save range CSV**. Only the primary measurement goes into the file. If you select readings 11 through 18, expect eight data rows, including any blanks. [Read the CSV columns and limits](ANALYZERS.md#inspect-a-limit-crossing).

## Full-resolution quality

[Which pictures did we score?](PICTURE-QUALITY.md) covers the two FFmpeg filters, thumbnail scaling, field order, luma range, 10-bit inputs and the [reproducible format checks](tests/broadcast/working_picture.py). Matching across sizes and scoring at a common resolution are separate operations.

**Run VMAF** in the **VMAF** tab scores matched pictures from the two complete local files. The browser uses WebCodecs and an on-demand WebAssembly build of libvmaf. The Mac app uses native FrameAlign and FFmpeg. Check the pair map and coverage alongside the three scores. [Scoring limits and saved reports](NATIVE-VMAF.md) explain how these differ from the playback preview.

For a custom command, open [Tools & setup](https://ensomnia.net/lab/videobench/tools.html). Choose VMAF, PSNR, SSIM or full-reference CAMBI. Turning all four off logs alignment alone. Follow [model setup](HOME.md#run-the-copied-command-outside-docker) for VMAF. Run the copied command with [patched FFmpeg](https://github.com/groovybits/ffmpeg-phalign) in a fresh directory containing `reference.mp4` and `encode.mp4`. It writes `alignment.log` and, when scoring, `quality.json`. Open raw FFmpeg logs in Tools & setup. The player's saved-report viewer needs FrameAlign's pair map and file digests.

Already have both files? Open **VMAF**, choose A and B, then select **Run VMAF**. [Check the scoring profile](NATIVE-VMAF.md) first. The web and Mac players can open supported MOV, MP4, WebM, Matroska and MXF recordings for scoring. Compare two BT.709 SDR clips or use the separate HLG signal diagnostic. Check which pairs were scored and the working size. Supported browsers and the Mac app process local files on your device.

**Automatic VMAF.** In **Analyzers**, turn on **VMAF after analysis** to score two completed local recordings. The monitor shows **Queued** while pictures are being matched. Opening VMAF to check progress keeps that comparison running. If you turn on the switch after matching finishes, scoring starts on the current pair unless a verified score is already available. VMAF can then score the full recordings while the audio meters scan them. Stopping one pass leaves the other running. Live inputs skip these offline passes.

**Different frame sizes?** Put **Alpine light 360p** in A and **Alpine light 180p** in B. Open **VMAF** and choose **VMAF options** if shown, then **Run VMAF**. B fits A’s 640 × 360 picture automatically. Only matched pairs count. [See scoring limits and compare the two runs](NATIVE-VMAF.md#which-clips-work). For custom sizing on Mac and the CLI, [choose a target and check luma range](PICTURE-QUALITY.md#compare-different-picture-sizes).

**Different frame rates?** [Review clock gaps and rate changes](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) with `tools/framealign-lab --compare --timing exact` or select nearby times with `--timing nearest --tolerance 1/60`. Both preserve the original scored pairs.

**Interlaced broadcast and progressive stream?** In the Mac app, open **Cadence → Deinterlace**, choose the first field on the interlaced deck and leave the progressive deck on **Off**. The [field timing guide](PICTURE-QUALITY.md#compare-interlaced-and-progressive-video) covers the controls, exact source timestamps and a two-file command. The hosted player uses the browser decoder.

## Find the same scene in two recordings

Two stations air the same show. One takes a longer commercial break. Where does the program pick up again in each recording?

The AWS Media Blog shows one way to answer that question in [Automatically compare two videos to find common content](https://aws.amazon.com/blogs/media/automatically-compare-two-videos-to-find-common-content/). Its example uses MediaLive, S3 and Lambda to compare sequences of sampled pictures. **For a quick check on your own computer**, [open VideoBench](https://ensomnia.net/lab/videobench/) and drop one recording on each deck. The comparison runs locally without an AWS account or a media upload. Use **Next gap** and the A/B wipe to see where the pictures line up again.

[Try a two-second break with generated footage](EXPERIMENTS.md#find-a-break-in-a-program) or [run the whole player locally](INSTALL.md#run-the-player-in-a-container).

When playback misses pictures, the browser can recheck both compatible local MP4s. It withholds disputed pairs. On compatible HLG files it can compare decoded picture values before display conversion. Check the [capture notes](tests/ui/PREVIEW.md) and verify a suspected omission against the original recording.

[File recovery](RELEASE.md#recover-pairs-in-completed-files) can retry a gap in a completed sample. The browser and the native tools share the 1.1.0 Rust source. VideoBench works on captured thumbnails. On the tools page, the FFmpeg commands in **Filters** and **Quality** use full-resolution regional checks. These checks can establish a first match from motion before and after a picture. The native tools can also [verify timing gaps between three accepted pairs](RELEASE.md#half-and-double-rate-video) in half- or double-rate video. For clips with shared audio, **Filters → A/V offset change** also uses sound to check timing. The [manifest](suite.json) identifies each build. [Compare the same 386 native cases](RELEASE.md#verification-scope).

## Try a broadcast recording

Choose **TapeDeck** to browse recordings with local thumbnails. For an example, open **Test Tapes** above the tapes, select SPTS or MPTS and load it into A or B. Each recording is five seconds of H.264 picture and AAC audio. Use **MPEG-TS** to explore the original multiplex, or inspect the selected video on the monitor.

| Tape | Programs | Video and audio PIDs |
| --- | --- | --- |
| SPTS | One service, 101 | 256 and 257 |
| MPTS | Choose 101 or 202 | 256 and 257 for 101, 512 and 513 for 202 |

Choose **Test Tapes → Closed captions & teletext** to [try both caption readers](ANALYZERS.md#closed-captions-and-teletext). Start with **Clean A + B**. Then try a delayed caption, an interruption or a two-program multiplex with missing teletext on B. Choose **MPEG-TS → Captions → On picture → A + B** to monitor both services on a linked picture. On the standalone Mac, packet-only examples show both text panels. Use the deck file pickers for linked playback.

These are local recordings. A transport clock can show PCR spacing. Measuring packet arrival intervals requires a capture with arrival timestamps.

**MPEG-TS** graphs a local recording directly. Choose **Scan A** or **Scan B**, then select a program and a stream. The web bench and Mac graph PID traffic and clock spacing with packet error markers. The Mac source decks also support playback for compatible H.264 and HEVC services. Local recordings stay on your device.

**Mac** · Compare compatible TS recordings with **Choose file**. In **MPEG-TS**, look for **Selected TS pictures**. Step through the pairs and compare the original video PID, packet position and presentation timestamp. The link needs unique timestamps and at most 4,096 video packets per service. A scan without a verified clock map still shows transport measurements.

[Compare recorded MPEG-TS files](transport/COMPARE.md) with the optional local tools. Open the report in **Streams** to trace a picture to its packet, inspect clocks and splices, or compare supported captions.

**Comparing two transport streams?** Choose a local .ts on each deck. The browser selects a single video automatically or asks for the program and video PID. Use **Report** for pictures and **MPEG-TS** for the full packet map. **VMAF after program selection** is on by default. Both decks need a video. You can switch panels while the monitor shows progress. Turn it off in **MPEG-TS** to skip automatic scoring for this session.

**Picture without sound.** If the player reports AC-3 or MPEG audio with a PID, that track is present but unavailable for listening here. Check the program for an AAC alternative. If no audio is listed, inspect the program map under **MPEG-TS**. An unverified map cannot establish that the file is silent.

**Listen to a program.** In this browser build, the player selects AAC automatically only when it is the sole listed track. For several tracks including AAC, choose an audio PID under **Listen A** or **Listen B**. Press **Play** and choose **A** or **B** under **Speaker**. To save a copy, choose the track separately under **ENC → Audio to keep**. Check the language, PID and list of omitted tracks before saving an MP4. See [recording limits](ANALYZERS.md#choose-a-transport-program). Use **LLM AI 🧠 → Models** for optional help with [report notes](ANALYZERS.md#local-model-setup).

## Rehearse a handoff

Put recordings of the primary on A and the spare on B. Compare them, open **A/V sync → Rehearse a primary / spare handoff** and check the last second of matched pictures. Confirm a common program and clock origin only if both recording starts represent the same instant. A match alone cannot prove that. With enough evidence the panel suggests which feed to delay and by how much. Missing or unstable timing can withhold the suggestion.

Use **Cue last second**, play and select **Preview A** or **Preview B**. The speaker has its own selector. A preview from a gap moves to an actual matched picture. These controls affect local playback only.

## Keep and compare your work

Choose **TapeDeck** to open the VideoBench archive. The web player can save and reopen decks in the same browser profile. The [iPhone and iPad app](desktop/ios/README.md#opening-a-saved-tape) has its own library. Mac uses folders you choose. On Mac, **MPEG-TS** can open a local recording and select one program from a multiplex for playback. For aligned packet and caption evidence, open an optional [paired report](transport/README.md) under **Streams**.

**Save a tape in the browser.** With a local clip on either deck, open **TapeDeck → My tapes**, enter a name and choose **Save tape**. Check the confirmation for what was saved. Keep your original files. Clearing site data can erase your tapes.

**Keep more than one version.** On the web, the first local clip appears by name in the deck menu immediately. Open that menu and choose **Keep … in working tape** if you want to keep the file before replacing it. You can keep a movie from Test Tapes while its preview runs. When the source is already on the working tape, its entry appears in the picker. The Quick test card generates pictures and tones in memory. Choose a movie reel for a file you can keep. Completed camera takes and local encodes join the working tape automatically. Each deck’s **On this tape…** menu lists sources and copies, with the parent number when available. Load any version into A or B, choose either **ENC** button, then check **From** and **To**. Save the tape before clearing the bench or closing the page. The set holds up to 64 entries, subject to storage and file limits. The report covers the selected comparison.

Open **TapeDeck** to check the list before saving. **Remove** takes an inactive item out of both menus. It leaves the original file and previous saves intact. For a selected local broadcast program the tape keeps the full source, including other services. Older saves labeled **Selected video only** can replay only the stream they kept.

**Find it again.** In the same browser profile at the same address, choose **Recent ↓** from TapeDeck or Test Tapes. The shortcut appears when the player finds saved tapes. The newest tapes appear first. Check the title and save time, then choose **Load** to restore the clips, start times and analysis length. For a comparison with ratings, expand **Saved personal ratings** in **Report**. [Troubleshoot a missing tape](SUPPORT.md#finding-a-saved-tape).

**Reopen a graph.** In **Graphs**, choose a Picture metric on A or B. Save the comparison from **TapeDeck** and open it again. In **Report**, expand **Saved picture**. Move the sample slider to inspect the selected deck. A match also moves the preview pair. A sample without a partner shows its own time and keeps the previous pair selected.

**Revisit a program.** With the MPEG-TS analyzer enabled, let the scan finish before saving. The saved charts show that video PID’s share of the original multiplex and the spacing of its program clock references. The section slider follows packet order. It measures neither network arrival times nor wall-clock playback. [What stays with the tape](tools/QUEUE-TAPE.md#reopen-picture-and-transport-graphs).

Load a master in A and compare up to six encodes in B. Follow the picture and audio traces to a moment worth inspecting, then rate the result and export your observations.

**Compare several encodes.** Select the local variants together in B. Compare each in turn. A check mark identifies a completed result. Switch back to restore the pictures, measurements and cursor. A new reference or different timing settings can invalidate earlier comparisons. Use Clear to release the current set.

[Check an export](EXPERIMENTS.md#check-an-export) against your destination shape, file size and track requirements. Review a draft and save the chosen file locally.

[Review an edit](EXPERIMENTS.md#review-a-cut-without-changing-the-master) from Picture. Approve and undo cuts, reorder clips, export a decision list and render supported originals with sound from the command line.

[Compare blind](EXPERIMENTS.md#compare-blind). Rate two copies of the same picture without seeing their settings, repeat a round and reveal the file choices. Review scene coverage and measured quality alongside your notes.

[Save two encodes in one tape](EXPERIMENTS.md#keep-both-encodes-in-tapedeck). Reopen the reference, both outputs and their measured previews together. Switch between B1 and B2 at their saved starts, then save a new experiment without overwriting the first.

**Keep a result.** On a trusted browser, open **Saved results → Save current result** for each comparison you want to keep. Later, load the same videos in the same order, set the original starts and analysis length and choose **Reopen result**. The player checks the full contents of each file. See [storage limits and removal](SECURITY.md#saved-results). On Mac, export a CSV before closing the window to keep the measurements. In the [Mac app](desktop/macos/README.md#local-tapes-on-the-mac), **File → Save Local Tape…** copies the active media and cues to a folder you can reopen after quitting.

[Run an encoding experiment](EXPERIMENTS.md) on Mac or from the command line to compare up to six encodes, change frame rate, add audio and repeat a saved run.

## How the four tools fit together

Open a tape in [TapeDeck](https://ensomnia.net/lab/videobench/#shelf). Compare the master and encode in VideoBench. Use FrameAlign for the same matching engine in a script, or use FFmpeg PHAlign to pass aligned pictures to the next filter. Keep the accepted pairs, gaps and source clocks with the report.

Run `python3 -IB tools/suite.py --list` to see the four tools and their pinned sources without installing anything. The [installation guide](INSTALL.md) covers the player, command-line tools and recovery.

## Run locally

[Home installation and queue settings](HOME.md) · [Docker and Podman Compose](compose.registry.yaml) · [Offline FFmpeg reports](HOME.md#offline-analysis)

From the source folder, run `python3 tools/serve.py --open` with Python 3.11 or later. Or run `docker compose up --build` or `podman compose up --build` and open [the local bench](http://127.0.0.1:8080/). One comparison runs at a time by default. **Player setup** generates a command for 1–4 simultaneous comparisons. No footage goes to the queue.

## What the tests cover

**[What changed in 0.4](CHANGELOG.md#perception-studio-040)** · On [210 evaluation cases](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md), the Rust CLI and the FFmpeg `framealign` filter found 1,029 more correct picture pairs. Coverage rose from 58.16% to 63.77%. Browser previews use thumbnails and can give different counts. [Check the 0.6.0 field workflows](ROADMAP.md#06--field-testing-and-everyday-reliability).

[Compare the same pictures with and without audio guidance](RELEASE.md#optional-audio) · [Reproduce the comparisons](RELEASE.md#repeat-the-tests)

[Broadcast format tests](tests/broadcast/BROADCAST.md) · [Native fidelity, MXF, live inputs and hosting roadmap](RELEASE.md#broadcast-input-and-production-roadmap)
