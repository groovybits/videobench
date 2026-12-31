# VideoBench · Choose your measurements

See [measurement checks](MEASUREMENT-CHECKS.md) for source diagnostics, test inputs, tolerances, measured coverage and open questions.

Open the gear on the picture and choose **Analyzers** to change which measurements run. Open **Report** for your results. If you see a picture glitch, note its time and inspect the surrounding frames. For a broadcast or streaming recording, compare that interval with the program clock and packet errors in **MPEG-TS**. A timing coincidence alone cannot establish the cause.

In **Report → Inspect picture difference**, inspect the matched preview pair with the largest RGB difference. The report keeps both clocks, hash distance and unpaired counts visible. A suitable capture offers a [two-bitrate experiment](EXPERIMENTS.md#test-two-bitrates). Check or change the rates and save the proposal with the clips in [TapeDeck](https://ensomnia.net/lab/videobench/#shelf). A gap alone cannot tell you what caused a picture problem.

## Check the report summary

In the web player, open **Report → Results at a glance**. Under **Check against measurements**, choose the deck you scanned. A button with the packet count opens the transport overview. **Inspect peak section** takes you to the section with the most recorded errors. **Inspect recording end** takes you to a partial packet at the end of the file. Check the deck, packet number and byte position before drawing conclusions about the recording.

VideoBench builds these links from the measurements. You can follow them before a writer finishes or with **Auto-summary** off. If you scan another file, use the links in the new report. Clearing the report removes its links.

## Ask about a measurement

In **LLM AI → Model**, check the description beneath the selector. **Measurements** uses the numbers on your device. A paired writer receives a request only when you send it. The local Ollama option uses the configured local service.

In the web player, the sample peak is a level in dBFS for the measured interval on that deck. For example, **−6.02 dBFS over 0–0.125 s** describes the loudest sample in that interval. The two times mark the interval boundaries. A measured block of zeros appears as **Digital silence**. A missing reading stays unavailable.

For **A/V sync**, a positive change means B audio moved later relative to picture since the first usable window. A negative change means it moved earlier. Select the reading to inspect the window at the indicated time on A. A zero estimate cannot establish absolute lip sync.

To test compression, open **Report → Inspect picture difference → Try two bitrates** when available. Set two different video targets in kb/s. The prediction is a hypothesis. Choose **Review in Record** to inspect the settings, hold the source interval and other controls fixed, then compare actual sizes and quality. The file rate includes all tracks and container overhead.

Open **Report → What changed?**. Select the value to see the measurement or **Ask** to take it into **LLM AI 🧠**. Use **Ask about** to choose which measurements the question uses. For example, select **MPEG-TS B** after scanning B and ask “How many continuity errors did you find on B?” To compare findings across sections, switch back to **Whole report** and ask “What should I check first?” Missing data stays visible. You can save the readings as JSON without including the conversation.

The **AI** lamp near **Analysis** lights while a model request is active. The segments pulse for both automatic summaries and questions, even if you switch tabs. Read **LLM AI** for the result or an error. The pulse indicates activity only. With reduced motion on, the lights stay steady until the work ends.

In TestFlight **1.8.27 (66)**, **Report** automatically shows an on-device summary for eligible file analyses when Apple Intelligence is ready and selected. Turn **Auto-summary · Apple Intelligence** off in Report or **Auto-summary** off in LLM AI to stop writing for the session. With a supported browser model or local Ollama, choose **Report → Enable auto-summary** to opt in. Request live summaries manually. Check the cited values before acting on a suggestion. A model cannot add matches or change a measured score.

In **LLM AI 🧠**, start with VMAF, gaps, audio sync or MPEG-TS. Edit the question before sending. VideoBench shows relevant readings as you type. When a reading is missing, use the link to open that instrument. Asking a question leaves the analyzer switches unchanged.

## Set up your checks

1. Open [Analyzers](https://ensomnia.net/lab/videobench/#analyzers). For files, picture, timing and audio checks are ready. Transport scanning and packet pattern checks start on compatible TS recordings. You can change the switches for this session.
2. Each switch takes effect immediately. For a preset, open **Change several checks at once**. Choose **Everything** to include automatic offline VMAF or type “Check everything except VMAF”. Review the preview and apply the changes. Close with **Done**.
3. Load related clips. If **Analyze on load** is off, choose **Compare clips**. When VMAF is optional and you have no session preference, eligible pairs offer **Add VMAF** or **Later**. You can add it during comparison or from the finished report. A one-time choice leaves your defaults unchanged. Use **Inspect** for a single clip.

When you make B with **Record A → B** or **Replace B**, **Analyze on load** starts the comparison as soon as the copy is ready. Keep the browser tab visible. Choose **Back to bench** to inspect **Report**. With automatic analysis off, choose **Analyze** in the recording window. Offline VMAF follows your analyzer settings.

In this source build, select a local transport program. If it has several tracks, use **Listen A** or **Listen B** to choose a compatible AAC track. Start playback and select the corresponding speaker. Choose audio for the MP4 copy separately in **ENC**. On Mac use the deck pickers for playback, audio and quality. **Scan A** and **Scan B** read packets only. **VMAF after program selection** defaults to on in the browser. On Mac, **VMAF after analysis** defaults to on for a local program selected through the deck picker and copied without conversion. Turn off the switch to skip automatic scoring for the session. HLS samples skip offline audio and VMAF. A completed direct file download in the browser can use both checks. Native scoring needs the original files.

| Switch | What it reads | When it works |
| --- | --- | --- |
| Transport stream | Original packets, program tables and clocks | On by default for TS recordings. Uncheck to cancel or skip a scan. **Scan A** and **Scan B** still work. |
| Audio and A/V drift | Available rendered soundtracks | On after Inspect or Compare for recordings with playable audio. Each track can take its playing time. Use **Audio** to cancel. Drift requires matching pictures and distinct shared sound. |
| VMAF | Matched pictures from two completed local files | Automatic for eligible local program selections and new B encodes. Optional for other files. The [scoring profile](NATIVE-VMAF.md) applies to the full files. No live VMAF. |
| LLM AI 🧠 transport hints | Error counts by position in the recording | On for TS recordings. A [small model](tools/transport-ai/README.md) can flag clustered, recurring or distributed errors. It cannot diagnose the network. |

## Read the results

**Report** opens with **Results at a glance**, the measured comparison and any optional automatic summary. Look at the number of pictures that contributed to VMAF alongside the score. Unpaired previews alone cannot establish that the encoder dropped pictures.

Open **LLM AI 🧠** to explore those readings. Choose **Measurements** for the original observations, **TinyBERT** to find an existing note, or a text model to write an explanation. With a writer selected, choose **Plain English**, **Scientific**, **Literary**, **Playful** or **Broadcast briefing**. The style changes only the wording.

Type a question and choose **Send** or press Enter. Use Shift+Enter for a line break. Leave the question empty and choose **Summarize** for an overview. Up to five earlier exchanges stay in memory until cleared. **Clear chat** removes them. Each new request uses the current question and report without the earlier exchanges.

Choose **Advanced settings → Instructions for each answer** to guide the writer. Try “Start with the biggest change. Tell me which readings support it and what I should inspect next.” Review **Preview instructions and evidence** before asking. Leave the field blank for the usual explanation. Keep private details out of both fields. A request to a [paired computer](tools/PAIRED-NOTES.md) includes these instructions when you ask it to write an answer.

For compression, the AI overview compares whole-file average bitrates for complete local clips with matched pictures and durations within 1%. It excludes partial selections and transport streams. Inspect the same scene on both decks to see whether a lower rate also cost picture detail.

An [installed browser text model](#other-model-options) or [local Ollama](#use-ollama) can write an explanation. TinyBERT searches existing findings. A model download starts only when you choose it. [Compare local selectors](tools/transport-ai/explain/README.md) on generated questions.

## Compare bitrates

Start in **Report** to see how many audio tracks each source contains. When the source has individual audio entries, the summary lists up to two formats. Open **Stream info** for the full list. A channel count describes one track. For example, two stereo tracks each have two channels.

For live UDP or RTP in the standalone Mac app, choose one PID before reception. Use the [same control in the CLI](tools/transport-iat/README.md#follow-one-pid) with `--pid 256` for PID 256. Each complete quarter second shows the whole multiplex rate, the selected PID’s full packet rate and its TS payload rate. A measured zero means no traffic for that reading. A blank means the interval is incomplete.

Open **Streams** as soon as a tape is loaded. If the panel has sections, choose **Inputs**. Play A or B to follow that deck, click a chart or use the slider and arrow keys while paused. Each tape keeps its own time. **Audio** shows the sound tracks and **Picture** shows the video tracks. Select the deck heading for file details.

Choose **Hold cursor** on one deck to inspect a bitrate spike while the file keeps playing. Click a plot or move the slider to read a different instant without seeking. The held reading stays with that deck across **Streams**, **Audio** and **Picture**. **Follow playback** returns to the latest time reported by the player. Replacing the file clears the hold.

**Held** shows the time you chose. **Following** tracks the playhead. For each measured channel, **Audio present** means the interval contains a nonzero reading. **Measured silence** means all measured samples in the interval were zero (−∞ dBFS). **No audio here** means the time falls outside that track. **Unavailable** means the player lacks a reliable reading. A dash alone cannot establish silence.

For an indexed MP4 or MOV, watch the total payload and individual tracks. Read the numbers to compare rates. Each plot scales to its own peak. The monitor shows up to 30 seconds at once. Once analysis is available, open **Graphs** for a larger view of supported histories.

- **Track rate** counts sample bytes by presentation start in 250 ms intervals. Each reading covers up to the last second through the end of that interval. A short first or final interval uses its covered duration. Each sample counts once. The combined chart uses the movie clock and appears when all tracks have timing.
- **Waveform** shows low and high samples in 10 ms intervals. **PK** and **RMS** show sample peak and root mean square over 100 ms in dBFS per channel. These are separate from true peak and integrated loudness. Silence reads −∞. A dash means there is no reading at that time.
- **Measure audio tracks** runs on demand if automatic audio is off. Independent readings require a supported mono or stereo AAC-LC, 16-bit PCM or 16-bit ALAC track and an available decoder. A track can still have a rate when audio levels are unavailable. The pass reads up to 16 MiB of audio payload, with 4,194,304 decoded channel samples per track and 8,388,608 per file. At 48 kHz stereo this allows roughly 43 seconds per track, including padding.

For transport streams choose **Open MPEG-TS → Bitrates**. The file charts use presentation time. They do not measure packet arrivals.

In **Audio → Graphs**, select a waveform sample on A. You can switch to a different audio trace, look at deck B and return to A without rounding the selection to a video frame. An independent deck with no corresponding time shows a dash. Selecting a new sample sets a new time. Changing the source clears the old selection.

Select the bitrate line in **Report** to open **Streams**. **B vs A** shows the percentage change from A. For example, 6 Mb/s in A and 4.5 Mb/s in B gives −25%. Check that both clips cover the same material before interpreting the difference.

| Reading | What it measures |
| --- | --- |
| **File bitrate** | All file bytes, including audio and container overhead, multiplied by eight and divided by the file duration in seconds. Changing the preview span leaves this average unchanged. For downloaded excerpts, **Input bitrate** covers the loaded data only. |
| **Streams** bars | Both decks share one scale. Each colored section shows a track’s share of the file bytes. Gray covers remaining bytes. |
| **Streams** track table | For supported MP4 and MOV files, each row divides encoded sample bits by that track’s own media duration, including any priming samples. Different track lengths can make the sum differ from the file rate. Match tracks by type and order, then check the codec and track ID. |
| **WebM and Matroska tracks** | Each row counts encoded packet bytes for one track over the complete segment duration. A shorter audio track contributes nothing during the rest of the clip. When comparing with MP4 or MOV, both columns use each file’s full playback time. |
| **MPEG-TS → Multiplex bitrate** | Full 188-byte packets for the entire multiplex over the displayed program clock reference (PCR) interval on each deck. **B − A** is the difference in bits per second. |

For MP4 and MOV the player reads local sample tables. For WebM and Matroska it reads blocks from complete local files up to 64 MiB with a declared duration. Files with multiple packets per block (lacing), unknown element lengths or encoded track headers can show a file average only. A bitrate tag cannot substitute for a packet count.

Fragmented files, incomplete tables and indexes beyond the reader’s limits can still show a file average without a track breakdown. Compare the video row with the requested encoder target. A file average also includes any copied audio.

For a multiplex, expand the PID list to check video, audio, data, system overhead and null packets. A PID shared by two programs counts once. Changing the selected program can change the PCR interval. Check the displayed packet range and duration on each deck. A usable interval needs at least three consecutive PCR samples no more than 100 ms apart. If the clock is unusable, the list shows packet counts and the rate stays unavailable.

Run `node tests/ui/track-bitrates.cjs` to check generated MP4 and MOV tracks against FFprobe. Run `node tests/ui/ts-bitrate.cjs` to check multiplex totals, shared PIDs and missing clocks.

## Choose a transport program

1. Choose a local .ts on A or B. For a single-program TS (SPTS) with one video, the browser selects that picture. For multiple programs (MPTS) or multiple videos, choose the program and video packet identifier (PID) beneath each tape. Program and PID numbers can differ across recordings. Select corresponding pictures for a meaningful comparison.
2. Choose **Play** for the loaded tapes. Choose **Play A** or **Play B** to watch one tape. In manual mode, choose **Report → Inspect separately** for unrelated material or **Compare clips** for a joint report. The graph selectors in **MPEG-TS** inspect the original packet stream independently. Changing the video on a tape clears the old comparison and score.
3. With a video on each deck, watch the monitor for VMAF progress. You can change panels. In the browser, two selected TS files use local decoders that can continue while the tab is hidden. The browser or operating system can still suspend the page. Keep the tab open. Choose **VMAF** to see details or retry. Deck cues apply to the preview. Scoring reads the full selected video. It excludes unmatched pictures. The [scoring limits](NATIVE-VMAF.md) still apply.
4. Read the scored coverage in **Report**. The default Similarity setting uses VMAF NEG to limit credit for image enhancements. Perceptual highlights v1. Preview RGB PSNR and file PSNR on Y, Cb and Cr use different pictures or planes. Read them separately.
5. Switch on **Stats** for a picture at a time. File scores appear only if both clocks identify the same scored pair. A gap can show one picture or two pictures in order, with no score. Create a silent **Annotated MP4** from Report to review those pictures without changing the original tapes.

Browser previews support compatible progressive SDR video, up to 256 MiB per input and 4,096 decoded pictures within five minutes. They use decoder timestamps relative to the first decoded frame. The final picture duration is estimated. A preview may assume limited BT.709 for missing tags. VMAF requires independent color validation. Interlaced sources need field preparation before progressive scoring. On Mac use **Choose file** for program selection and playable audio when supported.

The browser retains the complete recording for analysis. For a multiplex or a partial packet boundary it builds a local video-only decoder copy with a one-program map. The deck shows skipped leading video packets, excluded boundary bytes and substitutions of isolated empty AVC bar-data messages with equal-length filler. Never use this copy as a preserved transport recording. The source remains unchanged. An incomplete selected packet, damaged video continuity, unstable tables, scrambling or an unsupported decoder can stop the picture pass. The speaker reads compatible AAC separately from the original program. Hearing sound during playback does not establish A/V drift. Digests and saved scores use the selected file, so reopen the same program on both decks. Keep the original capture separately.

**Save with audio in this browser build**

1. Choose a local program on A or B and open **ENC**. Check the source and destination decks. The browser can copy one continuous mono or stereo AAC-LC track in ADTS at 32, 44.1 or 48 kHz. The file needs complete 188-byte packets and a stable program map.
2. The browser selects AAC automatically only when it is the sole listed track. If several tracks are listed and at least one is AAC, choose a PID under **Audio to keep**, even if only one option is enabled. Check the language and omitted tracks. Two tracks can have the same language. Switching the source or program clears the choice.
3. Leave **Keep original audio when compatible (AAC)** enabled to copy the selected packets without re-encoding. Audio starts relative to the first retained picture. The MP4 carries the selected three-letter language code when available. If the selected track fails the format or timing checks, both decks stay intact. Choose a different track or explicitly turn off audio under **Size, audio and two bitrates** to make a silent copy.

**Monitoring a different track.** In this browser build, a program with multiple tracks stays silent until you choose a compatible AAC track. For example, choose **eng · AAC · PID 257** under **Listen A**, press **Play A**, then select **A** under **Speaker**. Check the program and audio PID in the speaker readout. You can choose **spa · AAC · PID 258** under **ENC → Audio to keep** while keeping English selected for listening. Your PIDs may differ. A missing or ambiguous language appears as **Untagged**. Changing the source or program clears the listening choice.

**When a track disappears.** A program can advertise audio earlier in a recording and end with a video-only program map. The browser blocks a copy with **Keep original audio** selected in this case. Use a recording with a stable program map, or turn audio off explicitly to make a silent copy. If the program lists no audio throughout, the quick copy shows a video-only notice before encoding. In Advanced settings, choose **Audio & track selection → Audio encoder → No audio** to copy that program.

Check audio selection with `node tests/ts-aac-choice.mjs`. Run `node tests/ui/ts-audio-map.cjs` to verify the changing-map warning and a silent recording. With the UI test prerequisites installed, run `node tests/ui/ts-language.cjs`, `node tests/ui/ts-speaker.cjs` and `node tests/ui/ts-audition.cjs` for generated export, monitoring and cancellation cases. Run the [AAC selection check](tests/ts-aac.mjs) with `node tests/ts-aac.mjs`. Run the generated [selector and clock check](tests/ts-video.mjs) with `node tests/ts-video.mjs` and the [browser comparison](tests/ui/ts-video.cjs) with `node tests/ui/ts-video.cjs` and the UI test prerequisites.

## Follow a finding

Open **LLM AI 🧠** after checking a recording. Choose **Summarize → Sources** and select a transport finding to see which deck, PID and packet need attention. A truncated tail can identify a byte offset even when there is no complete packet. On Mac, a verified packet-to-picture link can move the player to the corresponding pair. Without that evidence the picture stays where you left it. A packet error alone cannot establish why a picture changed.

When the report locates a peak in relative audio drift, follow it to **A/V sync** and listen around the indicated time. The closest matched picture is a place to investigate. It cannot prove lip sync within either recording.

## Plan an experiment from a finding

1. Choose **LLM AI 🧠 → Summarize → Plan an experiment**. The first finding follows the report order. Choose a different one to see the measurement, the question to test and what to compare. The plan works with **Measurements** alone.
2. Choose **Edit in Analyzers**. For example, a continuity error suggests checking the same program and PID in another capture. Change the suggested checks, read the switch preview and apply the changes only if the proposal fits. Applying may start a transport scan. To discard unapplied edits, choose **Done**.
3. A verified picture comparison can also offer **Edit two bitrates**. Inspect the cited preview pair and edit both targets. The largest RGB difference and the worst VMAF score can occur at different pictures. A packet error on its own cannot justify a bitrate test. Use **Review in Record** before starting either copy. For [queue workers](tools/VARIANT-QUEUE.md), export the settings there and use the original master.

**Stop** returns to the measured order. Drafting a question keeps the last answer visible. Changing writers or repeating analysis on the same clips keeps your draft and previous replies. A notice appears if measurements change. Ask again to get fresh links and an updated experiment plan. Replacing a clip or selecting a different video program clears the chat. A missing or unavailable model leaves the measured notes usable. A remote model request may finish on the paired computer after cancellation. Its late answer is discarded. No plan automatically runs an encode, updates a tape or sends measurements to a paired model.

A transport recording needs one more step before encoding. [Copy the selected service’s video to MP4](INSTALL.md#test-a-recorded-program-on-two-workers) and run four variants on two workers. Keep the TS and arrival report separately. Copying video alone leaves the other programs, audio and packet timing behind.

## Repeat the recording checks

Use Python 3.11+, FFmpeg with libx264, Node.js 24, Playwright with Chromium and a Rust compiler. Set `CHROME_PATH` for a local Chrome executable if needed. From the repository root run

```sh
tmp=$(mktemp -d)
rustc --edition=2021 -O tools/transport-iat/main.rs -o "$tmp/transport-iat"
TRANSPORT_IAT="$tmp/transport-iat" node tests/ui/receiver-path.cjs
node tests/ui/model-recording.cjs
```

* [Receiver and player](tests/ui/receiver-path.cjs) generates single-program and two-program recordings. One copy omits a picture. A separate impairment flags one packet on program 202. The receiver measures UDP arrivals on loopback. A finding opens the matching 250 ms window while playback stays on program 101. Replacing the recording with clean bytes of the same length breaks the timing link.
* [Report recovery](tests/ui/model-recording.cjs) compares 24 pictures with 37 trailing bytes on B. It holds one model request for cancellation and simulates a worker failure. The other ranking requests use the bundled model. The test checks that all four findings, pair evidence and the selected question survive fallback and retry. It does not rate the model’s diagnosis.

## Listen across a gap

Choose **Show gaps**, pick speaker **A** or **B** and press **Play**. The chosen soundtrack advances continuously even when only the opposite picture is available. After an edit, the displayed pair can move away from that audio clock. Pause and play at a paired picture to cue the sound to that point. A missing partner stays visible and never counts toward a quality score.

## Local model setup

### Search a report on your phone

1. Open [model setup](https://ensomnia.net/lab/videobench/#gsi) and tap **Install note search · 6 MB**. Open **LLM AI 🧠 → Models** to find TinyBERT. Choose **Search notes with TinyBERT** to switch to search. Installing it leaves your current answer source in place. Reopening the player with a cached copy leaves your writer selection alone.
2. Inspect a file or compare recordings. In **LLM AI 🧠**, ask an English question such as “Does the file end with an incomplete packet?” and tap **Find notes**. With two or more findings, the closest matching category comes first. With an empty question, measured anomalies take priority. With one finding, there is nothing to reorder.
3. Tap a finding to inspect its evidence. Switch to **Measurements** for the original order. Use **Analyzers → Remove model** to free its storage.

This [TinyBERT cross-encoder](gsi-wasm/README.md) ranks the available report categories. It cannot answer arbitrary questions, examine pixels, prove a cause or change a score. Your question stays in the browser. Installation checks both downloads and runs a test question. WebGPU handles dense layers where the device passes a comparison with WebAssembly. WebAssembly also works on its own. The report identifies the path used. The model is saved in this browser for reuse where storage permits. Clearing website data, private browsing or automatic eviction may require another tap. Loading the player still requires its own assets.

### Other model options

A trusted computer running Ollama can serve a [private paired player](tools/PAIRED-NOTES.md) over HTTPS. Pair with its short-lived code. By default **Find notes** sends only finding categories for ranking. Written responses require the computer owner to start the server with `--allow-answers`. To stay in your existing Labs tab, also add `--allow-labs` and enter the private HTTPS address in **Models → Writing models**. Choose your paired writer, then **Send** or **Summarize** to share your question, optional instructions, style and selected measurements. The recordings stay on your device. The public player does not look for a private server. The [iOS application target](desktop/ios/README.md) is for development.

Open **Analyzers → Writing models · Check this device**, or **LLM AI 🧠 → Models**. Measured notes, picture checks and the small bundled TS classifier work without a language model. Text assistance cannot change a score, edit a tape or run an experiment.

* A browser with the [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) checks text and image support separately. Choose **Download** only if offered. The browser manages the download and storage. It can require several GB. When a built-in writer is ready, VideoBench selects it automatically unless you have already chosen a model or started a question. Choose **Model** to switch writers. With the text model installed, enter a question about the report and choose **Send** for a locally written answer. The optional image check appears when inspecting a gap.
* On eligible devices with macOS, iOS or iPadOS 26 or later, the native apps check the [Apple on-device text model](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel). The native apps select Apple Intelligence when ready unless you have already made a choice or started a question. You can also choose **Models → Use Apple Intelligence → Done**. If necessary, enable Apple Intelligence in System Settings and check again after setup. The Mac, iPhone and iPad apps can use your question, optional instructions and selected measurements to write an explanation on the device. Mac image comparisons use local measurements.
* If the current phone or browser does not expose an eligible model, use **Measurements**. Installing another app does not expose its model to a web page.

## Use Ollama

VideoBench on Mac or a local browser install can use Ollama on the same computer. The public site never looks for a local server. Use a trusted local service with cloud features disabled.

**From a current source build**, open **Models → Set up AI on this Mac** (or **Set up AI on this computer** in the local browser). Choose an installed text model if prompted. **Test and use** sends a built-in sample to Ollama. A successful answer switches the current writer. A failed test leaves the previous writer selected. **Remember model** keeps only its name on this Mac or in the current local browser origin. After a restart, run setup again to check the saved model. Nothing connects automatically. **Forget saved choice** clears that preference without removing the model.

1. If Ollama is already running locally, go to step 2. Otherwise start Podman or Docker, then run `./tools/start-local-model.sh --serve` from the checkout. This starts the [CPU container](https://github.com/alpine-docker/ollama) on loopback without downloading weights. To select the engine, use `./tools/start-local-model.sh podman --serve` or replace `podman` with `docker`.
2. Open the Mac app or [start VideoBench locally](HOME.md). In **LLM AI 🧠**, choose **Models** or **Set up a model** before your first analysis. Under **Use Ollama on this computer**, select **Find models** to reuse an installed local text model.
3. To add one, choose a Qwen or Gemma preset under **Download a local model**. Sizes range from about 398 MB to 8.2 GB. For a custom local GGUF model choose **Other local model…** and enter a tag such as `publisher/model:tag`. Check disk space and the publisher’s terms. Choose **Download and use**. The progress bar tracks the selected download. You can choose **Stop download**. The container keeps its models in a named volume.
4. Choose **Done**, compare your clips, then open **LLM AI 🧠**. Try “How much bitrate did I save, and where should I check for lost detail?” Choose **Send** or press Enter. For an overview leave the question blank and choose **Summarize**.
5. With local Ollama, turn on **Auto-summary** for a local explanation in **Report** after each new file analysis. Ollama starts with this option off. Automatic requests omit your typed question. Live inputs and paired computers require a manual request. The measured overview works either way.
6. Stop the optional container with `podman stop perception-studio-model` or `docker stop perception-studio-model`. The next start reuses installed models.

**Prefer the command line?** Run `./tools/start-local-model.sh --list` for the seven presets. With no arguments the helper installs [Qwen 2.5 0.5B](https://ollama.com/library/qwen2.5:0.5b). To choose another, run `./tools/start-local-model.sh podman qwen3:4b` or supply a custom tag. [Compose setup](compose.model.yaml) is available separately.

Very small local models can reverse the two decks when repeating a percentage. With the default prompt for Qwen 2.5 0.5B, VideoBench keeps the measured bitrate comparison and asks for a visual check. For transport reports the app supplies the counts and asks the small model for a way to check the program map and PIDs. Lower bitrate by itself does not establish better picture quality.

The helper disables [Ollama cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features). For an explanation, the local service receives a short text summary of measurements, a style choice, any operator instructions and, for manual requests, your question. Keep personal details out. VideoBench omits the recordings and their filenames. It rejects answers with unsupported numbers, but a model can still misinterpret a measurement. Check the original readings. If the model times out or the answer fails validation, measured results remain available. See the [controlled test](tests/ui/ollama.cjs).

### Prompt and model settings

Choose a task to fill in a starting prompt, then edit the text. For example, ask the writer to compare bitrate and scored coverage, identify the biggest uncertainty and suggest a single controlled experiment. **Reset defaults** clears the custom instructions and restores the default writing style and sampling controls. Changes apply for this session. A new question never includes the previous conversation.

Ollama exposes temperature, Top P, answer tokens, context size and seed. Start at temperature 0 for a technical handoff. Change one parameter at a time. A larger context uses more memory. Leave optional values blank to use model defaults. **Preview instructions and evidence** shows the intended request. The small-model preset can simplify the facts it receives so it suggests a check while the report retains the measured numbers. For transport checks on a very small model, the app keeps the packet counts in the report and requests a qualitative next step even with custom instructions. Verify any interpretation against the linked evidence. Some valid replies may be rejected by the numerical checks.

Apple, paired computers and browser models keep their own runtime limits. TinyBERT ranks notes and does not generate explanations. Use **Models** to test an installed Ollama model on sample data before sharing a real report.

## Optional OpenAI review

To share outside the local conversation, open **LLM AI 🧠 → Share a report or use ChatGPT**. Choose an **Analysis task**, edit **Question and instructions** and check **Measurements to share**. For a visual question, pause on a pair or gap and select **Prepare preview pictures for separate download or API review**. After moving to a different picture, choose **Refresh from playhead** and check both clocks.

**Summarize on an iPhone.** After analysis, choose **LLM AI 🧠 → Model → Apple Intelligence · Writing Tools → Select report text** to select a text copy of the current report. Tap the selected text and choose **Writing Tools → Summarize** or **Key Points**. If the menu is missing, copy the report into Notes and select it there. [Apple Writing Tools](https://support.apple.com/guide/iphone/iph6f08da1d2/ios) works on supported devices and languages. Editing the draft leaves the original readings intact. The website cannot invoke the native model directly.

**Use your own chat.** Choose **Copy report → Open ChatGPT**, then paste and send in your chat. Alternatively choose **Share text…** if your browser offers it. Check the text before sharing. The answer stays in the other app. Direct API requests below are separate and always use the reviewed original question and readings, without draft edits.

**Check the pictures.** Select **Prepare preview pictures** to see the stills first. Choose **Cancel review** or close the drawer to clear the selection and its approval. Your edited text stays available. This cannot recall anything you already sent or downloaded.

**Save a file.** Choose **Save text** to download `VideoBench-review.txt`. Use **Save JPEG** under each still you want. This works offline in the loaded player, including on the public site, phones and containers. Inspect each file before attaching it to a service you trust. **Open ChatGPT** opens the site without sending the report.

**Send directly from this computer.** Use the [standalone Python server](HOME.md#from-source) without `--container` or the [Mac app](desktop/macos/README.md). [OpenAI API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform) is separate from a ChatGPT subscription. Each request can incur a charge.

1. Quit the app or stop the server. Have your secret manager set `OPENAI_API_KEY` for the launch process. Keep the key out of the player, chat, project files and shell history. The default model is [gpt-5.4-mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini). Optionally set `OPENAI_MODEL` to another supported model, such as `gpt-4.1`.

   For a one-time setup in a private Bash or zsh terminal, run `IFS= read -r -s OPENAI_API_KEY && export OPENAI_API_KEY` on its own. Type the key at the blank line and press Enter. The terminal hides your input. Close this terminal after quitting the player to clear the setting.

2. From that same terminal, run **one** of the commands below. The Python command runs from the source folder. For the Mac app, start its executable directly so it inherits the settings.

   | Player | Launch command |
   | --- | --- |
   | Local browser | `python3 tools/serve.py --open` |
   | Installed Mac app | `/Applications/VideoBench.app/Contents/MacOS/VideoBench` |

3. Prepare the report as above. Under **Send through the OpenAI API**, choose **Check connection**. This reads local settings. It does not verify account credit or permission to use a model. Restart from the configured terminal after changing either setting.
4. Review the question, instructions, evidence and pictures. **Cancel review** or close the drawer before sending to clear the pictures and approval without sending anything. To proceed, tick the approval box and choose **Send once to OpenAI**. Each new review needs confirmation. Check the answer against **Report**.

The direct request allows up to 1,000 characters for the question including instructions and 48,000 characters of evidence. If the timeline is too long, choose **Include measurements → Overview only** or save the full report for manual review. Only the selected preview stills accompany the text. Original video and audio tracks stay on the device. Stills can reveal faces, captions or confidential material. Share only what you have permission to disclose.

VideoBench requests `store: false`. [OpenAI data retention rules](https://developers.openai.com/api/docs/guides/your-data) still apply, including possible abuse monitoring logs. **Stop waiting** or a timeout may leave a billable request in progress. To disable direct reviews, quit and relaunch without `OPENAI_API_KEY`.

## What the packet model sees

The MPEG-TS scanner reads each complete 188-byte packet in a supported recording. It checks continuity, transport error flags, table checksums and malformed packets. A packet may trigger several events. The graph divides the recording into 96 sections by packet position. With 96,000 packets each section covers 1,000. Duration can vary.

The small bundled model looks at the distribution of those counts. It needs at least 960 packets and four errors to look for a cluster, separate bursts or a spread of errors. Its training examples are synthetic. Inspect the highlighted area for a visible hitch or a break in sound. This pattern cannot prove packet loss on a network. Arrival timing requires a live capture.

**LLM AI 🧠** is the broader review. It draws on the available picture pairs, gaps, audio, transport and offline quality readings. Depending on the model, it can find a note or write a short explanation. The measurements determine the scores.

## Inspect gap pictures

1. Compare two files. With **Show gaps** enabled, select **Next gap** in Report or an unpaired sample in Cadence. The monitor shows a single available picture full screen. If both decks have unpaired pictures, the wipe walks them in order. Their relative timing inside the gap is unknown.
2. Open **Report → Inspect gap pictures**. The player pauses at the selected sample or moves to the next gap. Each row shows one deck. The outer pictures are the nearest verified pairs on either side. A missing boundary or unavailable sample stays labeled. The time change is the B minus A offset after the gap minus the offset before it.
3. On each deck separately, the player divides the preview into nine regions. It reports the largest regional mean absolute change in preview luma, on a 0–255 scale, between the selected picture and each available boundary. The inputs are scaled RGB previews, using weights 0.2126, 0.7152 and 0.0722. Inspect the originals for detail, especially through large gaps. Identical previews can be a still scene. A timing shift can reflect editing or different frame rates. Neither proves packet loss.
4. **Ask local vision model** is optional. Where an installed [multimodal browser model](https://developer.chrome.com/docs/ai/prompt-api) is available, it receives a single 720 × 352 grid with up to six preview pictures and a fixed request. It can suggest checking motion, a cut, an overlay, a repeat or a brightness change, or express uncertainty. The player only displays predefined messages. No filenames, external requests, downloads or model-generated commands. Moving away clears this review. No model is required for the pixel measurements.

These checks never turn unpaired samples into matches or change VMAF. The [image controls](tests/gap-vision.mjs) use synthetic pictures. The [UI check](tests/ui/gap-vision.cjs) decodes generated clips and simulates the optional model interface. It checks request handling and fallback, without measuring a model's diagnostic accuracy.

## Inspect a recording

1. Choose **MPEG-TS**. Select a program and inspect the PAT, PMT, PCR and elementary PIDs. Select a PID to graph its share of packets. Continuity counter errors (CC) and transport error indicators (TEI) cover the recording. The displayed bitrate uses the identified uninterrupted PCR interval. Missing timestamps mean no measured rate.
2. In the Mac app, use **Choose file** to decode a compatible TS and inspect the pictures. A browser packet scan by itself has no decoded pictures. On decoded recordings go to **Picture → Filmstrip**. Each 10-second window uses a retained sample with its actual time. Empty windows are skipped. Only six thumbnails per deck are drawn at once.
3. Check the pictures surrounding a scene cue. Sampled changes can suggest a cut or a flash. A missing match alone cannot establish an edit or a commercial. The measurements CSV includes the cue. These observations never change the accepted pairs.

## Review markers

In **Picture**, open **Review markers** after Inspect or Compare. Choose a type, then **Previous** or **Next**. Use **Show start** and **Show end** to check the flagged pictures. **Earlier shot** jumps back to the first occurrence of a possible repeat. With no partner, a picture appears inside the review panel and the comparison monitor stays on its last pair. If there are no markers the panel stays out of the way.

**Save all markers** downloads a CSV for the current view. It includes all types even when filtered. Times are the first and last sampled timestamps, in microseconds. The other deck’s endpoint is blank when unmatched. Times between endpoints may include further gaps. Inspecting one deck exports only that deck. The separate measurements CSV keeps the existing stricter, continuous paired cut and flash cues.

| Marker | Evidence to check |
| --- | --- |
| Cut or flash | A large change between stable previews, or a bright sample that returns to a similar picture. A different picture that quickly returns without that flash is a brief change. |
| Possible repeat | Two moving shots on the same deck with the same sample count and three matching fingerprint anchors. Every retained picture must agree within six hash bits and eight mean RGB codes. Relative times must agree within 2 ms. Only shots of 3–300 samples spanning at most 10 seconds qualify. |
| Possible break | At least two near-black samples on each side of a section lasting at least one second with an internal cut. An intentional transition or montage can also qualify. |
| Sampling gap or unpaired | An irregular interval, interrupted capture or preview geometry change resets the scene history. A missing match alone leaves the source pictures available. |

These estimates use scaled samples. Skipped pictures, re-encoding and different timing can hide real changes. A candidate does not establish an advertisement or a dropped frame. The markers never change scoring or edit a tape.

The [generated controls](tests/quality/scene-review.mjs) find one moving repeat per deck even with missing partners, reject a held image and a changed interior picture, and keep gaps from creating a spurious break. The [player check](tests/ui/scene-markers.cjs) covers seeking, unpaired previews and the CSV.

## Capture a bounded sample

The native receiver reports [arrival timing in 250 ms windows](tools/transport-iat/README.md#inspect-the-arrival-timeline) alongside packet and error counts. The timing comes from the socket at capture. Keep the report with the sample to preserve that evidence.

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
node tests/ui/ts-auto-score.cjs
node tests/ui/caption-mpts.mjs
node tests/ui/caption-decks.cjs
node tests/ui/dual-captions.cjs
```

The browser uses WebGPU if available, with WebAssembly on the CPU as the fallback. The separate Candle tool supports CPU, optional Metal and an unverified CUDA build option. The tests use generated data. They check behavior and numerical agreement. They cannot establish real-world model accuracy or guarantee a particular device will accelerate inference.

## Closed captions and teletext

1. Load a local 188-byte MPEG-TS recording on A, B or both. For a multiplex, choose the program for each tape. Mac playback can use a converted picture while the text reader uses the original packets.
2. Open **MPEG-TS → Captions**. Choose CC1–CC4, a digital service or a teletext page by number, language and PID. The PID graph can inspect other traffic without changing the selected video. **Page layout** shows approximate placement and color.
3. Choose **Next** to step through changes. Open **Timed transcript** to jump to a line. After picture analysis, **On picture** offers A, B or **A + B**. The two labeled bands follow each deck’s own picture time. Each band shows up to two lines. For full text and placement, use **Timed transcript** and **Page layout**. This display setting does not burn text into an export. A jump uses the nearest retained picture where a timeline is available. A text-only scan can still review the original presentation times.
4. Compare **B − A**. A positive number means the words arrived later on B relative to the respective picture starts. A clear requires an actual blank display after that line on both tapes. Repeated wording, interruptions and unsupported commands require inspection. Matching words alone cannot prove that two videos are aligned.

Open **Service check** below the transcript to compare all readable services across both selected programs. Each row counts text cues and clears, the commands that remove text. A service can move to another PID. If a service is absent on B, check the selected program and recording interval before attributing the difference to encoding. Interrupted or ambiguous reads call for inspection. Consistent text can still arrive late or move on screen. Use **Prev** and **Next** to check its timing and placement.

A **Service check** covers the selected programs only. Check the playlist, other renditions and actual player rendering separately. The [command-line report](transport/CAPTION-DELIVERY.md) includes service counts and lists the checks outside its scope.

Open **Test Tapes → Closed captions & teletext** and choose a case.

| Test | What to expect |
| --- | --- |
| Clean A + B | Both decks show the same CC1, 708 S1 and pages 888 and 889. The two tapes contain identical bytes. |
| A + B · 500 ms delay | The report opens at 1.500 s, when both decks show FIRST FLASH. Step back to 1.000 s and only A has started. |
| MPTS · Missing pages on B | A uses program 101. B uses program 202. Both have CC1 and 708 S1. Only A has pages 888 and 889. **Service check** flags exactly those two pages. **Save caption MPTS .ts** saves the whole multiplex. |
| Damaged 708 | An intentional sequence gap interrupts B. Step forward to see it recover. This is a caption and packet test only. |

For a teletext interruption, choose **Teletext · Interrupted pages**. On page 888 the first words appear at 1.000 s on A and 1.500 s on B. Page 889 repeats a sound description. At 5.000 s the recording loses teletext on B. Both pages recover independently.

To make a local pack of ten synthetic TS files, run `node tests/ui/export-broadcast-signals.mjs broadcast-signals` with FFmpeg, FFprobe and Node installed. Supply a new directory. Open `START-HERE.txt` in the pack for the expected results. In addition to captions, the pack covers two AAC tracks versus one, constant mux rate with null packets, and top-field-first MPEG-2 with MP2 audio.

The reader supports GA94 caption data in MPEG-2 video, AVC and HEVC, a subset of CEA-708 and Level 1 Latin teletext text from up to four declared PIDs. Graphics, extended character sets, precise fonts and effects are outside this view. The displayed text stays in the current view and is excluded from automatic sharing and AI prompts. A separately generated transport report made with `--captions` contains readable text.

See the [caption delivery checks](transport/CAPTION-DELIVERY.md) for examples of preserving text through HLS segments and catching a missing service after a remux.

### Automatic explanations by topic

With **Auto-summary** on for the selected local writer, expand **Report → What changed?**. The writer first summarizes the comparison. It then works through measured topics one at a time. Each note appears with its source reading. Closing the breakdown pauses pending explanations. Reopen it to continue, or ask a question to give that request priority.

Topic notes use a fixed short prompt and the readings for that topic. The main summary still uses your selected writing instructions. Missing scores stay unavailable, and an unsuccessful reply leaves the readings intact. No automatic requests go to paired computers or external services. Live inputs and draft posts are excluded. Topic notes are temporary. **Save measurements** exports the readings alone.

### Inspect a limit crossing

Open **Graphs → Range & limits**, choose a metric, set the scene or in and out points, then enter one or both limits. Select a duration bar to jump to the start of a crossing. The five longest appear first. **Inspect** lists every crossing, including isolated readings. Only consecutive readings outside the same limit contribute time. Gaps break a run.

**Plots only** gives both traces more space while keeping the time display and scrub controls. Use **Controls** to return to the same limits and position.

**Window** shows the visible time span as you zoom. **Set in** and **Set out** choose the readings for analysis and export. Check **Selected** for the two endpoint times in seconds. Zoom and **Fit** leave those endpoints in place.

**Save range CSV** exports the primary measurement only. The line above the button names its deck, metric and unit, then shows the reading numbers, total rows and how many values are missing. Both endpoints are included. A selection needs at least one measured value and valid limits.

The file keeps the original one-based reading numbers. For example, readings 11 through 18 produce eight rows even if three values are blank. Divide `time_us` by 1,000,000 to compare a row with the displayed time in seconds. The waveform's lower sample appears in `bin_min`. The values and limits use the graph's unit. A blank limit leaves that side unrestricted.

Read `outside` as 1 for a value beyond a limit or 0 for one within the limits, including equality. Missing readings leave both `value` and `outside` blank. A measured zero stays zero.
