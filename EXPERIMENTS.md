# VideoBench · Encoding experiments

**Light, sound, context.** Compare two copies in the player or run a saved recipe from the command line. Local files stay on your device.

## Find a break in a program

Suppose two recordings start together. At four seconds, one cuts to color bars for two seconds. Comparing both at the same clock time would make the rest of the show look different. The useful question is **which picture in B goes with the one at 4 seconds in A?**

The AWS Media Blog article [Automatically compare two videos to find common content](https://aws.amazon.com/blogs/media/automatically-compare-two-videos-to-find-common-content/) describes a cloud implementation. It crops sampled pictures to the middle third to avoid station graphics and compares perceptual hashes over sliding windows. That design can monitor streams. For two local files, Perception Studio puts the comparison, both clocks and a visual check on one screen. FrameAlign uses its own matcher.

**With your own recordings**, [open VideoBench](https://ensomnia.net/lab/videobench/), put the original on A and the other recording on B. Analysis starts on load by default. If you turned it off, choose **Analyze**. In **Report**, use **Next gap**, then step to the next matched pair. Drag the wipe across a moving edge and compare the clocks. A gap is a place to look. Browser sampling or an uncertain match can also leave pictures unpaired.

**To reproduce a known break**, run these commands in an empty folder with FFmpeg, FFprobe, libx264 and the [FrameAlign CLI](https://github.com/groovybits/framealign) installed. The first two commands create the files you can drop on the decks. The last writes the native frame map.

```sh
ffmpeg -f lavfi -i testsrc2=d=10:s=480x270:r=24 -c:v libx264 -crf 18 program.mp4
ffmpeg -i program.mp4 -f lavfi -i smptebars=s=480x270:r=24:d=2 \
  -filter_complex "[0:v]split[first][last];[first]trim=end_frame=96,setpts=PTS-STARTPTS[a];[last]trim=start_frame=96,setpts=PTS-STARTPTS[b];[a][1:v][b]concat=n=3:v=1:a=0[v]" \
  -map "[v]" -c:v libx264 -crf 24 airing.mp4
framealign program.mp4 airing.mp4 -o report.json
```

**What to look for** · In our local run with FrameAlign 0.6.0, the picture at **4.000 s on A** matched **6.000 s on B**. The report paired all 240 program frames and left the 48 inserted frames on B unpaired. In the zero-based JSON map, the pairs jump from `[95, 95]` to `[96, 144]` in the first two columns. The browser preview can sample fewer pictures. These counts describe this example only.

## Share and collect ratings

Open **Ratings** after matching two local clips. Pick a category and tap a score. Wait for **Saved on this device**. Each tap is a vote. Undo and Clear ratings update the local history. On another preview, a vote follows both original frame times or stays in history without a new pair. The full file contents, deck order, analysis window and preparation settings identify the comparison.

The Mac app uses a local SQLite database. The browser uses IndexedDB in this site and browser profile. Clearing site data or closing a private session can lose local votes. An explicit TapeDeck save keeps a snapshot. Further votes do not rewrite the saved revision. A recorded vote from someone else is never counted as your own.

Open **Share & collect ratings** in **Ratings** or on an eligible browser tape. **Share mine** downloads a small ratings file to send with the same media. Have each reviewer analyze the same range and send back their file. **Collect ratings** adds replies and shows the mean and vote count for each category. Each reply set has a random ID for this comparison. Importing an updated reply replaces the previous set. It does not authenticate reviewers. Use **Export collection** to take all replies with you. Personal votes and the collection each hold up to 128 scores.

The ratings file contains an identifier derived from both clips, anonymous reply IDs, timestamps, categories and scores. It carries no filenames or pictures. Share it only with your chosen reviewers. No account or upload is required.

## Return to a saved pair

1. Analyze two local files and pause on a matched pair. You can rate it in **Ratings**. To remember a point on the full-file quality graph, run VMAF and select a metric and scored row.
2. Open **TapeDeck** and save the active comparison. In a browser, use a secure context and two complete, eligible recordings up to 256 MiB each. On Mac choose **Save local tape**. Use an active pair for this view. A two-encode tape keeps its separate run history.
3. Load the tape. In **Report**, drag the saved preview slider to inspect hash distance and mean squared error in the RGB preview. Each line uses its own scale. Gaps break the lines. Saved ratings belong to that revision and stay separate from new votes.
4. **View saved pair** seeks both sources and pauses. Decoder seeking can be approximate. **Analyze** returns to the saved pair only if both clocks and the pair map match. Changing the range or recording starts a fresh review.
5. **View saved graphs** opens the saved full-file measurement without rescoring. The scored row and the preview position can be different. A graph-only tape has no preview pair.

For a revision in the Rust library use the current TapeDeck source and [record the measured pair](https://github.com/groovybits/tapedeck/blob/main/docs/reviews.md). Tape.json may contain timing, scores, personal ratings and file fingerprints. Keep it private along with the recordings.

## What changed for the viewer?

Pick a short passage with a clear event, such as a hand closing a door. Compare the same moment in both copies.

* **Where** — Pause on the latch and move the wipe across its edge. Check whether lost texture stays in one region or follows the moving hand.
* **When** — Step through the closing motion, then play it with audio from each deck. Compare the click with the picture. A steady offset and a changing offset describe different problems.
* **Context** — Check coverage and nearby gaps. With a transport stream, record the program and timestamps before comparing packet errors or caption timing. A nearby discontinuity warrants a closer look before attributing a cause.
* **What was noticeable** — Record what you saw before revealing the settings. Use blind picture ratings for individual frames. Review motion and sound separately during playback. Keep the measurements and your observation together in the experiment notes.

## Try one change at a time

Can a smaller file keep the detail in a camera pan?

1. Pick a short clip with motion. Keep the original in A. Make a **Balanced** copy in B and save the MP4. Run VMAF on the completed files and check the number of matched pictures.
2. Make a second copy with **Smaller file**. Keep the picture size and source the same. Save both reports and compare file sizes. If the paired pictures differ, inspect the common moments before interpreting the scores.
3. Use the wipe and frame controls to check the same moving edge. Record what you see separately from the measurements. Keep the clips and cues in [TapeDeck](https://ensomnia.net/lab/videobench/#shelf). Save each A/B selection separately or keep a two-encode run together.
4. To repeat the test, [edit and export a recipe](#save-a-recipe-for-mac-or-cli). Record the encoder, version and settings with the results. Different encoders can produce different pictures at the same target rate.

## Keep both encodes in TapeDeck

Start with a master in A. Keep the original file. The player creates both copies before replacing B.

1. **Browser** · In **Record → Size, audio and two bitrates**, enter a target and a different **Second target (kb/s)**. For example, try 1,500 and 4,000. Leave the second field empty for one copy. The two copies use the same picture size and the lower rate goes into B1. Check the [duration of the copy](#plan-encodes-from-a-phone-or-browser) before recording. The player copies compatible AAC into both files without re-encoding it.
2. **Mac** · In **Record → Codec, color, timing and variants**, set up one variant, choose **Add** and edit the second. Use two settings such as CRF 22 and CRF 28. The player keeps your chosen order. On either platform, you can also start from the [two-rate test](#test-two-bitrates).
3. **Measure** · Analyze B1, switch the B selector to B2 and compare again. Check how many samples matched and how many were unpaired on each deck. You can save before comparing. The archive marks missing comparisons explicitly.
4. **Save** · Choose **TapeDeck → Save both encodes**. Give the browser tape a name or choose a private folder on Mac. Each save makes a new copy of the master and both outputs. **Save active only** keeps just the current A/B selection. Two manually loaded files in B do not establish an encoder recipe.
5. **Reopen** · Choose **Load** in the original browser profile or **Open local tape** on Mac. The reference start, both B starts, selected encode and analysis length return together. The Report tab shows the saved pair and unpaired counts. Compare again for a new interactive preview. Change one B start to clear just that result. Changing the reference start or length clears both. Save again to branch from the original.

The tape records target settings, output sizes, frame counts, versions and numeric preview evidence including both clocks, hash distances and RGB error. WebCodecs identifies the codec and player build. The Mac keeps the worker and FFmpeg versions with the recipe. Browser downloads and Mac tape folders are separate. Keep VMAF results and ratings separately. Reopening a tape never launches an encode or a quality pass.

**Reproduce** · Run `node tests/ui/experiment.cjs` with Playwright, Chrome and FFmpeg or follow the [Mac tape checks](desktop/macos/README.md#test-the-mac-tape-workflow). Both use generated clips.

## Compare blind

**Beta 14.2 development** · Which encode do you prefer before you see its settings? Make two copies together or open a [paired tape](#keep-both-encodes-in-tapedeck). Compare each with the same reference. A tape that already contains both reports is ready to review.

1. In **Ratings**, choose **Compare blind**. The ordinary decks and their filenames, rates and scores disappear behind an opaque monitor. The app randomly assigns the two encodes to X and Y. No extra encode or quality job starts.
2. Use **View X** and **View Y**. Select a grade from 1 (bad) to 5 (excellent) for each. A tie is valid. Add a note and choose **Save both ratings**. These are individual opinions. They cannot change FrameAlign pairs, VMAF or the measurement CSV.
3. **Repeat blind** draws a fresh random order at the same reference time. The order can be the same by chance. Use the arrows or slider to change the reference picture. A move discards any unfinished vote. Green indicates shared matches, orange indicates missing matches, and a white line marks a scene start you added. **Next shared picture** skips an unscored point without filling it in.
4. Choose **Reveal results** when finished. Each round shows the mapping, grades and note. **Save review & notes** exports a separate local JSON file with those votes, sample times, scene summaries, budget and measurements. Export before replacing a measurement, changing a cue, reopening a tape, starting over or closing the window. Switching between the same two measured encodes keeps the review in this window.

**What the numbers mean.** The two reports must identify the same reference timestamp in integer microseconds. Each copy then seeks to its own matched time. The monitor uses the local video decoder and shows still pictures. Its seek and display precision depend on the decoder. This is a personal picture review, without audio, continuous motion testing or a population mean opinion score.

Use **Mark scene start** at a reference picture to split the report for review. Each scene shows how many reference positions each encode covers out of all distinct reference positions observed in either run. Only positions with two matches enter the preview RGB mean squared error. Lower values indicate closer preview pixels. Unmatched positions and absent measurements never count as zero error.

**Confirm a proposed setting.** Run [two actual encodes](#test-two-bitrates) and compare both before checking a maximum overall file bitrate, preview RGB error or elapsed time on the reveal screen. An encoder target alone cannot confirm a bitrate. The measured file rate includes the container and any audio. Size, rate and runtime apply to the complete output. Browser time includes local decode and verification, while Mac time measures the FFmpeg job. Older runs can show unknown time. Use the same encoder and machine to compare runtimes. A limit checks measured work and never starts a new job.

The [clock tests](tests/quality/blind.mjs), [browser round trip](tests/ui/experiment.cjs) and [hidden Mac test](desktop/macos/tests/tapes/run.py) use generated media or synthetic reports. Run the first two from the repository root with `node tests/quality/blind.mjs` and `node tests/ui/experiment.cjs`. On macOS, pass a matching preview build to `python3 -B desktop/macos/tests/tapes/run.py /path/to/VideoBench.app`.

## Review a cut without changing the master

**Beta 14.3 development** · Open **Picture → Edit reference A** after comparing two clips or inspecting A. The first frame of a range is included. The out point is the first excluded picture. The last sampled picture supplies a boundary when its own end time is unknown.

1. Set **A in** and **A out** or choose a suggested range. Possible breaks, inserts and repeats are clues. Nothing is cut automatically. To check a possible gap in A, open **Review markers → Unpaired**. A hint appears for continuous B samples bracketed by matches across a comparable gap in A’s clock. Inspect both originals before using that material. B is never inserted automatically.
2. Choose **Keep**, **Remove** or **Split at in**. Review the draft and its duration. **Cancel** or moving either cue discards the draft. **Approve edit** applies just the operation shown. Select **Earlier** or **Later** to propose a new order. **Undo** restores the previous approved list.
3. **Play edit** previews the sampled pictures silently. **Save EDL CSV** keeps an edit decision list of approved intervals on the source and output clocks. The output uses up to 64 segments. Export before leaving this comparison. The list contains no media, file identity or filenames. Keep it with the exact original A.

### Render an approved list locally

Run this from the source checkout with Python 3, FFmpeg with libx264 and FFprobe installed.

```sh
python3 tools/render-edits.py master.mp4 --edl videobench-edits.csv cut.mov
```

The tool reads the local MP4 or MOV master in the approved order and creates a new H.264 MOV with 16-bit PCM when sound is present. It checks the output clocks and refuses an existing destination. Choose the original master yourself. The list cannot identify it. Rendering is a separate command in this preview.

This first renderer accepts continuous, zero-based progressive H.264, square pixels, 8-bit SDR 4:2:0, up to 2,073,600 pixels, constant frame rate up to 60 fps, two minutes and 512 MiB. One optional mono or stereo AAC or 16-bit PCM track must match the picture duration at 44.1 or 48 kHz. Each cut must land on exact picture and audio boundaries. High resolutions can reduce the segment limit. The renderer rejects approximate seeks, overview sampling, capture warnings, partial comparisons and clock changes that would shift a splice. A clean window with known edges can be used.

Run `node --test tests/quality/edit-plan.mjs` for the [source clock checks](tests/quality/edit-plan.mjs), `node tests/ui/scene-markers.cjs` for [approval, preview and undo](tests/ui/scene-markers.cjs), and `node tests/ui/edit-render.cjs` for [browser decisions through MOV output](tests/ui/edit-render.cjs). The [renderer checks](tests/quality/render-edits.py) accept the generated sound-a.mp4 fixture and also exercise invalid lists, rollback and overwrite protection.

## Check an export

Use **Report → Check export** after making two encodes together or reopening a paired tape. For picture evidence, compare both copies with A first. Choose wide (16∶9), vertical (9∶16) or square (1∶1). Optionally set a size limit and require audio or a separate caption track.

Read the two cards side by side. A shape warning means the file needs different framing. Checking a box cannot crop or re-encode it. Track presence cannot establish audible sound, caption timing or burned-in text. Play the file to review those. Preview RGB error uses positions that both comparisons matched. Missing measurements stay unknown.

Under **Prefer**, choose the smallest file, lowest preview error or shortest encode time. **Suggest a setting** runs a local comparison. Both copies must cover the same reference previews without capture warnings. Ties stay visible. If a time is missing, repeat the test on the same device before comparing speed. RGB error measures preview differences only. Check full-file VMAF and compare blind before making your choice.

In browser TapeDeck, check **Include the current readings** and **Save both encodes** to keep the goal, suggestion, measurements and a finished auto-summary with that revision. Expand **Notes at save time** to read them. The notes stay in this browser profile and are separate from exported reports, drafts and the current scores. This option resets after saving.

 Try a different bitrate under **Record** and measure again to confirm. Drafting adds that copy’s dimensions and size to your description. Each copy has its own text while this window is open.

Select B1 or B2 and review the file, text and target before checking approval. **Save video** saves those exact MP4 bytes. **Save review & text** creates a separate JSON file with the SHA-256 digest, measurements, warnings and text. Editing the choices or text clears approval. Closing discards the drafts. A local save remains available with warnings. No account is connected and nothing is posted.

The check reads two locally generated, unfragmented MP4s up to 64 MiB each. Test the [file reader](tests/quality/rendition-metadata.mjs) on generated fixtures and the [local checks](tests/quality/rendition.mjs) on incomplete measurements. The [browser test](tests/ui/experiment.cjs) verifies cancellation, separate drafts, approval changes and exact exported bytes.

## Test two bitrates

Load a local master into A and an encode into B. After analysis, choose **Report → Inspect picture difference**. This experiment works without a language model.

1. Choose **Inspect pair**. The report points to the largest mean squared RGB difference among paired preview samples. It shows the pair number, both source times, hash distance and unpaired counts. Check the picture before attributing a difference to compression. Scaling, color conversion or a mistaken pairing can change the same reading.
2. Set two increasing target bitrates from 1 to 20,000 kb/s. The starting values of 1,500 and 4,000 are example rates. Keep the source and interval fixed. A valid test requires at least three ordered pairs, a nonzero difference, reliable capture on both sides and separate local inputs. Warnings and approximate timing remain visible. A missing partner cannot contribute a quality reading.
3. Choose **Save with tape** to keep the clips, cues, measured pair and rates. This opens TapeDeck for confirmation. In the browser give the tape a name and choose **Save tape**. On Mac use **Save local tape**. Save before replacing B. Reopening shows the saved observation. Run Compare again to inspect the actual pictures. The tape stores a proposal, so changing its rates in the editor leaves the saved version intact.
4. Choose **Review in Record**. Check the source, rates and interval. **Record both → Replace B** runs the two encodes. Closing the dialog without that action keeps the current decks. Only a successful batch replaces B. Use the two **Save** buttons for individual MP4s, or select each copy on deck B and compare it with A.
5. Check coverage first. Look for the cited A time in both runs and compare the same reference pictures. If a picture is missing, leave the result open. Run VMAF separately on completed files if needed. The preview difference is measured at preview size and is not a VMAF score.

**Browser.** The trial uses WebCodecs from the start of the file within the [browser recording limits](#plan-encodes-from-a-phone-or-browser). Choose **Export Mac / CLI settings** for a selected interval. This saves a plain `videobench.sweep.v1` settings file without media, filenames, prompts or measurements.

**Mac and command line.** Use the same two-rate recipe with x264 fast, 8-bit 4:2:0, video only and source size. Start A and length use whole seconds. Leave the length blank to encode from the start cue to the end. The browser and x264 can give different results at the same target rate. Keep comparisons within one encoder. To use the exported settings on a trusted master from the checkout, run `tools/framealign-lab --config settings.json --out run-01 master.mp4`.

**Evidence.** The [generated example](tests/ui/experiment.cjs) drops one picture from a 48-picture control. It verifies the selected pair against the saved map, keeps the missing picture in the report, reopens the recipe and downloads both distinct outputs. The [numeric checks](tests/experiment.mjs) also exercise the actual CLI parser. The [Mac bridge test](tests/ui/mac-experiment.cjs) checks the requested interval and authorization boundary using a simulated host. For the paired development build, [rate both copies blind](#compare-blind).

## Plan encodes from a phone or browser

1. Open [VideoBench](https://ensomnia.net/lab/videobench/) and choose **Record**.
2. Choose a local reference in A. Try **Smaller file**, **Balanced** or **Fine detail**. The browser targets 1.5, 4 or 8 Mb/s respectively. Use **Size, audio and two bitrates** to change the target or set both output dimensions.
3. Choose **Record A → B** or **Replace B**. For one copy, choose **Save MP4** to keep it. With automatic analysis enabled, choose **View report** when the pair counts appear. Otherwise choose **Analyze**.

The progress bar stops short of 100% while the player checks the first picture. Playback stays paused. **Stop recording** cancels the job. If a completed file fails to open, [save it before closing Record](SUPPORT.md#recording-and-playback).

**Phone recordings.** Start with the original MOV in A. The browser applies 90°, 180° or 270° rotation before encoding. The saved picture is upright even when a player ignores rotation metadata. Auto fits a 4K portrait recording into 1080 × 1920. If the browser rejects that setting, it can try 720 × 1280. Explicit sizes stay fixed. The size and color profile appear when the copy is ready.

* Choose one completed, non-fragmented MOV or MP4 with H.264, a compatible HEVC base layer or ProRes 422. The phone decoder handles progressive, square-pixel BT.709 SDR and limited BT.2020 HLG, up to 3840 × 2160 in either orientation. Mirrors and custom angles require an upright export. Check for assumed color tags. When the player reports **Device-rendered SDR**, compare the colors with A. The device may render them differently. This fallback excludes HDR.
* The browser needs HTTPS or localhost and WebCodecs H.264 encoding. The input limit is 256 MiB. In the web player and [iPhone and iPad app](desktop/ios/README.md), a supported long MOV or MP4 stays intact on A. B gets the first 120 seconds or 3,600 pictures, whichever comes first. At 60 fps that covers one minute. Check the duration shown before recording. Use shorter clips for the original 1.0.0 source release, fragmented takes or a selected TS program.
* **Keep original audio when compatible (AAC)** is on by default. Turn it off under **Size, audio and two bitrates** for a silent copy. One continuous, unencrypted mono or stereo AAC-LC track with a supported clock can pass through. The video targets exclude audio. The file size includes it. Each result says whether it kept the sound. For MOV or MP4 sources, multiple tracks, unsupported timing or audio that would push the file over 64 MiB can result in a video-only copy. For a local MPEG-TS program in this source build, [check the audio selection and omissions](ANALYZERS.md#choose-a-transport-program) before you start. Check the status before sharing a recording.
* The output is an 8-bit H.264 MP4 up to 64 MiB. Custom dimensions must be even, between 16 and 1,920 pixels, with at most 2,073,600 pixels total. The target range is 1–20,000 kb/s. Lower the target or shorten the recording if the file grows too large.
* **Run VMAF** is a separate step. The [HLG signal diagnostic](NATIVE-VMAF.md#phone-recordings) uses the base layer and omits dynamic HDR metadata. A successful encode can still have too few distinct pictures to match. In that case the player withholds the score.

The [duration checks](tests/ui/record-trim.cjs) cover both limits and retention of the full original. The [playback checks](tests/ui/record-playback.cjs) cover the first picture, a failed preview and saving the completed file. Run `node tests/ui/quick-codec.cjs` to compare the original AAC packets and their timing with each browser copy. Run `node tests/ui/phone-encode.cjs` with Chrome, Playwright and FFmpeg to reproduce the [rotation, pixel, timing and color checks](tests/ui/phone-encode.cjs) on generated recordings. Use the `--webkit` option to run the same checks in WebKit. Run `node tests/ui/phone-export-webkit.cjs` for a [24-second portrait export](tests/ui/phone-export-webkit.cjs) through the player controls.

### Save a recipe for Mac or CLI

In **Record**, check **Export an FFmpeg recipe instead of encoding here**. Check the selected variant’s codec, pixel format, rate, audio and any frame rate or GOP settings above the controls. Edit one to six variants and choose **Export settings** to save `settings.json`. Leave both dimensions blank to keep the source size. A blank length runs to the end. You can prepare a recipe without opening media.

On Mac, choose **File → New Encoding Experiment…**, select a master and a new output folder, then use **Reuse Settings…** to open the exported file. From a shell, run `tools/framealign-lab --config settings.json --out first master.mp4`. Check that the target computer has the required encoders. For a local queue, **Encoder formats on this server** shows the formats advertised by the monitor host. Check [individual workers](tools/VARIANT-QUEUE.md) if their FFmpeg builds differ.

## First run on a Mac

1. Load a trusted, self-contained SDR MP4 or MOV with **Choose file** on reference A. Keep the master where it is. For a batch, start with A empty and select up to 12 sources from the experiment menu.
2. Choose **File → New Encoding Experiment…** and name a new local folder. Start with the two checked rows. Both use x264 medium with a maximum GOP of 48. Only the CRF changes, from 18 to 26.
3. Choose **Run Experiment**. Use **Start** and **Length** for a clip, or choose **To end**. Start at zero with **To end** for the full master. The same selection applies to every encode in the batch. Deck cue positions apply to player review only. Use **Open Report** for charts or **Show in Finder** for the files.
4. For review, load that source’s generated MP4s together in B. Set A to the experiment start and B to zero. Select the same length for review. Player preview limits are separate from the native experiment. Each B slot keeps its start time. Choose a slot, then compare. A clean, unchanged reference preview can be reused. B and every pair map are measured again.
5. Under **Ratings**, choose a test and rate the current pair 1–5. The ratings save on this device. Export a ratings CSV to keep a separate copy with the source. Start a fresh session per source and run. A label such as VB01 only identifies an encode within that folder. These individual observations do not establish a mean opinion score. Enable AAC on each encode you want to audition. Use the separate [sound controls](tests/ui/PLAYBACK-LAB.md) to review audio.
6. Choose **File → Repeat Encoding Experiment…** and select the earlier folder containing `results.json`. A single-source repeat uses the local master on A when available. For a batch, select the masters in the original order. Choose a fresh output folder, change one setting and run again. Follow **Changes from the saved run** in the new report.

## Command line

Install Python 3.11 or later, FFmpeg with libx264 (add libx265 for HEVC), FFV1, NUT and `-stats_mux_pre`, FFprobe and the standalone FrameAlign CLI. Use a trusted local installation. The Mac comparison player works without these tools. The experiment menu needs them. The helper runs the installed Rust command and keeps all FFmpeg options in the local encoder. No new filter options are needed.

```sh
python3 -IB tools/playback-fixtures.py controls --preset smoke
tools/framealign-lab --config tools/framealign-lab.example.json --out run-01 --dry-run controls/master.mp4
tools/framealign-lab --config tools/framealign-lab.example.json --out run-01 controls/master.mp4
tools/framealign-lab --from-run run-01 --out reproduction controls/master.mp4
```

Use multiple local paths after the options for batch comparisons. Set `--framealign /path/to/framealign` to choose an installed build explicitly. Inspect `results.json` to verify the version. For encoding alone, use `python3 -IB tools/encode-variants.py master.mp4 new-folder --seconds 8 --variant 18:medium:48 --variant 26:medium:48`.

The [settings example](tools/framealign-lab.example.json) accepts up to six variants per source. Choose a CRF or target bitrate per variant, a speed preset from ultrafast through veryslow and optionally a maximum GOP between 1 and 600. The default is H.264 at 8-bit 4:2:0. Audio is off by default. The encoder performs no HDR tone mapping. No URL or shell options are accepted in the configuration. Jobs run sequentially. The batch runner checks free space, bounds output growth and declines existing folders. Keep incomplete runs separate. A successful run ends with a new results.json.

## Select a clip or a full master

Start and length use whole seconds relative to the first displayed video picture. A picture at the end boundary belongs to the next interval. Keeping the source clock preserves real timing gaps. An explicit constant frame rate can fill a gap by holding a picture. If a start falls between frames, the first selected picture sets the encode clock to zero.

| Selection | Settings in the recipe | Mac controls |
| --- | --- | --- |
| First eight seconds | `"seconds": 8` | Start 0, Length 8 |
| Twelve seconds from 1 minute in | `"start_seconds": 60, "seconds": 12` | Start 60, Length 12 |
| Last part from 1 minute in | `"start_seconds": 60, "seconds": "end"` | Start 60, To end |
| Full master | `"seconds": "end"` | Start 0, To end |

Save the chosen fields alongside `schema` and `variants` in a copy of the example recipe. Existing recipes without `start_seconds` start at zero. For encoding alone, the corresponding options are `--start-seconds 60 --seconds end`.

**Scope.** The current standalone matcher accepts up to 100,000 selected pictures per file. A dry run reads the chosen interval and checks that limit before encoding. An empty or oversized selection stops the batch. An interval extending beyond the last frame uses the available pictures. Long decodes, encodes and matches have a one-hour timeout per operation. The separate [VMAF profile](NATIVE-VMAF.md) still applies to whole supported short files.

**What gets measured.** Offset runs send the selected reference pictures to FrameAlign through a lossless FFV1 pipe. This avoids writing a second master. Unsupported lossless formats stop the run. The manifest records the requested start, the first selected offset in microseconds (`source.window_start_us`) and the relative picture timestamps. The batch reuses source clock measurements only when the file digest, interval and decoder options match. Each new run measures afresh. The report records the reference command when used. A change to start or length leaves the comparison deltas blank.

## Scale, change frame rate and add audio

Choose **Size, FPS & Audio** in the Mac experiment editor. Each row controls one encode. In a terminal, save the following as `delivery.json`. Use a local SDR master with sound.

```json
{
  "schema": "videobench.sweep.v1",
  "seconds": 8,
  "variants": [
    {"crf": 22, "preset": "fast", "audio_kbps": 128},
    {"crf": 22, "preset": "fast", "width": 1280, "height": 720, "audio_kbps": 128},
    {"crf": 22, "preset": "fast", "width": 1280, "height": 720, "fps": "30000/1001", "audio_kbps": 128}
  ]
}
```

```sh
tools/framealign-lab --config delivery.json --out first --dry-run master.mp4
tools/framealign-lab --config delivery.json --out first master.mp4
tools/framealign-lab --from-run first --out repeated master.mp4
```

* **Size.** Omit both dimensions to keep the original. For a Lanczos resize, choose a width of 16–3840 and a height of 16–2160. Match the chroma requirements below. Compare the master and measured output dimensions in the report.
* **Clock.** Omit `fps` for the original presentation times. For a constant output rate, use a string from `24000/1001`, `24`, `25`, `30000/1001`, `30`, `50`, `60000/1001` or `60`. FFmpeg drops or repeats pictures. This can change coverage or leave zero matches. B minus A is the net change in count. Inspect both timelines for individual changes. An explicit rate cannot reveal every gap in the original.
* **Sound.** Omit `audio_kbps` for silence or request AAC at 96, 128, 160, 192, 256 or 320 kb/s. This uses the first audio track and the selected video interval. The runner checks for overlapping sound. AAC packet timestamps may include encoder priming. Measured track duration and rate describe the export. Frame matching still uses video only.

To encode without running the comparison, try `python3 -IB tools/encode-variants.py master.mp4 delivery --variant 22:fast:48:0:libx264:yuv420p:1280x720:30000/1001:128`. Leave a field empty for the default and omit unused trailing fields.

## Choose a codec and pixel format

Select **H.264** or **HEVC** per row. To compare the same bitrate at two codecs, save this as `codecs.json` and use `tools/framealign-lab --config codecs.json --out codecs-01 master.mp4`. Add `--dry-run` to check the installed encoders, formats and input dimensions before creating the folder.

```json
{
  "schema": "videobench.sweep.v1",
  "seconds": 8,
  "variants": [
    {"codec": "libx264", "pixel_format": "yuv420p", "bitrate_kbps": 1400, "preset": "fast"},
    {"codec": "libx265", "pixel_format": "yuv420p", "bitrate_kbps": 1400, "preset": "fast"}
  ]
}
```

| Chroma | 8-bit | 10-bit | Source dimensions |
| --- | --- | --- | --- |
| 4:2:0 | `yuv420p` | `yuv420p10le` | Even width and height |
| 4:2:2 | `yuv422p` | `yuv422p10le` | Even width |
| 4:4:4 | `yuv444p` | `yuv444p10le` | Encoder limits apply |

The runner reads back the output with FFprobe and stops on a codec or format substitution. The manifest records the encoder, the measured codec and the pixel format. For encoding alone, use `--variant 22:fast:48:0:libx265:yuv422p10le` or `--variant 22:fast:::libx265:yuv422p10le` for automatic GOP and B-frame limits.

To reproduce the [12-format example](tests/quality/encoder_formats.py), run `python3 -IB tests/quality/encoder_formats.py` with both encoders and all six formats installed. It creates a one-second synthetic master and prints JSON with the output formats, timestamp check, accepted pair counts and warnings. Temporary movies are discarded. This example checks format delivery and timing only.

A higher output bit depth cannot restore lost source detail. CRF and preset names describe individual encoders. Equal values across codecs do not imply equal quality or compute cost. Check file size and coverage alongside the results. Player decoding depends on your device. The [native VMAF input profile](NATIVE-VMAF.md) remains separate.

## Compare quality and bitrate settings

Use **CRF** for a quality setting or **Target kb/s** for a requested average video bitrate. Select one per encode. For example, compare an existing CRF encode against two delivery budgets.

```json
{
  "schema": "videobench.sweep.v1",
  "start_seconds": 1,
  "seconds": "end",
  "variants": [
    {"crf": 22, "preset": "medium"},
    {"bitrate_kbps": 800, "preset": "medium"},
    {"bitrate_kbps": 1600, "preset": "medium"}
  ]
}
```

Save as `rates.json` and run `tools/framealign-lab --config rates.json --out rates-01 master.mp4`. For encoding alone use `--variant 22:medium --variant 800k:medium --variant 1600k:medium`. Existing CRF recipes remain valid. CRF accepts integer values from 0 to 51. Target bitrate accepts whole numbers from 1 to 1,000,000 kb/s. The encoder can reject values unsuitable for a particular format.

The target uses single-pass average bitrate control. File size and duration give the actual file rate in decimal kb/s, including any audio and MP4 overhead. A short sample may miss the target by a wide margin. Compare file size and visible changes on the same paired pictures.

## Compare B-frame settings

Set **B-frames** on each Mac row or add `max_b_frames` to each variant in the JSON. **Auto** leaves the choice to the encoder preset and preserves older recipes. **0** turns B-frames off. Values 1–16 cap the number of consecutive B-frames. The encoder can choose fewer. To isolate the setting, keep the other values the same.

```json
{
  "schema": "videobench.sweep.v1",
  "seconds": 3,
  "variants": [
    {"crf": 22, "preset": "medium", "max_gop": 48, "max_b_frames": 0},
    {"crf": 22, "preset": "medium", "max_gop": 48, "max_b_frames": 3}
  ]
}
```

Save this as `bframes.json`. Run `tools/framealign-lab --config bframes.json --out bframes-run master.mp4`. Compare file size, paired pictures, and signal changes in the report. The CSV and HTML show the requested limits. To see the actual picture types, run `ffprobe -v error -select_streams v:0 -show_entries frame=pict_type -of csv=p=0` followed by the path of each generated movie.

For encodes alone, use `tools/encode-variants.py master.mp4 clips --variant 22:medium:48:0 --variant 22:medium:48:3`. Leave the GOP field empty as in `22:medium::0` to leave GOP selection to the preset.

## Repeat a saved experiment

The Mac menu and CLI produce a local run folder. To make a comparison from the command line, pass the earlier folder to `--from-run`. Supply the masters again in their original order. A renamed file with identical bytes is fine. A changed master or unfinished run stops the job before encoding. No media paths are read from the old report.

To change a setting, copy the recipe, edit the copy and choose a new output folder. This example changes only the first CRF.

```sh
python3 -c 'import json; p=json.load(open("run-01/settings.json")); p["variants"][0]["crf"]=22; print(json.dumps(p))' > changed.json
tools/framealign-lab --from-run run-01 --config changed.json --out run-02 controls/master.mp4
```

Open `run-02/results.html` and follow **Changes from the saved run** to `comparison.csv`. Each row compares the same source and variant slot, for example S01/VB01, in the two runs. Reordering recipes changes what the slots mean. The JSON includes the earlier settings, a SHA-256 digest of the earlier results file and the comparison rows.

* Changes are new minus previous. A negative byte change means a smaller encode.
* Signal changes appear only when both runs have pairs and the same frame indices and timestamps on both decks. A partial comparison still covers only its accepted pairs. Equal counts alone are insufficient.
* New slots and changed windows have no deltas. Zero matches, a different frame population, or an older report without the population digest leave signal changes blank. Keep both run folders for inspection.

The Mac repeat command uses the same `--from-run` runner. It takes a snapshot of the selected results file when you open the folder. To reuse a recipe on unrelated footage, choose **File → New Encoding Experiment… → Reuse Settings…** and open `settings.json`. Each run encodes and measures afresh.

## How to read a run

* **results.html** compares encoded bytes, encoder time, reference coverage and luma change. The CSV and JSON carry per-deck coverage, color differences, clocks, warnings and content digests. Coverages in those files are fractions from 0 to 1.
* **S01/manifest.json** identifies the first input in the selected order, its SHA-256 digest, measured clocks and encoder settings. S02 is the second input. Paths and master media stay out of reports. Each folder still contains the actual generated clips. Treat it as private.
* **encode_argv** in each variant manifest and **align_argv** in the results record the command arguments. `{master}` and `{variant}` stand for the local files, and executable names omit installation paths. The runner never executes stored commands.
* **S01/VB01-pairs.json** is the standalone FrameAlign report for the first variant. Inspect the coordinates before comparing quality. The batch uses `--sadd --duration N` with default tracking. This differs from the regional research benchmark.
* **Δ Y, Cb, Cr** average absolute differences over the 64 cells of each matched thumbnail. Smaller values indicate less change at that scale. They do not measure subjective quality. Unpaired pictures are absent from these averages. Zero matches produce blanks. This experiment makes no VMAF claim.

### A repeatable test

The 32-picture moving control and flat control have different jobs. In one local run the moving example gave 32/32 at both settings. The flat example yielded zero accepted pairs and blank signal scores. Inspect both. An automatic ranker must never reward an empty or incomplete comparison. Sizes and timing depend on the encoder and machine.

```sh
python3 -IB tests/quality/test_encode_variants.py
FRAMEALIGN_BIN=framealign python3 -IB tests/quality/test_framealign_lab.py
python3 -IB tests/ui/test-playback-fixtures.py
node tests/ui/reference-cache.cjs
node tests/ui/ratings.cjs
node tests/ui/space-resume.cjs
```

See the [release plan](RELEASE.md#beta-3-to-stable) for quality metrics, blind review and future constrained searches.

### Mac and command-line parity

On a Mac with the experiment tools installed, use this focused check from the repository root. It makes a temporary 48-picture clip, selects the last 24 pictures, compares the Mac job with a separate CLI process and exercises changed files and incomplete runs without opening a picker.

```sh
scratch=$(mktemp -d)
xcrun swiftc -parse-as-library -framework AppKit desktop/macos/Sources/Experiment.swift \
  desktop/macos/tests/experiment/Smoke.swift -o "$scratch/videobench-experiment-smoke"
"$scratch/videobench-experiment-smoke" --headless
```
