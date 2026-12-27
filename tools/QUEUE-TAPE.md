# Reopen an encoding run in TapeDeck

Start with a [recorded transport program](../INSTALL.md#test-a-recorded-program-on-two-workers) or a [variant queue](VARIANT-QUEUE.md) named `run`. After all jobs have finished, export into a new local folder outside the queue. Use the Python 3.10+ tools from one checkout. Run the commands from its root.

```sh
receipt=$(python3 -IB tools/queue-tape.py export run take-01) &&
  PIN=$(printf '%s' "$receipt" | python3 -c 'import json, sys; print(json.load(sys.stdin)["sha256"])') &&
  printf 'PIN=%s\n' "$PIN" &&
  python3 -IB tools/queue-tape.py verify take-01 --sha256 "$PIN"
```

Keep the printed `PIN=…` line separately. Paste it into a new terminal to set the variable again. It identifies the exact `Queue.json` from export and binds the master, saved sweep and all encodes. Supply this value as `--sha256 "$PIN"` when verifying or opening a restored copy. Without the pin you trust the folder's own index.

Open the complete folder to switch encodes and save a batch review. For library storage, [import the export](#open-in-native-tapedeck) and [reopen a verified pair](#reopen-a-verified-comparison).

## Switch encodes in the browser

1. In VideoBench, choose **TapeDeck**. If you kept the export digest separately, expand **Check a worker export** and paste it before opening the folder. Without it, the browser checks consistency against the selected index only.
2. Choose **Open folder…** and select `take-01`. If your browser lacks a folder picker, choose **Select files…** and select all the files together. Use the complete export including `Queue.json`. The browser checks the recipe, cues, master and each encode before replacing the decks. The limit is 256 MiB per recording.
3. Select an encode on deck B and press **Analyze**. Switch back to a measured slot to reopen its comparison and position in this session. **Report → TapeDeck** shows the selected variant, settings and worker attempts. Changing the source or analysis settings invalidates affected results.

Opening the export runs no new encodes and writes nothing to your library. Use the native importer below for an archived revision with a tape ID and review history.

## Open on Mac

Choose **File → Open Local Tape** and select `take-01`. The app verifies the complete export against its local index and opens a new window. Switch encodes on deck B. The old window keeps its current decks. Use the CLI with `--sha256 "$PIN"` before opening a restored folder if you have the separate export digest.

To create a folder with only the master and third encode, choose its ID from the list returned by verify and create a new pair.

```sh
python3 -IB tools/queue-tape.py open take-01 VB03 review-03 --sha256 "$PIN"
```

Open `review-03` using the same Mac menu. The existing `groovy-tape/1` reader opens a single A/B pair at a time. A starts at the recipe's original offset and B starts at zero. The stored length follows the recipe. Compare the decks to compute fresh measurements. The export carries no invented matches or quality scores.

## Resume a batch review

On the web or Mac, open the **complete** worker export and compare one or more encodes. Stop at a pair or an unpaired picture you want to inspect again.

1. Choose **TapeDeck → Save review**. Wait for **Review saved** before closing the window.
2. Reopen the same export on the same device, using the same app or browser profile and site. The player checks the recordings again. **Report → TapeDeck** shows saved counts and the last position for each measured encode. Deck B returns to the selected encode. The wipe, cue points and length come back too.
3. Choose **Analyze** to decode the pictures again. The player returns to your place only if the cues, sample timestamps and pair indices still agree. A real gap remains unpaired. Check a different section by changing a cue. Save again to replace the local review with the current settings and applicable results.
4. **TapeDeck → Remove saved review** removes this batch’s saved notes. The export and your open comparison stay intact.

A review keeps numeric preview timestamps, matched indices, hash distances, mean squared errors, capture flags and the last 24 save entries. It uses the original scan and picture settings. Each measured variant can also keep its own full-file VMAF scores, graphs and personal ratings. Switch B in **Report** to see the saved results for that encode. A missing score means no result was saved for that slot. A changed file or mismatched score cannot supply a verified result. The review contains no recordings or AI text. It lives in local browser storage or Mac Application Support, separate from the export. Clearing site data can remove browser reviews. Use the native library below to keep portable revisions. A local batch review can hold up to 9 MiB. If a large graph prevents saving the batch, keep a separate copy of each measured pair. A Mac tape manifest can hold up to 4 MiB.

## Keep a portable copy

The bundle stores the master as `A.mp4`, VB01 as `B.mp4`, then `VB02.mp4` and so on. It includes the original declarative `sweep.json`, Mac `Tape.json` and a `Queue.json` index with recording digests, worker manifest digests, attempts and encoder readbacks. It leaves out the queue database, worker names, commands and scratch files. Keep the original worker manifests separately if you need their full timing tables. A selected pair contains just the two clips, its Mac manifest and the one selected recipe.

## Open in native TapeDeck

Install [TapeDeck 1.1.0](../INSTALL.md#optional-offline-tapedeck-storage) and put it on PATH. Use the `PIN` from export. Give the whole export folder to the importer. This uses the same private library as the installation guide. The experiment has its own ID, separate from any archived TS.

```sh
STUDIO=$(cd .. && pwd -P)
imported=$(tapedeck import-queue "$STUDIO/library" "Evening color test" ./take-01 "$PIN") &&
  TAPE_ID=$(printf '%s' "$imported" | python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])') &&
  printf 'TAPE_ID=%s\n' "$TAPE_ID"
```

To preview the tape, run `tapedeck serve "$STUDIO/library"` and open [the local viewer](http://127.0.0.1:8787/). Select the tape and switch variants. The master keeps its original start time. Each encode starts at the beginning of the excerpt. The library retains the sweep, recording hashes, available worker readbacks and cues. Keep the raw export and worker logs if you need additional detail. Press Control-C to stop the viewer.

## Reopen a verified comparison

Keep the printed `TAPE_ID=…` line. After a restart, return to the source folder, run `export PATH="$PWD/../tapedeck-cli/bin:$PATH"` for the installation above and paste the line to select the same experiment. Choose a variant from the tape, for example `VB02` for the second encode. Use a fresh output directory each time.

```sh
STUDIO=$(cd .. && pwd -P)
tapedeck verify "$STUDIO/library" "$TAPE_ID" &&
  tapedeck open "$STUDIO/library" "$TAPE_ID" VB02 ./pair-02
```

In browser VideoBench choose **TapeDeck**, clear any worker export digest and use **Open folder…** to select `pair-02`. Alternatively use **Select files…** (**Select four files…** in 0.3.0) for both recordings, `Tape.json` and `Review.json` together. The browser checks the files and restores the cues. Open **Report → TapeDeck** for the recipe and available measurements. The pair reader accepts MP4, MOV and WebM up to 256 MiB per file. Keep the tape ID separately so you can identify the intended revision.

To add a measurement, open the pair on the Mac, run a comparison and use **TapeDeck → Save local tape…** to save the measured A/B folder as `measured-02`. Record it against the same variant.

```sh
tapedeck record "$STUDIO/library" "$TAPE_ID" VB02 ./measured-02
```

Keep the new ID. Repeat `open` with that ID and a new destination to include the latest numeric preview and history. The previous tape remains available. See [what survives a review](https://github.com/groovybits/tapedeck/blob/suite-v1.1.0/docs/reviews.md) and [private MinIO or S3 backups](https://github.com/groovybits/tapedeck/blob/suite-v1.1.0/docs/native-storage.md).

## Reopen a selected transport program in the browser

Choose a local TS recording, select a program on the deck and use **TapeDeck → Save tape**. For two generated encodes, choose whether to keep the active report or both sets of measurements. The private browser shelf records the deck’s program number and video PID. Changing the graph selection leaves this choice alone.

A new browser tape keeps the original transport file and the selected program together. Older tapes labeled **Selected video only** keep the isolated video stream. Save the original multiplex separately if you need other programs, audio or the original packet measurements. When you load the tape, VideoBench checks the saved bytes and program tables before replacing your decks. If automatic transport analysis is off, use **Scan** in **MPEG-TS**.

The preview download includes the program and video PID. Sample times refer to playback in the preview. The local shelf keeps separate source and playback fingerprints and cannot verify a discarded original. This feature does not add transport clocks, full-file VMAF or support for portable TS review folders.

## Open an earlier result

In a build with TapeDeck review history, list the measurements saved for one encode. Use the newest tape ID as `TAPE_ID`. Set `REVIEW_ID` to the full `review_id` of the entry you want.

```sh
tapedeck reviews "$STUDIO/library" "$TAPE_ID" VB02
tapedeck open "$STUDIO/library" "$TAPE_ID" VB02 ./earlier --review "$REVIEW_ID"
```

Open the four files together. The browser shows the selected review and its position in this encode’s history. On Mac, **Open Local Tape** checks the selected review and shows its position when the files open. Sample counts and capture warnings belong to that measurement. Comparing again starts a new measurement. Reopening an older measurement leaves the newer one intact.

Expand the TapeDeck entry in the report and choose **Review** for the selected encode when a recipe is available. Check the original time range and settings. Opening the recipe leaves both decks alone. Confirm to replace B after the new copy finishes. Save your current comparison first.

The Mac app can send the selected recipe to its local encoder. The browser can reuse the size and target bitrate of a simple whole-file H.264 encode. WebCodecs can choose a different encoder and preset. For an excerpt, CRF target or other FFmpeg options, export the settings and use the Mac or command line.

To run the same encode settings again, use [TapeDeck recipe export](https://github.com/groovybits/tapedeck#rerun-a-recipe) with a new folder. Keep `Source.json` with the rerun. When a single original variant is exported, the fresh sweep starts at VB01.

## Reopen saved audio

Use matching 1.1.0 versions of VideoBench and TapeDeck for this workflow.

1. Put two related, finished MP4 or MOV recordings with sound on A and B. Let the comparison run. If the browser asks you to tap to measure audio, use that button in **Report**. It starts the missing scans without repeating the picture comparison.
2. Wait for **Audio measured · A + B** and at least one matched preview pair. Open **TapeDeck** and save the active pair. A tape only includes readings that were available when you saved it.
3. Reopen the tape. In **Report → TapeDeck**, expand **Inspect saved audio readings** to check the level range and RMS for each channel. If only one deck had a reading, only that deck has a chart.

Relative drift starts at zero in the first reliable window. A blank interval means there was no reliable timing estimate there. A partial preview may have levels without drift. Browser audio times are approximate. The saved charts contain level summaries and timing estimates. They do not contain raw audio samples. Keep the recordings to listen again.

## Keep a full-file VMAF measurement with a pair

1. Load two finished local files in A and B. Run **VMAF** and wait for confirmation that both files match. **Analyze** is optional. It adds a separate preview, which can cover just an excerpt. VMAF always scores the full files.
2. In **TapeDeck** choose **Save tape** or **Save active only**. On Mac use **File → Save Local Tape** for a portable folder. A score-only tape has no preview. A measured preview can also have zero matches. For a two-encode run, choose **Save both encodes** to keep each variant’s measured VMAF, graph and personal ratings together. For a complete worker export, choose **Save review**. Reopen and switch B to check each saved score in **Report**. The figures are historical. A new comparison or score run uses the current files and settings. Live sources, selected TS programs, proxies and imported reports do not qualify.
3. To move one variant from a reopened two-encode tape into the command-line library, select it and choose **Save active only**. Record the exported pair against that variant ID. Repeat for the other encode using the newest tape ID. On a browser shelf row marked **Saved VMAF**, choose **Tape.json ↓**. Put the download in a fresh folder with copies of the original files named as shown, for example `A.mov` and `B.mp4`. Keep the original extensions. Use MP4, MOV or WebM for this transfer. Follow the `tapedeck record` and `open` steps above for the selected variant.
4. In **Report → TapeDeck**, compare the full-file counts, target, signal and scored means separately from the preview. The saved details show software and model versions. Choose **View saved graphs** to explore the scored pairs and download CSV without running VMAF again. Earlier tapes that contain only means still show those means. HLG code values are diagnostic only.

Keep the JSON private. It contains the ordered file fingerprints, score summary, measured graph values and any preview measurements. It excludes the recordings and raw VMAF report. Browser storage is local to the site and may disappear when a private window closes. If the browser refuses to store file objects, the shelf can retry once with up to 64 MiB of combined recording bytes. Storage quotas still apply.

## Compare two saved reviews

Open the first saved A/B comparison. In **Report**, expand the TapeDeck heading.

* **Browser** — Choose **Pin for comparison**, then use **TapeDeck** to load a second saved comparison or a verified TapeDeck review export. Expand its heading. The left column is the pinned summary. **Unpin review**, **Clear** or reloading the tab releases it. The pin keeps numbers and labels in memory, without holding the first video open.
* **Mac** — Choose **Compare with tape…** and select a second saved A/B folder. VideoBench checks the files, then puts its summary on the right. The current pair and graphs stay open. **Close comparison** removes the second column.

Check the reference and the time windows first. Different windows can change preview coverage. The two columns can have different selected pairs. Each hash distance refers to the selected pair in that column. Unpaired counts include unresolved previews. Capture and clock gaps describe sampling and timing problems. A missing score is blank or shown as a dash. VMAF uses only the scored pairs from a separate full-file pass.

Recipe rows appear when a TapeDeck export includes the settings. Queue batches and two-encode runs use their own results views. On the Mac, use the original TS when you want to change programs.

Use **View saved gap** to return to an unpaired preview on A or B. The saved position applies only to the matching preview map and excerpt. A likely pair means that the surrounding pictures look similar enough to make the exact match uncertain. These pictures remain unscored. The saved VMAF position is independent.

## Check a replay

Expand **Output details** under the finished Quick copy. A timing warning opens the details automatically. The browser shows five checks for the local copy. The native H.264 encoder records eight rows that distinguish requested options, applied options and observed output. A command can establish the CRF setting. A finished file alone cannot reliably tell you which CRF the encoder used.

For a command-line run, read the FrameAlign lab JSON or HTML report. For a queued job, use `tools/variant-queue.py status --verify` with your queue arguments. Verify the output before relying on its receipt. In a one-second H.264 test the Mac, CLI and worker matched on all 24 decoded pictures and timestamps. This check covers that preset and excerpt.

## Reopen picture and transport graphs

1. Compare two local files, open **Graphs** and choose **B · Contrast**. Move to a pair, open **TapeDeck** and save the tape. After reopening it, expand **Saved picture** in **Report**. Switch decks to inspect the original sample times. Gaps interrupt the curve.
2. For a transport test, choose **Test Signals** and load the multiplex. Choose the playback program on each deck. Let the packet scan finish and save. The saved packet charts cover 96 sections of the original recording. Move through the sections to see video share, mux errors and peak PCR spacing. If the Mac kept the selected audio, a third plot shows its packet share on a separate scale. The scale measures traffic in the original stream. Use the Audio charts for loudness. Empty sections have no reading.
3. Browser storage keeps the chosen video from a multiplex. Scanning that copy cannot recover the other programs. Keep the original to change services. On Mac, a saved TS remux carries the packet chart in its folder. A converted preview does not support this save. Keep the original for a fresh scan or a new save with packet measurements.

The browser shelf keeps TS selections locally. Its TS copies do not transfer through **Tape.json**. For a Mac remux or a regular measured MP4 pair, use [TapeDeck review history](https://github.com/groovybits/tapedeck/blob/main/docs/reviews.md) to open a specific revision. The full manifest is limited to 4 MiB.

## Reproduce the check

With FFmpeg, FFprobe and libx264 installed, run `python3 -IB tests/queue/tape.py`. On a Mac with Swift installed, add `--native` to check both folders with the app's actual tape reader. This uses temporary generated clips.

To check historical folder import, use the corresponding TapeDeck CLI with `reviews` support. Run `TAPEDECK=/path/to/tapedeck node tests/ui/review-history.cjs`. The browser test records two generated previews, reopens both and checks that a mismatched selection leaves the current view intact.

Run `node tests/ui/variant-tapes.cjs` in Chromium to check two generated encodes, separate scores and ratings, a missing score, a clean profile, a second save and a changed recording. Run `TAPEDECK=/path/to/tapedeck node tests/ui/review-vmaf.cjs` with a CLI that supports full-file reviews. Repeat with `VIDEOBENCH_WEBKIT=1` for narrow WebKit. The test reopens scores with and without a one-second preview and checks that imported scores, altered files and renamed proxies cannot take its place. On Mac, run `sh tests/scaled/check.sh --direct` from `desktop/macos` to verify direct 1080p scoring and an intentional gap.

Set `TAPEDECK=/path/to/tapedeck` and run `node tests/ui/tape-audio.cjs` to check a browser export, Rust review and reloaded charts. Repeat with `VIDEOBENCH_WEBKIT=1` for narrow WebKit.
