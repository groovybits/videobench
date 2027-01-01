# Perception Studio support

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install or update](INSTALL.md) · [Historical 1.1.0 guide](https://ensomnia.net/lab/manuals/) · [Online help](https://ensomnia.net/lab/support/) · [Ask a question](https://github.com/groovybits/videobench/discussions/categories/q-a)

**Check the player without sharing a recording.** Save any work you want to keep. Choose **Test Tapes → Quick test card → Run reel**. Look for 23 matched pairs. Turn on **Gaps** to see the extra picture on A. If that works, try a short local clip with the same settings that caused the problem.

## Choose the right app

Check for **2.0.0+b1b9da70** beside VideoBench in the [web player](https://ensomnia.net/lab/videobench/). If you only see file averages, check the [track requirements](ANALYZERS.md#compare-bitrates). The new file charts require 1.8.2 or later. The [direct Mac download](https://ensomnia.net/lab/downloads/#mac-download) is **1.9.0 (37.0)**. For larger encodes from A, [save the file and inspect it on B](desktop/macos/README.md#save-a-large-file-and-inspect-it-on-b) with local FFmpeg. Existing internal testers can install **1.9.0 (70)** via TestFlight on iPhone, iPad and Mac Catalyst. [TestFlight build 70](desktop/ios/README.md#test-190-70) does not include Candle. To try it, use the [standalone Mac model picker](desktop/macos/README.md#local-candle-answers) or a [compatible desktop browser](https://ensomnia.net/lab/support/#candle-setup).

* **Windows and Android** — [Install or bookmark VideoBench](INSTALL.md#install-the-web-app) from Chrome, or Edge on Windows. If the install option is missing, you can use the same player in the browser.
* **iPhone and iPad** — Use the [web player](https://ensomnia.net/lab/videobench/) while the [App Store release](https://ensomnia.net/lab/downloads/#apple-store) is pending. If you have a [TestFlight invitation](INSTALL.md#get-the-iphone-or-ipad-app), include the build number shown in TestFlight when reporting a problem.
* **Mac** — The full app runs on macOS 14 or later, on Intel or Apple silicon. Choose the disk image for live network inputs, camera controls and native tools. Invited testers on macOS 15 or later can also [test the sandboxed Mac app](INSTALL.md#test-the-mac-app-with-testflight). Its library is separate from the full desktop app.

[Device help](https://ensomnia.net/lab/support/#devices) · [Compare features](PLAYER.md#what-can-i-do-on-this-device) · [Try a workflow](https://ensomnia.net/lab/features/#use-cases)

## Where is the question box on iPhone?

After analysis, tap **LLM AI** in the web player. If the browser has no built-in writer and you haven’t selected another model, **Measurements** shows **Ask about your results**. Tap the field to open the keyboard. Enter a question and choose **Send**.

If you’re in **Apple Intelligence · Writing Tools**, tap **Ask a question with Measurements** to return to your draft. For a written summary, [select the report text](PLAYER.md#read-the-report-and-ask-a-question) and use the system menu on a supported device.

## My picture analysis stopped when I switched tabs

Return to the same web tab and leave the clip and start time unchanged. With **Analyze on load** enabled, the player can continue a paused local read or start it over. If you pressed **Stop**, press **Play** to retry. Pause or let playback finish to see the report.

If the browser cannot play and analyze together, turn off **Settings → Analyzers → Analyze on load**, choose **Inspect** on the deck and keep the tab visible. Try a shorter [analysis length](PLAYER.md#choose-a-start-for-each-deck) if needed. A closed or reloaded tab requires a fresh load.

## Why is my analysis length invalid?

For total seconds, clear any prior timecode with **Full clip**, then type a value like `90.5` in the seconds box alone. In a clock, minutes and seconds each run from `00` to `59`. Use either decimal seconds or frames. Clear **FF** and switch the separator back to `:` before entering a fraction.

For a [duration with frames](PLAYER.md#choose-a-start-for-each-deck), choose a frame rate. At 24 fps, valid frame numbers run from `00` to `23`. To enter exactly ten seconds at any rate, use `10` or `00:00:10`.

For drop-frame timecode, tap the separator before **FF** until it shows `;` and choose **29.97 fps** or **59.94 fps**. The first frame of each minute is numbered `02` at 29.97 fps or `04` at 59.94 fps, except every tenth minute when numbering starts at `00`. At 29.97 fps, for example, use `00:01:00;02` at minute one and `00:10:00;00` at minute ten.

## Find a saved preset

On the web, open **Record → Advanced settings → My presets**. Use the same browser profile and site where you saved it. Pick a name and choose **Load preset**. Review the fields before you start. If you choose a quick profile while loading, reopen Advanced settings and load the preset again. Browser storage can be cleared, so keep a separate copy of important recipes. A preset does not include your clips or ratings.

## Installing on a Mac

Open the [Mac disk image](https://ensomnia.net/lab/downloads/), drag VideoBench to Applications and wait for the copy to finish. Eject the disk before launching the app from Applications. [Check the installer and its checksum](INSTALL.md#install-videobench-on-a-mac) if it fails to open.

If Chrome says **Blocked by your organization**, ask your administrator to review the download policy for ensomnia.net. You can also use [VideoBench in your browser](https://ensomnia.net/lab/videobench/) if permitted. The installer requires no separate certificate or security exception.

## Mac beta audio

The Mac beta can measure supported mono and stereo AAC-LC audio on a saved tape before playback. Check **Audio** on both decks after reopening a tape. For other formats, try **Measure A** or **Measure B** with the app in front. If a meter stays blank, check that the clip has an audio track and audio analysis is enabled. Include the track format, macOS version and last step in TestFlight feedback. Keep personal recordings private.

## Camera and microphone

* **No camera button** — On the [secure web player](https://ensomnia.net/lab/videobench/), look for **Tuner** on the deck. On the full Mac app, stop the deck’s network tuner to reveal **Camera**. In the iPhone and iPad app, record in Camera and choose the saved clip on A.
* **Preview refused or blank** — Check the camera permission for the browser or app. Try **Default camera or webcam** with sound off. **Start preview** requests access. Press **Record** when the picture appears.
* **Silent preview** — Preview is muted. Before recording, choose **Include microphone** and allow access if you want sound. For a shared window, the browser may offer shared audio separately. Play the finished original and check its audio before comparing B.
* **Recording will not load** — Try **Retry preview** or **Save clip** while the take is still available. Try a shorter recording. [Follow a complete camera comparison](PLAYER.md#compare-a-camera-recording).

## Recording and playback

| What happened | What to try |
| --- | --- |
| Local TS program sounds silent | If **Listen A** or **Listen B** appears, choose a compatible AAC track by PID. Press **Play** and choose the deck under **Speaker**. For a copy, choose the track separately under **ENC → Audio to keep**. If the program lists no audio, the quick copy shows a video-only notice. In Advanced settings choose **Audio & track selection → Audio encoder → No audio**. |
| New copy sounds silent | Choose the output deck under **Speaker** and raise the monitor volume. Check the saved copy in another player and look for an audio track in **Streams**. A quick copy from an MP4 or MOV can be video-only if the source audio was incompatible. |
| The HEVC color check stopped | For the [browser HEVC preset](PLAYER.md#browser-hevc), use a progressive, upright H.264 MP4 tagged limited-range BT.709. If the encoder cannot confirm the range, choose **Switch to H.264** and review your settings. Both decks stay in place until you encode. |
| Why are there black bars around my camera picture? | [Camera preview](PLAYER.md#compare-a-camera-recording) shows the size and aspect ratio. A 4:3 picture needs side bars to fit a 16:9 frame without stretching. Check the notice in **ENC**. If the player reports conflicting pixel shapes, keep the master and check its display settings before converting it. |
| Why does my vertical video look stretched on B? | In web versions before 1.8.15, the 1080p MPEG-TS preset could stretch vertical movies. Use the updated [transport preset](PLAYER.md#transport-delivery) with the original movie on A. Check for the side bars notice, encode again and save a new TS or HLS ZIP. |
| Why does the TS bitrate differ from my target? | [Video target](PLAYER.md#full-file) requests a video rate. The actual H.264 average depends on the encoder and the pictures. TS also carries sound and packet overhead. If the browser returns unexpected picture times, review a higher target or use a different browser. The player leaves the previous take in place. |
| Why did MPEG-TS stop near the end? | Look beside the encode button for the stage and reason. For a short copy, the temporary MP4 must fit in 64 MiB and the transport stream in 96 MiB with the Browser encoder on the web or in TestFlight 1.8.27 (66). Try the suggested **Video kb/s** or use a shorter source. Earlier versions, including TestFlight 63, allow 32 and 48 MiB respectively. |
| Why did Full file leave B unchanged? | Choose **To B** and check the destination in [Full file](PLAYER.md#full-file). The custom path can keep up to 256 MiB on B with enough space and playback support. The original-rate route can keep 96 MiB. Save larger files before leaving the panel. |
| Why is the TS rate different from my setting? | The target applies to video. Check the H.264 average for the encoder result and the TS average for the complete file. Constant is a request. Browser encoders can miss the target. If encoding stops on picture timing, try a higher target or another browser. |
| Where are my scene boundaries? | Let picture preview run. Open [Graphs](PLAYER.md#see-scenes-on-a-graph) and look above the plot. A strip appears when the preview detects a cut. Choose **Picture → Scene cues** to inspect cuts and flashes. |
| How do I save a recording that exceeds the short TS limit? | Choose [Full file](PLAYER.md#full-file) under ENC on a compatible build. Keep the movie and enough space for the recording and the download. Scan B offers a packet summary above 256 MiB. |
| Why does an AV1 MP4 play but fail in VMAF? | The quality reader needs access to the original decoded planes. Check [AV1 input limits](NATIVE-VMAF.md) and the decoder on this device. If the MP4 and AV1 headers disagree, keep your original and check how the file was packaged. Changing the color assumption cannot fix a header conflict. Try a short 8-bit AV1 Main MP4 made with VideoBench. Keep the original file. |
| How do I retry an interrupted preview? | Return to the tab. With **Analyze on load** enabled, press **Play** for unfinished work. In manual mode use **Inspect**, **Compare clips** or **Report → Compare again**. Reloading loses in-memory progress. |
| Why does my TS have picture but no sound? | Read the audio type and PID. If the program has several tracks including AAC, select that track in [Listen A or Listen B](PLAYER.md#check-the-output). A picture-only warning can mean the selected track needs another decoder. |
| Where is Save after closing ENC? | In browser player 1.8.34, select the picture size and frame rate on either deck. Choose [Download in Stream info](PLAYER.md#download-the-clip-on-a-or-b). A playlist excerpt needs the complete recording. A TS file includes every program. |
| Why is AV1 unavailable? | Check the browser player version and [MP4 · AV1 · 8-bit · Source requirements](PLAYER.md#browser-av1). The 1.8.34 player checks encoding and playback. For a different rate, start with the 8-bit preset and choose **Output fps**. If the check fails, try Source or choose another codec. TestFlight build 66 offers H.264 and HEVC under On device. |
| Why is the audio choice blocked? | For browser AV1 or HEVC, start with one compatible mono or stereo AAC-LC track. To keep sound, prepare the audio first. **Switch to video only** removes all sound from the new file. A stays intact. |
| Which button encodes? | Choose **ENC** on the source deck, then check **From** and **To**. Both ENC keys start with B as the destination. If a manual analysis is running, finish it or confirm that you want to stop it. |
| Why can’t I change the frame rate on B? | Check the version beside VideoBench. In browser player **1.8.34**, choose **ENC** on B. Use H.264, or an eligible H.264 input with an 8-bit HEVC or AV1 MP4 preset. Leave Full file off. [Choose Output fps](PLAYER.md#re-encode-h264-at-a-different-frame-rate) under **Advanced settings**. In TestFlight 1.8.27 (66), select the Browser encoder and check the available rates. The dedicated **On device** encoder uses source timing. |
| Can I keep camera audio in TestFlight? | The [on-device encoder](desktop/ios/README.md#try-the-on-device-encoder) can re-encode one continuous mono or stereo AAC track at 44.1 or 48 kHz. Check the audio choice before starting, then select **Play B** and the **B** speaker after encoding A to B. |
| Record dismissed the keyboard | On iPhone or iPad build 51, finish editing the bitrate and dismiss the keyboard first. If the progress bar has not started, tap **Record A → B** or **Replace B**. The hosted player includes the first-tap fix. |
| The browser didn’t report a picture size | Leave the original in place. If the other deck is empty and **ENC** is offered, check whether the full local MP4 or MOV can be encoded to H.264 there. Review audio before starting. Otherwise try a compatible H.264 MP4 or another browser. Missing dimensions alone tell you nothing about the resolution. |
| The browser cannot use my recording settings | If offered, choose **Use automatic size** to clear both dimensions or **Try 1.5 Mb/s** to lower the target. **Check again** retries an inconclusive check. Review the settings, then start recording when ready. |
| ENC or REC reports missing video samples | Wait for the camera to finish saving or the file transfer to finish. Select the complete original MOV again. |
| ENC or REC stops at “Checking frame times” | Keep the original. On the web, follow the timing message. For gaps, speed changes or a delay over 250 ms, export a continuous MOV or MP4 and try again. If only AAC fails, turn off **Keep original audio when compatible (AAC)** for a silent copy. |
| Recording reached 99% | Wait for the first picture check. When the copy is ready, close **Record** and choose **Play B**. The new copy starts paused. |
| Scoring stays idle after replacing B | For a new recording on B, check **Analyze on load** and **VMAF after analysis** in Analyzers. Open **Analysis → VMAF** for eligibility details or a manual run. |
| The recording finished but B did not change | If the player offers **Save MP4**, save the completed file **before closing Record**. Try playing that file separately. The previous B stays in place if the picture check fails. Try a smaller picture size or a shorter clip. |
| B is shorter than A | Check the notice in **Record**. For supported ordinary MOV and MP4 files the web player and mobile app copy the first 120 seconds or 3,600 frames, whichever comes first. At 60 fps that is one minute. A retains the full original. [Check recording limits](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser). |
| B has no sound or the colors look different | Read the completion message. A quick copy can omit incompatible audio. Device-rendered SDR can differ from A. Keep the original and check both decks before sharing. |
| Mac encoding or VMAF is unavailable | Check [quick recording tools](desktop/macos/README.md#make-a-quick-copy) and the separate [native VMAF requirements](desktop/macos/README.md#matched-vmaf). Basic playback and the test card work without those tools. |

## Reading the comparison

**Why is there no browser suggestion?** Read the measured values first. Check **Models** for device support or download progress. Remove filenames and links if the player flags a private reference. If the writer times out or returns no text, ask about one measurement. If a number or unit could not be verified, use **Measurements**.

With **Analyzers → Analyze on load** enabled, look in **Report** for the pair count before playback. Otherwise choose **Analyze**. If the count is low, check that both decks show the same scene and adjust the [start times](PLAYER.md#choose-a-start-for-each-deck). A gap can mean the matcher could not identify a corresponding picture. Review the neighboring pictures before calling it a dropped frame. A [quality score](NATIVE-VMAF.md#what-the-numbers-mean) covers only the pairs that were scored.

**Where are the links behind a summary?** In the web player, open **Report → Results at a glance** and look for **Check against measurements**. The buttons depend on the readings available in the current report. Wait for an active scan to finish, then [open the measurement](ANALYZERS.md#check-the-report-summary). You can leave **Auto-summary** off.

**Why did my report open without a written summary?** In TestFlight **1.8.27 (66)**, [automatic Apple summaries](PLAYER.md#read-the-report-and-ask-a-question) run on eligible file reports when Apple Intelligence is ready and selected. Check **LLM AI → Models → Check this device**. Turn **Auto-summary** off in **Report** to stop for this session. Live inputs require a manual request. In the web player, select a supported local writer and choose **Report → Enable auto-summary**. Measurements remain available without a writer.

## Exporting a graph range

**Why does my CSV include readings outside the zoomed view?** The web player exports the range shown beside **Selected**. Zoom changes the visible **Window**. Use [**Set in** and **Set out**](PLAYER.md#export-graph-readings) to change the exported range.

**Why is Save range CSV unavailable?** Include at least one measured value. Clear any unwanted limits or enter numbers with the minimum at or below the maximum. [Check the units, blank values and limits](ANALYZERS.md#inspect-a-limit-crossing).

## Finding a saved tape

Keep the originals. Avoid clearing site data or deleting the app while looking for saved work.

* **Browser** — Open the same address in the same browser profile on the same device. Choose **TapeDeck → Recent ↓** and look for the title and save time. Choose **Load** to [reopen the tape](PLAYER.md#keep-and-compare-your-work). If the player says it saved the tape but could not confirm the listing, close and reopen TapeDeck before saving again to avoid a duplicate.
* **iPhone or iPad app** — [Reopen the tape](desktop/ios/README.md#opening-a-saved-tape) inside Perception Studio. Its library is separate from the browser.
* **Mac TestFlight app** — Open **Perception Studio → TapeDeck** and choose **Load**. If you saved a folder containing `Tape.json`, use the [desktop download](INSTALL.md#install-videobench-on-a-mac) to reopen it.
* **Mac desktop download (.dmg)** — Choose **TapeDeck → Open local tape…** and select the entire [tape folder](desktop/macos/README.md#local-tapes-on-the-mac) containing `Tape.json` and the recordings.

**Missing an earlier copy?** In a browser build with tape sets, reopen the saved tape and look in the menu on either deck. A working set lasts only until you clear the bench or leave the page. In the new player, choose **Keep … in working tape** from the deck menu for a local file (**+ Source** in earlier builds), or **Record clip** for a permitted direct download. Save from **TapeDeck** before changing sessions. A **Selected video only** entry cannot recover other programs from an older save. Reopen your original TS to use them.

## Report a problem

**Using TestFlight?** Send beta feedback from TestFlight. Include the build number, the last step that worked and the exact message. If an encode stopped, say whether the clip came from the in-app camera, Photos or Files, which deck you recorded from and the preset you chose. A text description is enough. Crop out names and personal footage if you include a screenshot.

[Report a bug](https://github.com/groovybits/videobench/issues/new/choose) with the version beside VideoBench, the app build if applicable, device, operating system and browser. Include the signal or file format, selected preset, steps, expected result and first unexpected message. Mention whether the test card worked.

Public reports are visible to others. Leave out footage, stills, names, file paths, stream addresses, signed links and credentials. For a sensitive security issue, [contact the maintainer privately](SECURITY.md).
