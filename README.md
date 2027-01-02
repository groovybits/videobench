# VideoBench

**Perception Studio · Ensomnia Labs**

Compare a video with an encode or another recording. Find the same scene after a cut, see where quality changes and check whether the sound still lines up.

**[Open VideoBench](https://ensomnia.net/lab/videobench/)** · [Downloads](https://ensomnia.net/lab/downloads/) · [App Store status](https://ensomnia.net/lab/downloads/#apple-store) · [Historical 1.1.0 guide](https://ensomnia.net/lab/manuals/) · [Use cases](https://ensomnia.net/lab/features/#use-cases) · [Get help](SUPPORT.md)

[Encoding guide](ENCODER-PLAN.md#delivery-editor) · [Formats by device](https://ensomnia.net/lab/formats/) · [Roadmap for 2.0–3.0](https://ensomnia.net/lab/roadmap/#road-to-2)

[Web 2.3.0 release notes](releases/web-2.3.0.md) · [Web 2.2.1](releases/web-2.2.1.md) · [Portable Tape Sets](releases/web-2.2.0.md) · [All releases](https://ensomnia.net/lab/releases/)

## Choose a way to run it

**[Perception Studio 2.1.0](https://github.com/groovybits/videobench/releases/tag/suite-v2.1.0)** · [Release notes](RELEASE-NOTES.md) · [Open the web player](https://ensomnia.net/lab/videobench/). Review MPEG-2 transport streams, select a program and check field order, sound and picture timing.

See [Downloads](https://ensomnia.net/lab/downloads/) for the current signed Mac installer, checksums and Apple testing availability. Check the version beside the player name or in the app before following a release-specific guide.

| Device | Start here |
| --- | --- |
| Windows or Android | Open the [web app](https://ensomnia.net/lab/videobench/) in Chrome, or Edge on Windows. [Install it or bookmark it](INSTALL.md#install-the-web-app). |
| iPhone or iPad | Use the [web player](https://ensomnia.net/lab/videobench/) or check [App Store availability](https://ensomnia.net/lab/downloads/#apple-store). [Install the beta](INSTALL.md#get-the-iphone-or-ipad-app) with an invitation on iOS or iPadOS 18 or later. |
| Mac | [Install the full desktop app](INSTALL.md#install-videobench-on-a-mac) on Intel or Apple silicon with macOS 14 or later. Choose this build for network tuners, local tape folders and FFmpeg tools. Invited testers can also [try the Mac beta](INSTALL.md#test-the-mac-app-with-testflight). |
| Other browsers, local server or Linux container | Try the [hosted player](https://ensomnia.net/lab/videobench/) or [run the suite locally from source](INSTALL.md#run-from-source). |

[Compare features by device](PLAYER.md#what-can-i-do-on-this-device) · [Use a camera or phone recording](PLAYER.md#compare-a-camera-recording) · [See what was tested](PLAYER.md#what-the-tests-cover)

[![VideoBench 1.8.24 in Light Silver. The desktop player shows HD color bars on A, a 720p recording on B and the report on the right.](docs/monitor-decks.png)](docs/monitor-decks.png)

Screenshots from **Browser 1.8.24** · [Side-by-side decks on a phone](docs/monitor-phone.png) · [H.264 options for A → B](docs/encode-options.png) · [Operator guides](docs/studio/README.md) · [Earlier saved tape view](docs/tapedeck.png)

Choose **Settings → Console finish** to switch from the Light Silver default to Classic Dark or Macroblock. Your choice changes the console without altering the video. Select the console artwork in the header for the app version and help.

## Try your first comparison

[Quick test card in the earlier Scopes layout](docs/quick-card.png) · [Earlier phone layout](docs/quick-card-phone.png)

1. Open **Test Tapes → Quick test card → Run reel**. The example comes with the player.
2. Open **Scopes**. You should see **23 matched pairs**. On pair 10, deck A shows 1.250 seconds and B shows 1.125 seconds. B skipped one sample.
3. Turn on **Gaps** if needed and step back one picture on the timeline. You can see the unmatched picture on A. It has no quality score.
4. Choose **Report → Save CSV**. Open `videobench-pairs.csv` and check the 23 data rows. Between pairs 9 and 10, `a_sample` jumps from 9 to 11 while `b_sample` advances from 9 to 10.

[Follow the clocks across two graphs](PLAYER.md#follow-a-picture-across-graphs). The [keyboard walkthrough](PLAYER.md#try-a-missing-frame) also covers stepping through a gap.

Load your original in A and a copy in B. To make your own copy, choose **ENC** (Encode) on tape A, then **Quick settings → Balanced → Encode A → B**. With **Analyze on load** enabled, **View report** opens the comparison after recording. The monitor stays paused until you press **Play**. If you turned automatic analysis off, choose **Compare clips** in this source build.

In the web player and TestFlight, use **ENC → From → To** to choose the decks. In TestFlight, **Encoder → On device** offers [H.264 or HEVC for eligible clips](desktop/ios/README.md#try-the-on-device-encoder). You can record in either direction or confirm replacing the source on the same deck. The original file on disk stays unchanged. Open the readout beneath a tape for codec, frame timing, color tags and individual streams when available. See [release milestones](ROADMAP.md#in-progress-and-next) for native app updates.

**Listen while you watch.** In this source build, **▶** resumes the selected view. Use **A/B** to return to the split picture. Tap a speaker to listen, tap it again to mute or tap the other one to switch. Enable [both speakers](PLAYER.md#choose-a-start-for-each-deck) under Advanced playback for independent monitoring on a shared timeline.

**Load a deck.** Click the cassette or drop videos on its slot. The web player accepts up to six local videos at a time on A or B. Use **URL** for a public link. [See the deck controls and platform differences](PLAYER.md#start-at-the-decks).

**Keep your variations together.** The deck menu shows the first local filename. Choose **Keep … in working tape** from that menu or make a local encode. Pick an earlier version on either deck to encode again. Open **TapeDeck → My tapes** to review the list and save it before closing the page. [How to reopen a tape](PLAYER.md#keep-and-compare-your-work).

Check [Streams](ANALYZERS.md#compare-bitrates) to see when bitrate spikes, which track changed and what happened to the audio at that point. With a supported MP4 or MOV you can do this before running a comparison.

Local files are processed on your device. [External review and URL inputs are optional](SECURITY.md). [Read the privacy policy](https://ensomnia.net/lab/privacy/).

**Working with a broadcast recording?** Choose a local MPEG-TS program. Use **Listen A** to hear a compatible AAC track, then **ENC → Audio to keep** to choose which track goes into the copy. Check the PID and the list of omissions before encoding. See the [audio and delivery guide](ENCODER-PLAN.md#delivery-editor) and [receiver timing guide](tools/transport-iat/README.md#follow-one-pid).

**Standalone Mac 10-bit delivery.** In the standalone app, choose a local progressive source and open the delivery settings. Select MP4, 10-bit 4:2:2, H.264 High 4:2:2 or HEVC Main 4:2:2 10, and AAC or no audio. The file-backed path checks space for the original and playback copy. File-backed selection can handle originals above 256 MiB when storage and playback permit; the scoring limit remains 256 MiB per file. High-precision TS and HLS are folder outputs only. B plays a checked 8-bit H.264 review copy. Choose the B format card and **Download** to keep the original. Install Homebrew FFmpeg, FFprobe and Python 3. The FFmpeg build must support the chosen encoder. See the [Mac guide](desktop/macos/README.md) for requirements and limits.

**Make a broadcast file.** For a supported H.264 MP4 with AAC, choose **ENC** on either deck, then [Custom fps · 720p or 1080p](PLAYER.md#full-file) and **Full file** where available. Compare the requested bitrate, actual H.264 average and complete TS average. Keep a verified TS on B up to 256 MiB on the custom route or 96 MiB at **Original fps**. Save the TS or a local HLS ZIP before leaving a download-only job. For the Mac source build, see [partial recording](desktop/macos/README.md#keep-part-of-a-recording).

**Check a new recording.** Try [Test Tapes → Scenes](DEMO.md) and look for cuts at 1 and 3 seconds in **Graphs → Range & limits → Analysis range**. If a local inspection stops after switching tabs, come back to the same selection. With **Analyze on load** enabled, press **Play** to retry. [Check AV1 support for VMAF](NATIVE-VMAF.md) before measuring a copy.

**Save a take after closing ENC.** On either deck, choose the take, then select the picture size and frame rate. Choose [Download beside Done](PLAYER.md#download-the-clip-on-a-or-b) to keep the full file and all its tracks.

**Check an AV1 MP4 on A or B.** The web player can analyze eligible AV1 recordings that store pictures ahead of display. Open [VMAF](NATIVE-VMAF.md) to check the original pictures. Playback, encoding and analysis each require separate capabilities on your device.

**Check a converted take.** [Play and step through a rate change](PLAYER.md#re-encode-h264-at-a-different-frame-rate). For eligible A → B H.264 MP4 or MPEG-TS conversions, the player verifies which pictures were used and shows repeated or skipped pictures separately. Use full clips with both starts at zero and a supported browser decoder. The encoder order is available only on the current working tape.

**Review AV1 Main on B.** [Make an AV1 MP4 from A](PLAYER.md#browser-av1) on a supported browser. Look for **Encoder order** and step through the retained pictures. Repeats and skips are listed separately. Keep both takes loaded for comparison.

**Review HEVC Main on B.** On a compatible browser, encode a complete clip from A to B as HEVC Main MP4. Check **Encoder order** in the report before comparing retained pictures. The browser must confirm limited-range BT.709. [See the input requirements](PLAYER.md#browser-hevc).

**Change the frame rate.** [See the H.264 controls](docs/encode-options.png). In the web player, choose **ENC** on either deck. Check **From** and **To**, select H.264 or a compatible [HEVC](PLAYER.md#browser-hevc) or [AV1](PLAYER.md#browser-av1) MP4 preset, then change **Output fps**. For example, to make a 25 fps copy of B, leave B selected in both fields. Choose **Replace B** and confirm. [Check the output and timing limits](PLAYER.md#re-encode-h264-at-a-different-frame-rate).

**Make a transport stream or HLS download.** For an eligible 720p or 1080p H.264 MP4 with AAC, open **ENC** on A or B. Choose **Custom fps → [Full file](PLAYER.md#full-file) → Video target → Custom · kb/s** to enter 3000–12000 kb/s. Check the actual H.264 and TS rates when the job finishes. The custom route can keep a verified take up to 256 MiB on B when storage and playback allow. Above 96 MiB it needs a recovery copy. The original-rate and [short TS](PLAYER.md#transport-delivery) routes still load up to 96 MiB on B. Check [device support](https://ensomnia.net/lab/formats/). Local servers and containers need the [optional writer](tools/transport-remux/README.md).

**Encode AV1 to B.** In the web player, load a short SDR H.264 MP4 on A. Choose **ENC → Advanced settings → Delivery preset → MP4 · AV1 · 8-bit · Source**. Check the audio choice before replacing B. Use **Save AV1 MP4** to keep the file. [Check browser requirements and limits](PLAYER.md#browser-av1).

**Try HEVC in a compatible browser.** Load a progressive H.264 MP4 on A. Open **ENC → Advanced settings → Delivery preset** and choose **MP4 · HEVC · 8-bit · Source**. The [HEVC check](PLAYER.md#browser-hevc) explains whether this browser can make the copy.

Open **Advanced settings · Broadcast & streaming** under **Encode** for [more presets and delivery formats](ENCODER-PLAN.md#delivery-editor). If B already holds a clip, save any work you want to keep before choosing **Replace B**. Check measurements in **Report** and open **Ratings** to score a copy or compare two encodes blind.

## Explore the results

- **Look at a short interval.** On the web, enter `1.5` seconds or `00:00:01:12` at 24 fps in [Analysis length](PLAYER.md#choose-a-start-for-each-deck). Both select a second and a half from each deck’s start. Choose **Full clip** to analyze the rest of each clip.
- **Report → Results at a glance** links to [the readings behind the summary](PLAYER.md#read-the-report-and-ask-a-question). You can follow these links with **Auto-summary** off.
- **Reuse a delivery preset.** Save your web settings in **Encode → Advanced settings → My presets**. For several renditions, see [how to run and resume a local queue](tools/VARIANT-QUEUE.md).
- **Inspect an event.** Switch between expanded audio charts without losing the selected time. Compare [stream rates](ANALYZERS.md#compare-bitrates) across decks. The [Mac source build](desktop/macos/README.md#monitor-a-live-transport-stream) can log late arrivals, quiet periods and recovery on each tuner.
- **Check a finding.** In [Report → What changed?](ANALYZERS.md#ask-about-a-measurement), select a reading to inspect its source. In your iPhone browser, open [LLM AI → Measurements](SUPPORT.md#where-is-the-question-box-on-iphone) to ask about the results without a writer. Under **Inspect picture difference**, try two video rates and review the predicted tradeoff before encoding.
- **Auto-summary** runs on eligible file reports in TestFlight when Apple Intelligence is ready and selected. Turn it off in **Report** for the session. In the web player, select a supported local writer and choose **Report → Enable auto-summary**. On iPhone you can also use **Writing Tools** manually on selected report text. Live inputs require a manual request. [Read about local writing](ANALYZERS.md#automatic-explanations-by-topic).
- **Plots only** enlarges the traces. [Find the longest excursion and export the range](ANALYZERS.md#inspect-a-limit-crossing).
- **Report → What changed?** separates whole-file savings, unmatched preview pictures and scores from the matched frames. [Ask about a reading](ANALYZERS.md#ask-about-a-measurement) to keep a question focused on one measurement or program.
- **Graphs → Range & limits** lets you inspect the two pictures at a spike, check a scene against a threshold or compare two encodes. [Choose the readings to export](PLAYER.md#export-graph-readings) and check the row count before saving. [See the measurement checks](MEASUREMENT-CHECKS.md) for units, test inputs and limits.
- **Report → Check export** compares two copies against a [delivery goal](EXPERIMENTS.md). Review the evidence before choosing a file. On a [batch worker](tools/VARIANT-QUEUE.md), check encoder availability on the machine that will do the work.

**[Find a scene on the graph](PLAYER.md#see-scenes-on-a-graph).** The highlighted section follows the cursor. Here the two peaks coincide with cuts at one and two seconds in a generated 24 fps recording.

![Deck B picture activity with scene 2 highlighted between two cuts](docs/scene-sections.png)

For a real-world test, record a slow pan across a bookcase on your phone. [Open the recording on A](PLAYER.md#compare-a-camera-recording), make a lower-bitrate copy on B and pause at the same moving titles. Check the wipe alongside the quality graph to see which letters lost detail.

Web updates can arrive between suite releases. Include the version beside VideoBench and your platform when [reporting a problem](SUPPORT.md#report-a-problem).

<details>
<summary>Run the latest source locally</summary>

On macOS or Linux, use Git and Python 3.11 or newer to try the latest changes on `main`. No Python packages required.

```sh
git clone --depth 1 https://github.com/groovybits/videobench.git && ./videobench/start
```

The [launcher](start) opens [the local bench](http://127.0.0.1:8080/videobench/). If the browser stays closed, open the address printed in the terminal. Keep that terminal open while using VideoBench. Press Ctrl+C to stop. Run `./videobench/start` again to return. On Windows, download and extract the [main branch ZIP](https://github.com/groovybits/videobench/archive/refs/heads/main.zip) and run `py -3 tools/serve.py --open` inside the folder.

</details>

<details>
<summary>Optional development in GitHub Codespaces · charges may apply</summary>

Check [GitHub usage limits and costs](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces) before starting. You can run the player and share results locally for free.

[Open in GitHub Codespaces](https://codespaces.new/groovybits/videobench?quickstart=1) to edit the source and preview the browser player. Create or rebuild the codespace, then use **Ports → VideoBench (8080) → Open in Browser** if needed. Keep the port private.

</details>

## What do you want to check?

| Question | Start here |
| --- | --- |
| Where did the pictures diverge? | [Find the same scene](PLAYER.md#find-the-same-scene-in-two-recordings) after a break. Move the wipe and step through a gap. |
| Did compression cost detail? | Run offline **VMAF** on compatible files. Open [Graphs](PLAYER.md#follow-a-picture-across-graphs) and compare the score with picture activity. |
| Did the sound shift? | Try **Test Tapes → Audio 200 ms late**. Inspect the waveforms and [A/V sync](SIGNALS.md). |
| What is in a broadcast feed? | [Choose a program and inspect PIDs](PLAYER.md#try-a-broadcast-recording). To measure packet arrivals, use a [Mac tuner](desktop/macos/README.md#compare-two-captures) or [local container](HOME.md#capture-a-feed). |
| Which version should I keep? | [Compare two saved reviews](tools/QUEUE-TAPE.md#compare-two-saved-reviews) or [rate two encodes blind](EXPERIMENTS.md#compare-blind), inspect the report and save the experiment in [TapeDeck](https://github.com/groovybits/tapedeck). |
| How can I share a comparison? | [Create a post](https://ensomnia.net/lab/share/) or [send a report and collect ratings](SHARING.md) using local files or a link from your own storage. |
| How do I read the results? | Open **Report** for measurements. In **LLM AI**, leave the question blank for **Summarize** or ask about a reading. [Choose a writer](PLAYER.md#read-the-report-and-ask-a-question) for prose. TinyBERT searches notes. |
| Can I automate this? | Use [FrameAlign](https://github.com/groovybits/framealign) for a frame map or [FFmpeg PHAlign](https://github.com/groovybits/ffmpeg-phalign) to feed a metric. [Install both with Homebrew](https://github.com/groovybits/homebrew-ensomnia). |

## Work with us

[Ask a question](https://github.com/groovybits/videobench/discussions/categories/q-a) · [Report a bug](https://github.com/groovybits/videobench/issues/new/choose) · [Project wiki](https://github.com/groovybits/videobench/wiki) · [Help develop the player](CONTRIBUTING.md)

We welcome test cases built from the included signals, clearer first-run instructions and fixes for playback or analysis. Tell us what you tried and what you expected. Please keep private recordings out of public reports.

[Release checklist](RELEASE-CHECKLIST.md) · [Manuals and source](docs/studio/) · [Player changes](CHANGELOG.md) · [Suite release notes](RELEASE-NOTES.md) · [Roadmap](ROADMAP.md) · [Credits & contributions](https://ensomnia.net/lab/credits/)

<details>
<summary>Player guide and technical references</summary>

## Choose a start for each deck

[Set independent start times and analysis length](PLAYER.md#choose-a-start-for-each-deck) or [inspect two unrelated sources](PLAYER.md#get-started).

## Rehearse a handoff

[Check timing between the primary and spare](PLAYER.md#rehearse-a-handoff) on local recordings.

## Verify the release

[Build and test the player](CONTRIBUTING.md#verify-the-release) · [Check release evidence](RELEASE.md#verification-scope) · [Read the source map](CONTRIBUTING.md#source-map)

</details>

## Notices

Copyright © 2026 Christi Kennedy. The Rust matcher and its WebAssembly adapter are LGPL-2.1-or-later. See the [license and notices](lab/videobench/engine/NOTICE.txt) and [Rust third-party notices](matcher/rust-notices/). This release preserves the existing terms. No additional license is granted here for the separate site interface, branding or artwork.

[Community forum](https://ensomnia.net/bbs/) · [Lab News](https://ensomnia.net/bbs/lab-news/) · [Development history](https://ensomnia.net/bbs/lab-news/history/)
