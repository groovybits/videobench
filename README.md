# VideoBench · Perception Studio by Ensomnia Labs

**Light, sound, context.** By [Ensomnia Labs](https://ensomnia.net/lab/) · The lab that never sleeps.

**[VideoBench 0.6.12](CHANGELOG.md#videobench-0612--perception-studio-060)** · [Suite 0.6.0](https://github.com/groovybits/videobench/releases/tag/suite-v0.6.0) · [Native TapeDeck](https://github.com/groovybits/tapedeck) · [Network timing](transport/README.md#network-timing) · [Trace a finding](ANALYZERS.md#follow-a-finding) · [Pair a private model](tools/PAIRED-NOTES.md) · [Run two encoders](tools/VARIANT-QUEUE.md) · [Reopen their results](tools/QUEUE-TAPE.md)

Perception Studio is a free toolkit for checking video and audio quality. Use a master and a copy to find where an encode lost detail. Check a broadcast or streaming recording for packet errors near the same moment. Keep the clips and cues in TapeDeck so you can return to the test.

[Open the bench](https://ensomnia.net/lab/videobench/) · [Next in 0.7.0](ROADMAP.md#now-to-070) · [Roadmap to 1.0.0](ROADMAP.md#road-to-100) · [Tools & setup](https://ensomnia.net/lab/videobench/tools.html) · [Try a recipe](EXPERIMENTS.md#try-one-change-at-a-time) · [Open TapeDeck](https://ensomnia.net/lab/videobench/#shelf)

**[Try a complete experiment](INSTALL.md#test-a-recorded-program-on-two-workers)** · [Install or upgrade the suite](INSTALL.md) · [Read the native frame matching results](RELEASE.md#verification-scope) and check the limits of the browser preview. Check both encodes and their measurements with the [recovery guide](INSTALL.md#upgrade-the-player-and-reopen-an-experiment).

**[What changed in 0.4](CHANGELOG.md#perception-studio-040)** · On [210 evaluation cases](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md), the Rust CLI and the FFmpeg `framealign` filter found 1,029 more correct picture pairs. Coverage rose from 58.16% to 63.77%. Browser previews use thumbnails and can give different counts. [Check the 0.6.0 field workflows](ROADMAP.md#06--field-testing-and-everyday-reliability).

**Inspect a quality drop.** After comparing two clips, open **Graphs**. Choose a measurement, add another with **Compare with** and zoom in. Use the arrows to step between readings. **Fit** shows the whole range again. New VMAF reports link to the preview by both picture timestamps. Older reports and packet arrival charts have separate clocks.

## Find the same scene in two recordings

Two stations air the same show. One takes a longer commercial break. Where does the program pick up again in each recording?

The AWS Media Blog shows one way to answer that question in [Automatically compare two videos to find common content](https://aws.amazon.com/blogs/media/automatically-compare-two-videos-to-find-common-content/). Its example uses MediaLive, S3 and Lambda to compare sequences of sampled pictures. **For a quick check on your own computer**, [open VideoBench](https://ensomnia.net/lab/videobench/) and drop one recording on each deck. The comparison runs locally without an AWS account or a media upload. Use **Next gap** and the A/B wipe to see where the pictures line up again.

[Try a two-second break with generated footage](EXPERIMENTS.md#find-a-break-in-a-program) or [run the whole player locally](INSTALL.md#run-the-player-in-a-container).

## Start at the decks

* Load a master in A, then choose **Encode → Balanced → Encode to B** for an H.264 MP4. **Broadcast & streaming** holds the delivery presets. Open **Advanced settings** to change the quick copy.
* In the Mac app choose **Tuner** beside A or B to watch two network feeds. The live meters keep running when you return to the decks. Stop and keep a sample to compare pictures. Timed captures also support datagram timing export.
* In a browser choose a reference program on A from a local multiplex, then **Compare another program on B**. For supported public HLS masters, use **Load a URL** and pick the two renditions. The highest advertised bitrate is a suggestion. VideoBench checks for overlapping fragments before replacing the decks.
* **Report → Your ratings** saves scores on this device for matching local clips and settings. [Share and collect scores with a tape](EXPERIMENTS.md#share-and-collect-ratings).

## Make a broadcast or streaming copy

Open **Encode → Broadcast & streaming** above the quick presets. Choose MP4, a single HLS rendition, MPEG-TS, MOV, MXF or WebM. Set the video and audio tracks, codec, frame size, cadence, field order, bitrate, prediction and transport parameters. For a production master, try **MOV · ProRes 422 HQ · PCM**.

On Mac, select a local MP4 or MOV and choose **Encode to folder**. The web player builds the corresponding FFmpeg command for your computer. **Quick copy** makes H.264 locally in a supported browser. [Delivery controls and limits](ENCODER-PLAN.md#delivery-editor).

## [Explore features by topic](https://ensomnia.net/lab/features/)

* **Compare an original and a copy.** [Check detail and color](https://ensomnia.net/lab/features/#picture), [find gaps](https://ensomnia.net/lab/features/#timing), [measure quality](https://ensomnia.net/lab/features/#quality) and [check audio drift](https://ensomnia.net/lab/features/#audio).
* **Investigate a feed.** [Trace packet errors](https://ensomnia.net/lab/features/#transport), [record a live sample](https://ensomnia.net/lab/features/#live) or [rehearse a switch](https://ensomnia.net/lab/features/#handoff).
* **Run an experiment.** [Encode two copies and rate them blind](https://ensomnia.net/lab/features/#encode), [review an export](https://ensomnia.net/lab/features/#export) and [save the test](https://ensomnia.net/lab/features/#tapedeck).
* **Dig into a result.** [Review the evidence with LLM AI 🧠](https://ensomnia.net/lab/features/#gsi) or [work from the command line](https://ensomnia.net/lab/features/#cli).

## Get started

**Check a gap.** After comparing two recordings, turn on **Show gaps** and use **Next gap**. Step through the pictures on both sides. The report distinguishes samples outside the matching windows from pictures the matcher checked but could not pair. Neither count alone proves a drop.

**Step through a comparison.** Pause on a pair and use **−1 pair** or **+1 pair**, or press ← or → with the monitor focused. Turn on **Show gaps** to include unpaired preview frames. The previews can be sampled. Before analysis, **Play** moves by seconds.

**Full screen.** Select the four corners beside the transport to go directly to full screen. The rectangular **Expand** control opens theater view first. Select **Hide** for an unobstructed paused picture and tap to restore controls. The player fills the available window when a browser denies system full screen.

| With the monitor focused | Action |
| --- | --- |
| F / Escape | Toggle full screen / return to bench |
| H | Hide or show the overlay in an enlarged view |
| K | Play or pause |
| ← / → or comma / period | Step back or forward by the unit printed on the keys |
| 1 / 2 / W / D | Reference A, encode B, wipe or amplified difference |
| [ / ] | Previous or next gap with **Show gaps** on in an enlarged view |

Select audio A or B separately. Sliders keep their usual keys. A gap stays unscored even when both pictures are visible.

**Live inputs** · Use the [player container](HOME.md#capture-a-feed) or [Mac app](desktop/macos/README.md#monitor-a-live-transport-stream) to sample UDP, RTP, SRT, RTSP or HLS. Check datagram timing for UDP and RTP, then [locate the arrival window](transport/README.md#network-timing) for a packet in the saved recording.

### Read the report and ask a question

[Choose your checks](https://ensomnia.net/lab/videobench/#analyzers), compare two clips and open **Report**. **Results at a glance** shows how much of each preview matched and, when available, how many pairs contributed to VMAF. The measured results stay visible even without a model.

Open **LLM AI 🧠**, the second tab, to ask about this comparison. Native Mac and development iOS builds select Apple Intelligence when ready. The web player selects a ready built-in browser model. Use the **Model** menu to switch writers without losing your draft or previous replies. **Models** opens setup. Open **Sources** under an answer to check the readings. Try “How much bitrate did I save and where should I check for lost detail?” Choose **Send**, or leave the question blank and choose **Summarize**. For a written summary in **Report** after each comparison, turn on **Advanced settings → Auto-summary** with a local writer.

* **Write an answer.** Choose an [installed browser model](ANALYZERS.md#other-model-options), Apple Intelligence in an eligible native app or [local Ollama](ANALYZERS.md#use-ollama). The writing styles are Plain English, Scientific, Literary, Playful and Broadcast briefing. To install Ollama weights on the Mac or localhost, start the service with `./tools/start-local-model.sh --serve`, then open **Models** and choose a preset or custom tag → **Download and use**.
* **Find a note.** [TinyBERT](ANALYZERS.md#search-a-report-on-your-phone) searches existing findings. [Private HTTPS pairing](tools/PAIRED-NOTES.md) shares only finding categories by default. The computer owner can enable written answers with `--allow-answers`. Choose **Write with** to send a question and measured evidence to that computer.
* **Work without a model.** Select **Measurements** to review the evidence, [test two bitrates](EXPERIMENTS.md#test-two-bitrates) and save a recipe in TapeDeck.
* **Get a second opinion.** [Download the report or request an OpenAI review](ANALYZERS.md#optional-openai-review). A download stays local. The standalone Python server and Mac app can send one confirmed question, report evidence and optional preview stills. API charges may apply.

**Plan an experiment** appears when LLM AI 🧠 has a finding to investigate. Choose a finding, read the suggested test and review the settings in **Edit in Analyzers** or **Edit two bitrates** when available. Opening the draft starts no jobs.

With a [local encoder queue](tools/VARIANT-QUEUE.md), choose **Workers** or **Analyzers → Open encoder workers** to track each variant, cancel a job or retry a failure. [Reopen the finished test](tools/QUEUE-TAPE.md#reopen-a-verified-comparison) in TapeDeck with its recipe and recorded evidence. The hosted player has no access to your workers.

**Show gaps** keeps unpaired previews on screen. Select **Next gap → Report → Inspect gap pictures** to [see the pictures and clocks around a gap](ANALYZERS.md#inspect-gap-pictures). Use the optional local image model for one extra suggestion if available.

Try [handoff rehearsal](#rehearse-a-handoff) and [verified TapeDeck storage](https://github.com/groovybits/tapedeck/blob/suite-v0.6.0/docs/native-storage.md). VMAF runs on completed recordings.

## Try your first comparison

Open **TapeDeck** above the tapes. Use **Encode**, **VMAF** and the **Analyzers** gear below them.

Load a local recording in A. VideoBench starts inspecting it. Add an encode in B to compare them. Choose **Play both** at any time. Replacing either recording clears the old report. Use **Analyze** after changing settings. To work manually, turn off **Analyzers → Analyze on load**.

To make a copy, choose **Encode → Balanced → Encode to B**. Close the encoder to start the comparison. **Save MP4** keeps the copy. **VMAF** scores supported full files separately. Save the pair in TapeDeck after scoring to reopen the graphs later.

**Recording on a phone?** The web preview [makes upright copies from supported MOV files](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser), including rotated H.264, HEVC and ProRes 422. If B already holds a clip, choose **Replace B**. The result tells you whether compatible AAC audio was copied. **Analyze** reads supported local MOV and browser-encoded pairs directly from the files. If either side cannot use the decoder, both switch to playback. Check the capture note before drawing conclusions about missing pictures.

Already have both files? Open **VMAF**, choose A and B, then select **Run VMAF**. [Check the scoring profile](NATIVE-VMAF.md) first. The web and Mac players can open supported MOV, MP4, WebM, Matroska and MXF recordings for scoring. Compare two BT.709 SDR clips or use the separate HLG signal diagnostic. Check which pairs were scored and the working size. Supported browsers and the Mac app process local files on your device.

**MPEG-TS** graphs a local recording directly. Choose **Scan A** or **Scan B**, then select a program and a stream. The web bench and Mac graph PID traffic and clock spacing with packet error markers. The Mac source decks also support playback for compatible H.264 and HEVC services. Local recordings stay on your device.

**Mac** · Compare compatible TS recordings with **Choose file**. In **MPEG-TS**, look for **Selected TS pictures**. Step through the pairs and compare the original video PID, packet position and presentation timestamp. The link needs unique timestamps and at most 4,096 video packets per service. A scan without a verified clock map still shows transport measurements.

[Compare recorded MPEG-TS files](transport/COMPARE.md) with the optional local tools. Open the report in **Streams** to trace a picture to its packet, inspect clocks and splices, or compare supported captions.

**Where did the picture change?** Open **Picture → Preview signals → Intervals** for near-black and still runs. Check both decks and unpaired sections. [Inspect levels, precision, blockiness and motion in the CLI report](PICTURE-QUALITY.md#locate-picture-defects).

**Automatic VMAF.** In the analyzer settings below the decks, turn on **VMAF after analysis** before comparing two completed local recordings. Picture matching runs first. VMAF can then score the full recordings while the audio meters scan them. Stopping one pass leaves the other running. Live inputs skip these offline passes.

**Different frame sizes?** Put **Alpine light 360p** in A and **Alpine light 180p** in B. Choose **VMAF → Run VMAF** in the browser or Mac app. B fits A’s 640 × 360 picture automatically. Only matched pairs count. [See scoring limits and compare the two runs](NATIVE-VMAF.md#which-clips-work). For custom sizing on Mac and the CLI, [choose a target and check luma range](PICTURE-QUALITY.md#compare-different-picture-sizes).

**Different frame rates?** [Review clock gaps and rate changes](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) with `tools/framealign-lab --compare --timing exact` or select nearby times with `--timing nearest --tolerance 1/60`. Both preserve the original scored pairs.

**Interlaced broadcast and progressive stream?** In the Mac app, open **Cadence → Deinterlace**, choose the first field on the interlaced deck and leave the progressive deck on **Off**. The [field timing guide](PICTURE-QUALITY.md#compare-interlaced-and-progressive-video) covers the controls, exact source timestamps and a two-file command. The hosted player uses the browser decoder.

[Run an encoding experiment](EXPERIMENTS.md) on Mac or from the command line to compare up to six encodes, change frame rate, add audio and repeat a saved run.

[Open the tape shelf](https://ensomnia.net/lab/videobench/#shelf) · [Stream public HLS samples](https://ensomnia.net/hls-video-gallery/) · [Build the browser preview](tools/tape-window/)

Choose **TapeDeck** to open the VideoBench archive. The web player can save and reopen decks in the same browser profile. Mac uses folders you choose. On Mac, **MPEG-TS** can open a local recording and select one program from a multiplex for playback. For aligned packet and caption evidence, open an optional [paired report](transport/README.md) under **Streams**.

Load a master in A and compare up to six encodes in B. Follow the picture and audio traces to a moment worth inspecting, then rate the result and export your observations.

**Comparing two transport streams?** Choose a local .ts on each deck. The browser selects a single video automatically or asks for the program and video PID. Use **Analyze** for pictures, **MPEG-TS** for the full packet map and **VMAF** for a separate quality pass. The browser preview is silent. To save a copy of A with sound, choose **Encode**. The browser copies compatible AAC from the selected program and reports its PID or explains why the copy is silent. See [recording limits](ANALYZERS.md#choose-a-transport-program). Use **LLM AI 🧠 → Models** for optional help with [report notes](ANALYZERS.md#local-model-setup).

**Compare several encodes.** Select the local variants together in B. Compare each in turn. A check mark identifies a completed result. Switch back to restore the pictures, measurements and cursor. A new reference or different timing settings can invalidate earlier comparisons. Use Clear to release the current set.

[Check an export](EXPERIMENTS.md#check-an-export) against your destination shape, file size and track requirements. Review a draft and save the chosen file locally.

[Review an edit](EXPERIMENTS.md#review-a-cut-without-changing-the-master) from Picture. Approve and undo cuts, reorder clips, export a decision list and render supported originals with sound from the command line.

[Compare blind](EXPERIMENTS.md#compare-blind). Rate two copies of the same picture without seeing their settings, repeat a round and reveal the file choices. Review scene coverage and measured quality alongside your notes.

[Save two encodes in one tape](EXPERIMENTS.md#keep-both-encodes-in-tapedeck). Reopen the reference, both outputs and their measured previews together. Switch between B1 and B2 at their saved starts, then save a new experiment without overwriting the first.

**Keep a result.** On a trusted browser, open **Saved results → Save current result** for each comparison you want to keep. Later, load the same videos in the same order, set the original starts and analysis length and choose **Reopen result**. The player checks the full contents of each file. See [storage limits and removal](SECURITY.md#saved-results). On Mac, export a CSV before closing the window to keep the measurements. In the [Mac app](desktop/macos/README.md#local-tapes-on-the-mac), **File → Save Local Tape…** copies the active media and cues to a folder you can reopen after quitting.

[Run an encoding experiment](EXPERIMENTS.md) · [Try generated clips](tests/ui/PLAYBACK-LAB.md) · [Mac app](desktop/macos/README.md) · [Release checks](RELEASE.md#repeat-the-tests)

Perception Studio brings together VideoBench, TapeDeck, FrameAlign and the FFmpeg filters. [Native TapeDeck](INSTALL.md#optional-offline-tapedeck-storage) stores a separate library from the browser shelf.

[Browser preview and limits](tests/ui/PREVIEW.md) · [0.4 native comparison results](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md)

**Suite 0.6.0.** The [manifest](suite.json) pins FrameAlign 0.6.0, FFmpeg PHAlign 0.6.0 and [native TapeDeck 0.6.0](https://github.com/groovybits/tapedeck/tree/e95665bc4b04d2713380335153d8f9d552b4b145). Check the [coordinated release](https://github.com/groovybits/videobench/releases/tag/suite-v0.6.0) for available builds. For rollback use the [0.5.0 suite](https://github.com/groovybits/videobench/releases/tag/suite-v0.5.0).

**Perception Studio · 0.6.0** · [Roadmap](ROADMAP.md) · [Public roadmap](https://ensomnia.net/lab/roadmap/#road-to-1-0) · [Coordinated release](RELEASE.md) · [Versions](suite.json) · [Privacy and security](SECURITY.md) · [Engineering notes](https://ensomnia.net/lab/news/videobench/)

[Open the workbench](https://ensomnia.net/lab/videobench/) · [Changelog](CHANGELOG.md) · [FrameAlign](https://github.com/groovybits/framealign) · [FFmpeg integration](https://github.com/groovybits/ffmpeg-phalign)

Inspect one video, play two unrelated clips independently, or compare matching footage on a common timeline. The browser runs the Rust FrameAlign matcher in WebAssembly. VideoBench is the video comparison tool in Perception Studio from [Christi Kennedy at Ensomnia Labs](https://ensomnia.net/lab/about/).

[![VideoBench with the timed broadcast test card, dual tape decks and video scopes](lab/videobench-preview-v4.jpg)](https://ensomnia.net/lab/videobench/)

[Tools & setup](https://ensomnia.net/lab/videobench/tools.html) · [Run at home](HOME.md) · [Build the Mac app](desktop/macos/README.md) · [Explore the graphs and CAMBI](SIGNALS.md)

[Compare the same pictures with and without audio guidance](RELEASE.md#optional-audio) · [Reproduce the comparisons](RELEASE.md#repeat-the-tests)

When playback misses pictures, the browser can recheck both compatible local MP4s. It withholds disputed pairs. On compatible HLG files it can compare decoded picture values before display conversion. Check the [capture notes](tests/ui/PREVIEW.md) and verify a suspected omission against the original recording.

[File recovery](RELEASE.md#recover-pairs-in-completed-files) can retry a gap in a completed sample. The browser and the native tools share the 0.6.0 Rust source. VideoBench works on captured thumbnails. On the tools page, the FFmpeg commands in **Filters** and **Quality** use full-resolution regional checks. These checks can establish a first match from motion before and after a picture. The native tools can also [verify timing gaps between three accepted pairs](RELEASE.md#half-and-double-rate-video) in half- or double-rate video. For clips with shared audio, **Filters → A/V offset change** also uses sound to check timing. The [manifest](suite.json) identifies each build. [Compare the same 386 native cases](RELEASE.md#verification-scope).

[Broadcast format tests](tests/broadcast/BROADCAST.md) · [Native fidelity, MXF, live inputs and hosting roadmap](RELEASE.md#broadcast-input-and-production-roadmap)

[Install the command-line pair with Homebrew](https://github.com/groovybits/homebrew-ensomnia) · [Build a quality pipeline and try a recorded feed handoff](examples/README.md)

## Try a broadcast recording

Choose **TapeDeck** to browse recordings with local thumbnails. For an example, open **Test Signals** above the tapes, select SPTS or MPTS and load it into deck A. Each recording is five seconds of H.264 picture and AAC audio. Use **MPEG-TS** to explore the original multiplex, or inspect the selected video on the monitor.

| Tape | Programs | Video and audio PIDs |
| --- | --- | --- |
| SPTS | One service, 101 | 256 and 257 |
| MPTS | Choose 101 or 202 | 256 and 257 for 101, 512 and 513 for 202 |

These are local recordings. A transport clock can show PCR spacing. Measuring packet arrival intervals requires a capture with arrival timestamps.

## Run a demo without bringing a clip

Open **Test Signals → Heavy compression → Run reel**. Deck A loads a 720p MP4 master with sound. B uses heavy compression. Drag the wipe to compare detail, then open **Audio** and **VMAF**. Both checks run on the actual files after picture matching. Turn either off in **Analyzers** to skip it. The demo files load on demand.

In **Test Signals**, choose **6 missing frames** to see an edit at four seconds, **Audio 200 ms late** to investigate a soundtrack delay or **720p to 360p** to check scaling. Press **Run reel**. The menu describes the edits we made. The graphs show what the analyzers measured.

Use **Encode master** or **Encode copy** in TapeDeck to load either source into A without first comparing. You can also start on an empty bench with **Encode → Load demo master**. Set a bitrate, create a new B and compare it. For a reusable FFmpeg plan, open the recipe settings and export the configuration.

## Try a missing frame

Choose **Quick test card** in **TapeDeck**, then **Run reel**. This short preview uses generated samples and does not run full-file VMAF. The test card includes moving targets. A has 24 samples from a three-second, 24 fps clock. The burned-in timecode advances three frames per sample. B skips sample 10 at `00:00:01:03`. Choose **Loop** and **Play** to repeat the 23 matched pairs. The graphs and report count each pair once.

In **Cadence**, select **Gap ›** to inspect the missing picture with its neighbors. Use **Before** and **After** to switch between the surrounding pairs. Or step back one pair, then forward again. The reference advances from sample 9 to 11 while the encode advances from 9 to 10. Drag the wipe, switch to the amplified difference view or compare the waveform and vectorscope. Switch the speaker between A and B to hear two test tones. **Audio** graphs both tones immediately. **A/V sync** measures a 125 ms change after B skips a picture. For your own videos choose **Measure A** and **Measure B** in **Audio** after comparing clips.

## Choose a start for each deck

Load a local MP4, MOV or WebM on A, B or both. The browser must support the codecs. Local files can be up to 4K UHD, with no fixed file size or duration limit. Enter **Start A** and **Start B** in seconds, with up to three decimal places. The buttons move one second at a time or reset to zero. Keep the tab visible. Changing a start clears the previous result. Your files stay intact.

**Play** opens one or two local files in the monitor, muted. Playback continues to the end by default. [Self-hosted playback limit](RELEASE.md#what-to-try-in-the-player). Scrub, loop, adjust speed, switch the A/B speakers or drag the wipe. Both decks follow elapsed time from their chosen starts. A shorter deck holds its last picture and goes silent while the other continues. This view uses native playback and can show unrelated footage. It does not establish correspondence or compute a score. **Set starts here** copies the monitor clocks into the start fields while both loaded decks still have footage.

**Inspect** and **Analyze** run from each local start to the end by default. Enter seconds in **Analysis length** for a shorter interval. Allow at least three pictures per loaded deck. Start with a short selection on a phone.

The browser captures presented pictures and adjusts preview resolution to fit memory. For long selections, **Overview** samples across the interval, up to 16,000 pictures per deck. Match and timing reports describe the captured samples. Use native decode to check exact frame numbers.

* **Inspect deck A** or **Inspect deck B** opens a single source. With two loaded, **Inspect separately** skips matching. Select A or B to play, step, scrub or loop that deck. Each keeps its own position. Sound starts muted. Choosing a speaker also selects that deck in independent mode. **Save signals** exports each loaded timeline to `videobench-signals.csv`.
* **Analyze** looks for the same pictures in both excerpts. For example, if B has a five-second introduction, try A at `0` and B at `5`. The paired CSV retains each source clock in `a_time_us` and `b_time_us`. The difference `b_minus_a_us` includes the chosen offset. The page, printout and CSV (`a_truncated`, `b_truncated`) flag excerpts separately from capture problems.
* **Zero pairs** means the matcher found no reliable correspondence in these excerpts. Both decks remain playable independently. A dash means matching was skipped, including for incompatible display aspect ratios or too few samples. In analysis mode, wipe, difference, pair scores and pair CSV require accepted pairs.

**Identical local files with the same start** can share one decode. VideoBench checks equal-sized files up to 256 MiB byte for byte. Larger files and inconclusive checks use independent decodes. In comparison mode the matcher still runs. In a paired CSV, `identical_files=1` records that both decks share one decode. This is a self-comparison and cannot test whether independent decodes dropped different pictures.

If playback stalls, VideoBench keeps the completed deck. It can keep a usable partial excerpt or retry only the affected deck by seeking. If the browser also blocks paused seeks, tap **Tap to play A** or **Tap to play B** on the monitor to continue. Cancel works while waiting.

**Seek preview** uses at most ten samples per second on each side. The completed side keeps the nearest captured picture per time slot and its original timestamp. The recovered side uses seek targets or the playback clock. The CSV sets `seek_preview` to 1. Treat timing as approximate. **Partial preview** marks early stops on screen, in print and in CSV (`a_partial`, `b_partial` for pairs, `partial` per deck for signals). Inspect these results visually and use native FrameAlign or FFmpeg for frame counts, edits and precise timing.

* Local files stay in the tab. No video goes to an analysis server. **Clear** releases both sources.
* The optional URL loader contacts the selected host from your browser. Use trusted public HTTPS links with CORS access. The URL limit is four seconds, 20 MiB, 1080p and 240 samples. It accepts MP4, WebM or one 1–4 second fragmented MP4 segment from an unencrypted HLS media playlist. For a supported master playlist, choose two renditions. VideoBench checks that their samples overlap. The playlists and fragments must share one origin. The host sees the requests. Redirects, credentials and continuous browser capture are unsupported. Use the two Mac tuners for ongoing monitoring, or [record a sample in a local container](HOME.md#capture-a-feed).
* Matching uses video only. The speaker follows the selected clip's timestamps. A gap can cause an audible jump. The browser can skip presentations, so inspect a gap before classifying it as an edit.
* In paired mode the CSV and printable report describe matched browser samples. A value of 1 in `a_capture_warning` or `b_capture_warning` means the browser reported missed or uncaptured pictures on that deck. A zero cannot establish a complete decode. The preview score pools RGB error on scaled pictures. Independent FFmpeg tests work on full-resolution pairs.

## How the four tools fit together

Open a tape in [TapeDeck](https://ensomnia.net/lab/videobench/#shelf). Compare the master and encode in VideoBench. Use FrameAlign for the same matching engine in a script, or use FFmpeg PHAlign to pass aligned pictures to the next filter. Keep the accepted pairs, gaps and source clocks with the report.

Run `python3 -IB tools/suite.py --list` to see the four tools and their pinned sources without installing anything. The [installation guide](INSTALL.md) covers the player, command-line tools and recovery.

## Run locally

[Home installation and queue settings](HOME.md) · [Docker and Podman Compose](compose.registry.yaml) · [Offline FFmpeg reports](HOME.md#offline-analysis)

From the source folder, run `python3 tools/serve.py --open` with Python 3.11 or later. Or run `docker compose up --build` or `podman compose up --build` and open [the local bench](http://127.0.0.1:8080/). One comparison runs at a time by default. **Player setup** generates a command for 1–4 simultaneous comparisons. No footage goes to the queue.

## Playback and reports

**Play** uses the original media on your device. After comparison, replay follows the accepted pairs and their timestamps. Slow displays catch up to the latest due pair. Use the arrows to check each one individually. The browser can miss frames or take fewer samples on long clips. Report opens first. The other six tabs show measurements from your loaded clips.

## Full-resolution quality

[Which pictures did we score?](PICTURE-QUALITY.md) covers the two FFmpeg filters, thumbnail scaling, field order, luma range, 10-bit inputs and the [reproducible format checks](tests/broadcast/working_picture.py). Matching across sizes and scoring at a common resolution are separate operations.

**VMAF → Run VMAF** scores matched pictures from the two complete local files. The browser uses WebCodecs and an on-demand WebAssembly build of libvmaf. The Mac app uses native FrameAlign and FFmpeg. Check the pair map and coverage alongside the three scores. [Scoring limits and saved reports](NATIVE-VMAF.md) explain how these differ from the playback preview.

For a custom command, open [Tools & setup](https://ensomnia.net/lab/videobench/tools.html). Choose VMAF, PSNR, SSIM or full-reference CAMBI. Turning all four off logs alignment alone. Follow [model setup](HOME.md#run-the-copied-command-outside-docker) for VMAF. Run the copied command with [patched FFmpeg](https://github.com/groovybits/ffmpeg-phalign) in a fresh directory containing `reference.mp4` and `encode.mp4`. It writes `alignment.log` and, when scoring, `quality.json`. Open raw FFmpeg logs in Tools & setup. The player's saved-report viewer needs FrameAlign's pair map and file digests.

## Explore the instruments

The bench opens with empty decks. On wide screens the decks, monitor and report sit side by side. The selected instrument expands to show its readings. Longer reports scroll with the page. On phones, both decks sit above the monitor. Tap **Edit decks** to restore the start times and analysis length during playback or after matching. The report and graphs follow the controls. Switching instruments preserves playback position. Click **Report** to export or print the alignment map. The report describes captured samples. For decoded frame counts, use the native commands with the matching release.

* **Streams** shows display size, file duration, size and average data rate, browser presentation statistics and sample intervals for each input.
* **Picture** switches between overview and level graphs. The [activity traces](SIGNALS.md#perceptual-activity) retain each deck’s clock, including when clips share no pairs.
* **Cadence** shows the rate ratio and gaps per deck. Select an unpaired picture to see it between its actual neighbors. Export the map as CSV.
* **Audio** measures the selected interval on each deck. Choose **Measure A**, then **Measure B**. Open **A/V sync** for video offset and, where there is sufficient evidence, relative drift.
* On the separate [tools page](lab/videobench/tools.html), **Quality** and **Signals** import native measurements. **Filters** offers 34 local commands and a searchable inventory from an installed build. See the [instrument guide and reproducible checks](SIGNALS.md).

## Verify the release

Run from the repository root. The offline tests use generated media. Only the explicit `--live` check requests the published web files.

```sh
# Standard libraries only, Python 3.11 or later and Node.js 24
python3 tools/verify.py
node tests/privacy.mjs
node tests/matcher/stress.mjs
python3 tools/verify.py --live

# Rust 1.100.1 with wasm32-unknown-unknown installed, Node.js 24 and a POSIX shell
sh matcher/build.sh
cmp matcher/framealign.wasm lab/videobench/engine/framealign.wasm
sh matcher/verify.sh ../lab/videobench/engine

# FFmpeg with libx264, libvpx-vp9 and AAC, plus ffprobe and Node.js 24
sh tests/feed/test-feed.sh

# Also needs ffmpeg-phalign with framealign and libvmaf on PATH
node tests/quality/check.mjs

# Playwright with a Chrome or Chromium build that decodes H.264 and AAC
npm install --ignore-scripts
export CHROME_PATH="/path/to/chrome"
npm run test:browser
npm run test:signals
npm run test:queue
node tests/ui/stress.cjs
```

The chart tests run on the built-in demo. Install the corresponding Playwright engines for the alternate browsers. The cadence check uses generated media. Set `HDR_FFMPEG` to a build with zscale and tonemap to exercise the optional HDR conversion.

```sh
VIDEOBENCH_FIREFOX=1 node tests/ui/activity.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/activity.cjs
npm run test:cadence
```

The demo, both chart switches, detail view, cursor and activity CSV passed in Chrome, desktop WebKit and Firefox. In the 30 fps portrait test, headless Firefox missed presentations even with slower playback. It fell below our target of 100 of 120 pictures. The player flags observed skips. For frame counts, use the native decode. Physical iPhone Safari remains unverified. A mobile viewport only exercises layout and desktop browser behavior.

To test a stalled second deck, denied playback, cancellation and reset with generated 24-second MOV files in desktop WebKit, install the Playwright WebKit browser and run these commands. The HEVC case requires libx265 and platform HEVC decoding. The mobile viewport does not emulate iPhone hardware.

```sh
VIDEOBENCH_WEBKIT=1 node tests/ui/playback.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/replay.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/solo.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/starts.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/identical.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/resume.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/stall.cjs
VIDEOBENCH_WEBKIT=1 VIDEOBENCH_HEVC=1 node tests/ui/stall.cjs
```

With Playwright's Chromium installed and suitable codec support, omit `CHROME_PATH`. Browser tests use temporary profiles and intercept media requests locally. To generate the example clips for manual testing, run `sh tests/ui/fixtures.sh`. The printed temporary folder contains `sound-a.mp4` and `sound-b.mp4`. Delete the folder after the comparison.

## Source map

| Component | What to look for |
| --- | --- |
| [Browser interface](lab/videobench/) | Tape decks, sampled decoding, pair navigation, CSV and print |
| [Monitor and scopes](lab/videobench/scopes.js) | Transport, A/B audio, waveform, vectorscope and difference |
| [HTTPS loader](lab/videobench/feed.js) | Bounded worker requests and HLS parsing |
| [FFmpeg panel](lab/videobench/quality.js) | Filter graph generation and local report validation |
| [Rust adapter](matcher/web.rs) | Bounded buffers and WebAssembly entry points |
| [FrameAlign sources](matcher/framealign-0.6.0/) | [Pinned Rust source](https://github.com/groovybits/framealign/tree/20db51885d061657785e6649a8cac135105d247a) for this build |
| [Tests](tests/) | Generated media, URL policy, browser controls and native scoring |

The [corresponding source bundle](lab/videobench/engine/source.zip) combines `matcher/` with the two JavaScript files and notices from [engine/](lab/videobench/engine/). Its [build notes](matcher/README.md) explain how to replace the matcher independently. Keep algorithm development in the upstream Rust project so the CLI, FFmpeg and browser can share improvements.

## Notices

Copyright © 2026 Christi Kennedy. The Rust matcher and its WebAssembly adapter are LGPL-2.1-or-later. See the [license and notices](lab/videobench/engine/NOTICE.txt) and [Rust third-party notices](matcher/rust-notices/). This release preserves the existing terms. No additional license is granted here for the separate site interface, branding or artwork.

## Rehearse a handoff

Put recordings of the primary on A and the spare on B. Compare them, open **A/V sync → Rehearse a primary / spare handoff** and check the last second of matched pictures. Confirm a common program and clock origin only if both recording starts represent the same instant. A match alone cannot prove that. With enough evidence the panel suggests which feed to delay and by how much. Missing or unstable timing can withhold the suggestion.

Use **Cue last second**, play and select **Preview A** or **Preview B**. The speaker has its own selector. A preview from a gap moves to an actual matched picture. These controls affect local playback only.
