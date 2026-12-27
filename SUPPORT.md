# Perception Studio support

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install or update](INSTALL.md) · [Manuals](https://ensomnia.net/lab/manuals/) · [Online help](https://ensomnia.net/lab/support/) · [Ask a question](https://github.com/groovybits/videobench/discussions/categories/q-a)

**Check the player without sharing a recording.** Save any work you want to keep. Choose **Test Signals → Quick test card → Run reel**. Look for 23 matched pairs. Turn on **Gaps** to see the extra picture on A. If that works, try a short local clip with the same settings that caused the problem.

## Choose the right app

The [public web player](https://ensomnia.net/lab/videobench/) is **1.8.0**. The [direct Mac download](https://ensomnia.net/lab/downloads/) is **1.1.0 (27.0)**. While stability checks continue, **1.4.0 (56)** is available through internal TestFlight on iPhone, iPad and Mac Catalyst. Check your version before following the [beta instructions](desktop/ios/README.md#test-140-56).

* **Windows and Android** — [Install or bookmark VideoBench](INSTALL.md#install-the-web-app) from Chrome, or Edge on Windows. If the install option is missing, you can use the same player in the browser.
* **iPhone and iPad** — Use the [web player](https://ensomnia.net/lab/videobench/) while the [App Store release](https://ensomnia.net/lab/downloads/#apple-store) is pending. If you have a [TestFlight invitation](INSTALL.md#get-the-iphone-or-ipad-app), include the build number shown in TestFlight when reporting a problem.
* **Mac** — The full app runs on macOS 14 or later, on Intel or Apple silicon. Choose the disk image for live network inputs, camera controls and native tools. Invited testers on macOS 15 or later can also [test the sandboxed Mac app](INSTALL.md#test-the-mac-app-with-testflight). Its library is separate from the full desktop app.

[Device help](https://ensomnia.net/lab/support/#devices) · [Compare features](PLAYER.md#what-can-i-do-on-this-device) · [Try a workflow](https://ensomnia.net/lab/features/#use-cases)

## Where is the question box on iPhone?

On the web, **Apple Intelligence · Writing Tools** selects text for the system menu. Tap **Ask a question with Measurements** to see the question field. Measurements uses the report directly. For a written explanation from Apple Intelligence, open the native app on a supported device and check **LLM AI → Models → Check this device**. In TestFlight 1.4.0 (56), choose **Report → Enable auto-summary** to turn on automatic writing for files.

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
| Record dismissed the keyboard | On iPhone or iPad build 51, finish editing the bitrate and dismiss the keyboard first. If the progress bar has not started, tap **Record A → B** or **Replace B**. The hosted player includes the first-tap fix. |
| REC stops at “Checking frame times” | Keep the original. On the web, follow the timing message. For gaps, speed changes or a delay over 250 ms, export a continuous MOV or MP4 and try again. If only AAC fails, turn off **Keep original audio when compatible (AAC)** for a silent copy. TestFlight 1.4.0 (56) still uses the earlier checks. |
| Recording reached 99% | Wait for the first picture check. When the copy is ready, close **Record** and choose **Play B**. The new copy starts paused. |
| Scoring stays idle after replacing B | For a new recording on B, check **Analyze on load** and **VMAF after analysis** in Analyzers. Open **Analysis → VMAF** for eligibility details or a manual run. TestFlight 1.4.0 (56) may still need a manual run after replacement. |
| The recording finished but B did not change | If the player offers **Save MP4**, save the completed file **before closing Record**. Try playing that file separately. The previous B stays in place if the picture check fails. Try a smaller picture size or a shorter clip. |
| B is shorter than A | Check the notice in **Record**. For supported ordinary MOV and MP4 files the web player and mobile app copy the first 120 seconds or 3,600 frames, whichever comes first. At 60 fps that is one minute. A retains the full original. [Check recording limits](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser). |
| B has no sound or the colors look different | Read the completion message. A quick copy can omit incompatible audio. Device-rendered SDR can differ from A. Keep the original and check both decks before sharing. |
| Mac encoding or VMAF is unavailable | Check [quick recording tools](desktop/macos/README.md#make-a-quick-copy) and the separate [native VMAF requirements](desktop/macos/README.md#matched-vmaf). Basic playback and the test card work without those tools. |

## Reading the comparison

With **Analyzers → Analyze on load** enabled, look in **Report** for the pair count before playback. Otherwise choose **Analyze**. If the count is low, check that both decks show the same scene and adjust the [start times](PLAYER.md#choose-a-start-for-each-deck). A gap can mean the matcher could not identify a corresponding picture. Review the neighboring pictures before calling it a dropped frame. A [quality score](NATIVE-VMAF.md#what-the-numbers-mean) covers only the pairs that were scored.

**Where are the links behind a summary?** In the web player, open **Report → Results at a glance** and look for **Check against measurements**. The buttons depend on the readings available in the current report. Wait for an active scan to finish, then [open the measurement](ANALYZERS.md#check-the-report-summary). You can leave **Auto-summary** off.

**Why did my report open without a written summary?** In the web player or TestFlight **1.4.0 (56)**, select a supported local writer and choose **Report → Enable auto-summary**. In the web player, you can also switch **Auto-summary** on beside the model controls in **LLM AI 🧠**. [Automatic Apple summaries](PLAYER.md#read-the-report-and-ask-a-question) are for the next native build. You can review the measurements while a writer is unavailable.

## Exporting a graph range

**Why does my CSV include readings outside the zoomed view?** The web player exports the range shown beside **Selected**. Zoom changes the visible **Window**. Use [**Set in** and **Set out**](PLAYER.md#export-graph-readings) to change the exported range.

**Why is Save range CSV unavailable?** Include at least one measured value. Clear any unwanted limits or enter numbers with the minimum at or below the maximum. [Check the units, blank values and limits](ANALYZERS.md#inspect-a-limit-crossing).

## Finding a saved tape

Keep the originals. Avoid clearing site data or deleting the app while looking for saved work.

* **Browser** — Open the same address in the same browser profile on the same device. Choose **TapeDeck → Recent ↓** and look for the title and save time. Choose **Load** to [reopen the tape](PLAYER.md#keep-and-compare-your-work). If the player says it saved the tape but could not confirm the listing, close and reopen TapeDeck before saving again to avoid a duplicate.
* **iPhone or iPad app** — [Reopen the tape](desktop/ios/README.md#opening-a-saved-tape) inside Perception Studio. Its library is separate from the browser.
* **Mac TestFlight app** — Open **Perception Studio → TapeDeck** and choose **Load**. If you saved a folder containing `Tape.json`, use the [desktop download](INSTALL.md#install-videobench-on-a-mac) to reopen it.
* **Mac desktop download (.dmg)** — Choose **TapeDeck → Open local tape…** and select the entire [tape folder](desktop/macos/README.md#local-tapes-on-the-mac) containing `Tape.json` and the recordings.

## Report a problem

**Using TestFlight?** Send beta feedback from TestFlight. Include the build number, the last step that worked and the exact message. If REC stopped, say whether the clip came from the in-app camera, Photos or Files, which deck you recorded from and the preset you chose. A text description is enough. Crop out names and personal footage if you include a screenshot.

[Report a bug](https://github.com/groovybits/videobench/issues/new/choose) with the version beside VideoBench, the app build if applicable, device, operating system and browser. Include the signal or file format, selected preset, steps, expected result and first unexpected message. Mention whether the test card worked.

Public reports are visible to others. Leave out footage, stills, names, file paths, stream addresses, signed links and credentials. For a sensitive security issue, [contact the maintainer privately](SECURITY.md).
