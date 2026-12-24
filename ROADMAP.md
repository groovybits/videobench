# Perception Studio · Release roadmap

**Stable 0.2.0 · [Release](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0)** · [FrameAlign 0.3.0-beta.10](https://github.com/groovybits/framealign/tree/suite-v0.2.0) and [FFmpeg PHAlign 0.2.0-beta.10](https://github.com/groovybits/ffmpeg-phalign/tree/suite-v0.2.0). The numbered betas are complete. The stable release carries forward the RC1 engine and report formats.

[Release manifest](suite.json) · [Release checks](RELEASE.md#beta-3-to-stable) · [Run an experiment](EXPERIMENTS.md) · [Test clips](tests/ui/PLAYBACK-LAB.md) · [Labs roadmap](https://ensomnia.net/lab/roadmap/)

**Light, sound, context.** By [Ensomnia Labs](https://ensomnia.net/lab/) · The lab that never sleeps.

### 0.3 · One working studio

**VideoBench 0.2.1 · [What changed](CHANGELOG.md#videobench-021)** Keep the stable suite available while everyday workflows come together on main. The steps below are work items for one coordinated release.

1. **Make the controls tell you what happened.** Carry the Perception Studio identity through VideoBench and TapeDeck. Follow a moving edge or a spoken word from normal playback to frame steps, audio timing and transport evidence. Show enabled, busy, completed, unavailable and retry states on web, Mac and local installs. Keep the result when a control changes nothing.
2. **GSI 🇺🇸.** Start with [one-tap TinyBERT](ANALYZERS.md#search-a-report-on-your-phone) for local report search with WebGPU and WebAssembly fallback. The Mac app and [iOS development target](desktop/ios/README.md) share the Apple model bridge. The iOS build still needs verification. An iPhone browser can run TinyBERT independently of Apple Intelligence. For other devices, try the [private Ollama pairing service](tools/PAIRED-NOTES.md) with an installed model. The public page must never scan a network for models. Separate the [measurement guide](ANALYZERS.md) from optional model help. Show which model ran and what it saw. Check visible fallback, cold startup, cancellation and restart. Connect advice to a measured observation and offer an editable experiment. Require the operator to start jobs. Evaluate small local models against the same cases, including cases where the evidence is insufficient.
3. **MPEG-TS analyzer.** [Follow report findings](ANALYZERS.md#follow-a-finding) for an SPTS or a selected MPTS service from the program and PID map to timing, continuity faults, captions and cues. Correlate packet positions with pictures and sound where timestamps permit. Distinguish live arrival timing from file timing. Verify a known fault and a clean recording.
4. **TapeDeck content management.** Catalog masters, variants, tracks, recipes, reports and history under durable identifiers. Find a tape, reopen both the exact inputs and the result, then start a new experiment. Keep local storage simple. Use [resumable TapeDeck saves](https://github.com/groovybits/hls-video-gallery/tree/5d5502bcd3da72421af2b5e81b6f07f78334ed3d/tools/tape-archive) with MinIO. Connect [verified queue exports](tools/QUEUE-TAPE.md) to the library. Verify checksums, interrupted transfers, access boundaries and recovery against isolated test storage.
5. **Distributed encoding.** The [command-line queue](tools/VARIANT-QUEUE.md) supports two local container workers, one job per variant. Next, show progress, retries, cancellation and failures inside VideoBench. Use expiring job leases and verified outputs so a worker restart cannot create duplicate published renditions. Run requested VMAF only on finished files. Cloud fleet management is separate.

**0.3 is ready when** a fresh install can ingest a recording, find a packet issue, queue four variants on two workers, lose one worker mid-job, finish without duplicate outputs and reopen every verified result in the same tape after restart. Run the workflow with and without a model. Keep the fixed alignment tests as regression checks.

### 0.4 · Trust the pairs

Improve FrameAlign and the FFmpeg filter together on representative frame-rate conversions, field order, low motion, repeated pictures and real gaps. Separate a confident pair, a known missing picture and an ambiguous or untested interval. Stop searching when there is too little evidence or the time budget runs out. Explain why the matcher stopped.

**0.4 is ready when** both engines agree on the same inputs and settings, retain known good pairs and add no wrong or duplicate pairs on the fixed comparisons. Report recoverable misses, correct abstentions, unresolved cases and time spent separately. Publish the denominator and results for each condition. Keep rare and speculative cases outside this milestone.

### 0.5 · Prepare the public release

Make first run, installation, updates, recovery, accessibility, privacy, licenses and support clear across the website, desktop and containers. Rehearse a clean install and an upgrade that keep tapes intact. Verify published builds and documentation against the same revision. Start free. Explore the lowest-friction iOS route using the existing player and local file workflows. Decide whether a native app is practical before committing to a store submission. Leave room for optional paid capabilities later.

**0.5 is ready when** a new user can complete an example, compare a personal recording, understand the limits of the report and recover saved work using only the public instructions. Record the supported mobile path and any outstanding store requirements.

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

GSI 🇺🇸 helps choose checks and explain evidence inside the bench. The bench uses local rules, a small optional packet classifier and, where available, an installed language model to prioritize measured observations. Use [Inspect gap pictures](ANALYZERS.md#inspect-gap-pictures) to review the unpaired previews and their verified boundaries. An installed image-capable browser model can suggest a visual check on request. The metrics and comparisons work without a model.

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

**13.1 · Analyzers** · [Select optional measurements](ANALYZERS.md), inspect program PIDs, review ten-second thumbnails and try local GSI 🇺🇸 hints. Test bounded command-line feed samples. Keep offline scoring separate from live work.

**13.2 · Scene review** · [Inspect cuts, flashes, brief changes, repeats and possible breaks](ANALYZERS.md#review-markers). Keep unpaired samples on their own clock. Save the marker evidence and available partner times as CSV. The generated controls exercise short sampled sequences. No automatic cuts or changes to matching.

**13.3 · GSI 🇺🇸 reports and experiments** · Inspect the largest paired preview difference with its sample coverage. Change the suggested rates, review before encoding and reopen the test from a tape. The initial proposal uses a fixed rule. The cause remains uncertain until you check the pictures and test a change.

**13.4 · Start with the decks** · The idle Report shows which source is loaded and offers the next action. For a multiplex, jump to the video selector for the missing deck. Choose **TapeDeck** to reopen a saved test. [Run the deck checks](tests/ui/deck-guide.cjs) and [compare two programs](tests/ui/ts-video.cjs) using generated clips.

**Release check** · Load, eject and replace a source, choose each program independently and compare the intended pictures. Review an unpaired picture without adding it to the score. Open the evidence behind a proposed test and approve the settings before encoding.

## Beta 14 · Saved experiments and exports

**14.1 · Keep both results in TapeDeck** · [Development build and checks](EXPERIMENTS.md#keep-both-encodes-in-tapedeck). Save a master and two encodes with their settings, sizes, versions, measurements and unpaired counts. Reopen either copy at its saved start, then save a new tape without overwriting the original.

**14.2 · Compare blind** · [Rate two encodes](EXPERIMENTS.md#compare-blind) at shared reference positions. Randomize X and Y, repeat a round, reveal the identities and save individual votes and notes. Review scene coverage and preview error separately from whole-file size, rate and runtime. Check a proposed setting against the measured result and leave missing evidence unknown.

**14.3 · Reversible edits** · [Review ranges on the reference clock](EXPERIMENTS.md#review-a-cut-without-changing-the-master). Check repeats, candidate breaks and possible coverage of gaps by another tape. Keep, remove or reorder with approval and undo. Preview silently, export the decision list and render supported local originals with aligned sound using the CLI.

**14.4 · Local renditions** · [Check two finished copies](EXPERIMENTS.md#check-an-export) for framing, size, audio, separate caption tracks, preview error and coverage. GSI 🇺🇸 uses local rules to suggest settings and draft text from measured facts. Review and approve the chosen MP4 and text before saving locally. Future posting requires approval of the exact media, text, account and audience.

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

The 0.3, 0.4 and 0.5 milestones above set the priorities. The [store checklist](STORE-READINESS.md) supports the iOS decision in 0.5. Native distribution on other stores, full playout and managed cloud capacity remain later options.

### Optional local model research

Compare Rust Candle on CPU and Metal with browser WebGPU and WebAssembly. Verify Intel, NVIDIA CUDA and mobile acceleration on supported systems before offering them. Check any suggested settings against measured outcomes on separate material. A model can explain an observation or propose a test. It cannot authorize commands, change a match map or substitute a score.

### One media library for broadcast and streaming

The goal is one media management system for recording, scheduling, playback and playout. A producer should be able to use the same tape, cues, captions, quality evidence and schedule for an on-air channel and an internet stream. These are planned extensions after the first stable release.

1. **Record and schedule.** Turn an ingest window into a tape with original clocks, service identifiers and a recording log. Build a rundown with cue points, time zones, repeats, conflicts, missing assets and fallback media. Rehearse playback before scheduled playout. Keep an as-run log and record the output for comparison.
2. **Package TS as HLS.** Map each service to its own presentation. Group synchronized renditions of the same content in a multivariant playlist. Reuse compatible encodes or create a ladder. Align segment boundaries and retain supported languages, captions, color metadata and ad cues. Follow [Apple’s HLS authoring specification](https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html) and [HLS variant rules](https://www.rfc-editor.org/rfc/rfc8216.html#section-6.2.4).
3. **Build broadcast outputs.** Select an HLS rendition and its associated tracks for a single-program TS, or multiplex several services into an MPTS. Recreate program tables, PIDs, timestamps, PCR and bitrate pacing. Map supported SCTE-35 and timed metadata in each direction. Retain unmapped data with the source and report any omissions. Validate A/V sync, captions, cues, discontinuities and picture coverage on a round trip. Preserve the source for exact restoration.
4. **Rehearse live delivery and cloud operation.** Start with file conversion, then test bounded live pipelines in both directions with reconnects, overload and failover. Measure sustained speed, latency and clock drift for each profile before claiming real-time support. VMAF stays offline. Reuse the local and S3 archives, with AWS as the first cloud deployment target. Keep storage, processing and public distribution separately controlled.

### AWS cloud encoding

Keep encoding local by default. After the optional S3 archive works, add a separate, opt-in AWS execution mode for large experiments. An S3 save alone must never launch an encoder.

1. **Review the job.** Select approved inputs and a TapeDeck recipe. Show the region, expected compute, transfer and storage costs, worker cap, time limit and budget before asking to run it.
2. **Run the ladder in parallel.** Queue one job per rendition and launch a temporary fleet of Amazon EC2 workers. Pin the suite, encoder and model versions. Give each worker access only to its job’s inputs and output location. Start with whole-file encodes. Consider splitting one rendition only after verifying joins, clocks, captions, audio and keyframes.
3. **Collect the evidence.** Return the output, actual settings, bytes, elapsed time, cost and checksums to the original experiment. Compare the same reference times. Run VMAF only on completed files when requested. Missing or failed results stay unscored.
4. **Stop cleanly.** Bound retries and avoid duplicate outputs. Stop scheduling at the budget threshold. On cancellation or timeout, preserve finished work and terminate remaining workers. After completion, scale the fleet to zero and report ongoing storage charges.

**Acceptance check** · Compare a local and cloud recipe, interrupt one worker and resume only the missing work. Reopen the verified results from TapeDeck. Check that completion, cancellation and timeout all leave zero running workers and that no other experiment’s media is accessible.

Keep edge-case recovery research and new matching methods on separate branches after MVP. Explore a full multitrack editor after the first release. Measure cold and repeat bandwidth before a Bunny CDN trial for public player assets. Test cache invalidation, rollback and cost separately from the local media workflow. Keep production automatic switching and any upstream FFmpeg submission subject to their own engineering review.
