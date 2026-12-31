# Install Perception Studio

**[Open VideoBench](https://ensomnia.net/lab/videobench/)** and choose **Test Tapes → Quick test card → Run reel**. Expect 23 matched pairs and one gap. Local comparisons run on your device.

[Official downloads](https://ensomnia.net/lab/downloads/) · [Compare features by device](PLAYER.md#what-can-i-do-on-this-device) · [Check a camera and microphone](PLAYER.md#compare-a-camera-recording) · [Troubleshooting](SUPPORT.md)

**Which version will I get?** Check the [release channels](ROADMAP.md#available-now) for the latest recorded versions. The [web player](#install-the-web-app) shows **1.9.0** beside VideoBench. The [direct Mac installer](#install-videobench-on-a-mac) is **1.9.0 (37.0)**. The [source release](#run-from-source) and [container](#run-the-player-in-a-container) use **1.9.0**. Internal TestFlight offers **1.9.0 (70)** on [iPhone and iPad](#get-the-iphone-or-ipad-app) and [Mac Catalyst](#test-the-mac-app-with-testflight).

TestFlight build 70 does not include Candle. Apple Intelligence [summarizes eligible file reports](PLAYER.md#read-the-report-and-ask-a-question) automatically when ready and selected. Turn off **Auto-summary** in **Report** for the session. Request live summaries manually. In the browser, summaries start off. To enable them, select a local writer in **LLM AI 🧠** and turn on **Auto-summary**. In your iPhone browser, you can also use **Writing Tools** manually on selected report text.

## Install the web app

Open [VideoBench](https://ensomnia.net/lab/videobench/) directly on the device. You can start immediately or add a shortcut.

| Device | How to open it again |
| --- | --- |
| Windows | In Chrome, use the install icon in the address bar when offered. In Edge, look under **Apps** for **Install this site as an app**. Otherwise bookmark the player with **Ctrl+D**. |
| Android | In Chrome, open the menu and choose **Add to Home screen**. Choose **Install** or **Create shortcut** if offered. A bookmark also works. |
| iPhone or iPad | In Safari, choose **Share → Add to Home Screen**, or bookmark the player. |
| Mac or Linux | Open the link in a supported browser. Bookmark it or use your browser’s install option if offered. |

These shortcuts open the web player. Keep your original files and use the same browser profile to find saved tapes. For a separate local installation, see the [source archive](#run-from-source) or [Linux container](#run-the-player-in-a-container).

## Get the iPhone or iPad app

The public App Store release is pending. Check [App Store status](https://ensomnia.net/lab/downloads/#apple-store) for the official link when available. In the meantime, [open the web player](https://ensomnia.net/lab/videobench/) without an invitation.

Invited internal testers on iOS or iPadOS 18 or later can open their invitation in TestFlight, accept it and choose **Install** or **Update**. Confirm **Perception Studio 1.9.0 (70)** in TestFlight before following the [beta instructions](desktop/ios/README.md#test-190-70). [Try a phone recording](desktop/ios/README.md#compare-a-recording).

## Test the Mac app with TestFlight

On macOS 15 or later, invited internal testers can open **TestFlight → Perception Studio → Install** or **Update**. Confirm **1.9.0 (70)** before following the [beta instructions](desktop/ios/README.md#test-190-70). The Mac Catalyst beta has its own tape library. Keep your originals and the [full desktop app](#install-videobench-on-a-mac) for live tuners and native FFmpeg jobs.

Try a short MOV or MP4 with mono or stereo AAC-LC audio. Open **ENC**, encode A to B, save both decks in **TapeDeck** and quit. Reopen the tape and check **Audio** for readings from both decks before pressing Play. In **Report**, try **Save CSV** and check the saved file. [Troubleshoot audio](SUPPORT.md#mac-beta-audio).

## Install VideoBench on a Mac

1. Download the [VideoBench 1.9.0 disk image · 62.9 MB](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58.dmg) and its [SHA-256 checksum](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58.dmg.sha256). The signed and notarized DMG contains build **37.0**, player **b8f56a58**, for Intel and Apple silicon Macs running macOS 14 or later.
2. To verify the download, keep both files together with their original names. In Terminal, run the following command from that folder. Look for `OK`. If verification fails, download both files again before installing.

   ```sh
   shasum -a 256 -c VideoBench-macOS-1.9.0-b8f56a58.dmg.sha256
   ```

   The disk image is 62,875,287 bytes. Its SHA-256 is `3622f7a9106703f8772b12273edad4eed90b5a54646da58ce3a655aca13b53d8`.

3. Quit any earlier version. Keep a backup of the old app and [your tape folders](#upgrade-the-player-and-reopen-an-experiment). Open the DMG and drag **VideoBench** to the **Applications** folder in the window. When copying finishes, eject the disk and open **VideoBench** from Applications. The menu bar says **Perception Studio**.
4. Run the test card above. You can compare supported local clips without installing command-line tools. For [quick encoding](desktop/macos/README.md#make-a-quick-copy), install Homebrew FFmpeg, FFprobe and Python 3. [Native VMAF](desktop/macos/README.md#matched-vmaf) needs additional tools and a model.

[Choose local Candle files](desktop/macos/README.md#local-candle-answers), [record a camera take](desktop/macos/README.md#record-a-camera-take) or [compare two feeds](desktop/macos/README.md#compare-two-captures).

If Chrome says **Blocked by your organization**, ask your administrator to review the download policy for ensomnia.net. You can also use [VideoBench in your browser](https://ensomnia.net/lab/videobench/) if permitted. The installer requires no separate certificate or security exception.

<a id="run-the-110-source-release"></a>

## Run from source

Download the [VideoBench source ZIP](https://github.com/groovybits/videobench/releases/download/suite-v1.9.0/VideoBench-1.9.0.zip) and unpack it. With Python 3.11 or newer, open a terminal in the extracted `videobench` folder. On macOS or Linux, run `./start`. On Windows, run `py -3 tools/serve.py --open`. Keep the terminal open while using the player and press Ctrl+C to stop.

Keep the files from one [numbered suite release](https://github.com/groovybits/videobench/releases) together. Run the commands below from the extracted folder. Each tool keeps its own version. This command lists the versions and revisions selected by [suite.json](suite.json) for that release.

```sh
python3 -IB tools/suite.py --list
```

To try a local MPEG-TS recording in the browser, load it into A and choose the program and video PID if prompted. If **Listen A** appears, choose an AAC track by language and PID. Press **Play A**, then choose **A** under **Speaker**.

For compatible progressive H.264 video, open **ENC** to make an MP4 with one time-aligned AAC-LC track. The speaker choice is separate. If **Audio to keep** appears, choose the track for the copy and check which tracks will be omitted. Select **Encode A → B** or **Replace B**. Keep the original for [transport analysis](ANALYZERS.md#choose-a-transport-program). For written answers, see [browser model setup](ANALYZERS.md#other-model-options) or [local Ollama](ANALYZERS.md#use-ollama). For a second check on a short completed recording, [run native regional recovery](RELEASE.md#recover-pairs-in-completed-files).

The player and the Mac app use the same interface. TapeDeck keeps recordings and experiments. FrameAlign matches pictures and reports gaps. FFmpeg PHAlign sends corresponding pictures to filters. Use the [upgrade and restore steps](#upgrade-the-player-and-reopen-an-experiment) if you already have saved tapes.

## Run the player in a container

The [release Compose file](compose.registry.yaml) selects the `ghcr.io/groovybits/videobench:1.9.0` image for Linux AMD64 and ARM64. Start Docker with Compose or use Podman with a Compose provider. For Podman, substitute `podman compose` and see the [rootless volume options](HOME.md).

```sh
docker compose -f compose.registry.yaml up -d
```

Open [127.0.0.1:8080](http://127.0.0.1:8080/). The default runs the player on this computer with one active job. Stop it with `docker compose -f compose.registry.yaml down`.

To try later development changes, use `ghcr.io/groovybits/videobench:edge` in a separate copy of the Compose file. The [container workflow](.github/workflows/container.yml) updates `edge` on qualifying changes to the main branch. Keep the numbered image for reproducible runs.

### Capture a live sample

Run this separate job for a five-second recording. Enter an authorized, unencrypted SRT caller address at the hidden prompt. Use a trusted network. Use a fresh output name each time.

```sh
mkdir -p recordings
export GVB_UID=$(id -u) GVB_GID=$(id -g)
docker compose -f compose.live.yaml build
docker compose -f compose.live.yaml run --rm live srt --connect --seconds 5 --output /work/example.ts
```

Load `recordings/example.ts` on either deck. Use [UDP or RTP](tools/transport-iat/README.md) for arrival timing, or see the [SRT, HLS and RTSP inputs](tools/live-sample/README.md). Run VMAF on finished recordings only.

## Test a recorded program on two workers

Use a private local copy of the source on macOS or Linux with Python 3.11+, SQLite, FFprobe and FFmpeg with libx264 and `-stats_mux_pre`. Keep the master, queue and export off shared drives and out of version control.

To work without a model, container or live feed, run `python3 -B tools/serve.py --port 8081` in a second terminal from the same source folder and open [the local player](http://127.0.0.1:8081/videobench/).

Use a finished recording at `recordings/example.ts`. To practice without a feed, generate a five-second multiplex with two silent H.264 programs instead.

```sh
mkdir -p recordings
ffmpeg -nostdin -v error -n -f lavfi -i color=blue:s=320x180:r=24:d=5 \
  -f lavfi -i testsrc2=s=640x360:r=24:d=5 -map 0:v -map 1:v \
  -c:v libx264 -pix_fmt yuv420p -g 24 -streamid 0:256 -streamid 1:512 \
  -program program_num=101:st=0 -program program_num=202:st=1 recordings/example.ts
```

In VideoBench, [choose a program](ANALYZERS.md#choose-a-transport-program) and inspect **MPEG-TS**. Keep the original TS, any receiver report and your notes on the program, video PID, packet and picture time. The generated sample has no receiver timing. Check the video `id` under the matching `program_id` before copying it.

```sh
ffprobe -v error -f mpegts -show_entries program=program_id:program_stream=id,codec_type,codec_name \
  -of json recordings/example.ts
```

The moving pattern is program 202, video PID 512 (`0x200`). For your own progressive SDR H.264 recording, substitute the confirmed video PID. The workers need a self-contained MP4 or MOV. Copy the selected video into a new MP4 without re-encoding and check that it decodes.

```sh
ffmpeg -nostdin -v error -n -xerror -f mpegts -i recordings/example.ts \
  -map '0:i:0x200' -c:v copy -an recordings/master.mp4
ffmpeg -nostdin -v error -xerror -i recordings/master.mp4 -map 0:v:0 -f null -
```

If either command reports errors or the expected picture is missing, keep the recording for packet analysis and use a clean capture for this test. Check the picture time on the MP4. The recipe counts from the first displayed picture, which can differ from the start of the receiver clock. The MP4 carries no audio or transport evidence.

Save this as `recordings/sweep.json`. It compares four quality settings from second 1 up to second 4. To investigate a different picture, adjust the whole-second start and length to include it.

```json
{
  "schema": "videobench.sweep.v1",
  "start_seconds": 1,
  "seconds": 3,
  "variants": [
    {"crf": 18, "preset": "fast"},
    {"crf": 22, "preset": "fast"},
    {"crf": 26, "preset": "fast"},
    {"crf": 30, "preset": "fast"}
  ]
}
```

Initialize the queue once. The command creates a new folder called `run`.

```sh
python3 -IB tools/variant-queue.py init run recordings/master.mp4 recordings/sweep.json
```

To watch progress, stop the second terminal’s server with Control-C. Run `python3 -B tools/serve.py --variant-queue run --port 8081`, reload [the local player](http://127.0.0.1:8081/videobench/) and choose **Workers**. Only use this monitor on a trusted computer. Anyone with access can cancel or retry jobs.

Start both workers in the first terminal.

```sh
python3 -IB tools/variant-queue.py worker run --name first &
python3 -IB tools/variant-queue.py worker run --name second &
wait
python3 -IB tools/variant-queue.py status run --verify
```

After an interruption, repeat just the worker and status commands on the same queue. [Retry failed or cancelled jobs](tools/VARIANT-QUEUE.md#inspect-and-recover) before starting workers again. Look for `"verified":true` and four finished jobs. [Export the run and reopen it in TapeDeck](tools/QUEUE-TAPE.md). For this sample, check A starts at 1 second, B at 0 and the length is 3 seconds. Keep the TS and receiver evidence separately. The experiment uses the MP4 as its master.

## Optional offline TapeDeck storage

### Choose where to keep a tape

* **Browser.** In [VideoBench](https://ensomnia.net/lab/videobench/), load a local file on A or B. Open **TapeDeck**, enter a name and choose **Save tape**. This creates a copy in the browser’s storage for this site. Return to **TapeDeck → My tapes → Load** in the same profile on the same device. **Report ↓** downloads measurements only. Keep separate copies of the original files and any encodes.
* **iPhone and iPad app.** Use **TapeDeck → Save tape** and [reopen it in the same app](desktop/ios/README.md#opening-a-saved-tape). The browser has a separate library. Deleting the app can remove its tapes.
* **Mac TestFlight app.** In Perception Studio, open **TapeDeck**, name the tape and choose **Save tape**. Reopen it with **Load** in the [same app](desktop/ios/README.md#opening-a-saved-tape). Keep your originals. The desktop download and the browser each have their own storage.
* **Mac desktop download (.dmg).** Load local files and choose **TapeDeck → Save local tape…**. Choose or create a private destination and select **Save Copies**. Keep the entire new folder containing `Tape.json`. Choose **TapeDeck → Open local tape…** to reopen it. For a two-encode run, **Save both encodes…** keeps both versions and **Save active only…** keeps the current selection.
* **Command-line library.** Use the Rust tool below for a private folder you can search, verify and copy to MinIO or S3. Add the original recordings or [import a worker export](tools/QUEUE-TAPE.md#open-in-native-tapedeck). The tool does not automatically read the browser shelf or watch Mac tape folders.

To inspect an export in the browser, choose **TapeDeck → Open folder…** or **Select files…**. Select the complete export with the recordings and `Tape.json`. A worker batch also needs `Queue.json` and `sweep.json`. A pair exported by the Rust tool includes `Review.json`. Opening the export loads the decks. **Save review** for a batch remembers your place and measurements on this device. Keep the export to reopen the recordings.

### Create a Rust library

Install [TapeDeck 1.1.0](https://github.com/groovybits/tapedeck/tree/b595cff11278b29c318427f9d753b1d0e817e211) with a current Rust toolchain on macOS or Linux. The first build needs internet access. The commands below use the TapeDeck revision pinned by this release and a new local install directory. The manifest key for the library is `gallery`.

```sh
rev=$(python3 -c 'import json; print(json.load(open("suite.json"))["components"]["gallery"]["revision"])')
cargo install --locked --git https://github.com/groovybits/tapedeck.git --rev "$rev" --root ../tapedeck-cli tapedeck
export PATH="$PWD/../tapedeck-cli/bin:$PATH"
tapedeck --version
```

To archive the original sample, choose a private library folder outside the checkout. TapeDeck rejects paths containing `..`, so the example resolves the parent directory first. TapeDeck copies the recording and prints its tape ID. Keep the ID and your original.

```sh
STUDIO=$(cd .. && pwd -P)
tapedeck add "$STUDIO/library" "Test capture" recordings/example.ts
tapedeck serve "$STUDIO/library"
```

Open [the local library](http://127.0.0.1:8787/) and press Control-C in the terminal when finished. Playback depends on browser codec support. For packet analysis open the original TS in VideoBench. To save encodes and measurements together, [import an experiment](tools/QUEUE-TAPE.md#open-in-native-tapedeck).

### Back up one tape to private MinIO or S3

Local storage works without a cloud account. The player has no bucket sign-in or automatic upload. The Rust CLI transfers one library revision at a time. Saving an encode on the browser shelf or in a Mac folder does not put it in that library.

For a two-encode experiment, [save both encodes](tools/QUEUE-TAPE.md#keep-a-full-file-vmaf-measurement-with-a-pair), then switch B and check each saved score and rating in **Report**. Use **Save active only** to prepare a measured pair for each variant. Add the original files to the library in the same order and use `tapedeck record` for each pair. Keep the **new** tape ID printed after the last recording step. Earlier IDs still refer to their original revisions.

1. For a new local test service, follow [the isolated MinIO setup](https://github.com/groovybits/tapedeck/blob/b595cff11278b29c318427f9d753b1d0e817e211/docs/native-storage.md#optional-development-minio) from the **TapeDeck** checkout. Its default S3 API is `http://127.0.0.1:19070`. Keep the new volume separate from any existing archive. Skip this step if you already have a private S3 endpoint.
2. Create a private bucket and dedicated client account with your storage administrator’s tools. Follow [the destination settings](https://github.com/groovybits/tapedeck/blob/b595cff11278b29c318427f9d753b1d0e817e211/docs/native-storage.md#configure-the-destination) to supply the endpoint, bucket, region and client credentials to the CLI. Keep keys out of the player, tape folders and shell commands.
3. In the terminal where you set `STUDIO`, set `TAPE_ID` to the 64-character `id` printed by `add` or `tapedeck list "$STUDIO/library"`. Keep that ID and the chosen prefix (`studio/experiments` below). Save a copy, restore into a separate library and verify it before relying on the backup.

```sh
tapedeck save "$STUDIO/library" "$TAPE_ID" studio/experiments
tapedeck restore "$STUDIO/restored" "$TAPE_ID" studio/experiments
tapedeck verify "$STUDIO/restored" "$TAPE_ID"
```

Use `tapedeck open "$STUDIO/restored" "$TAPE_ID" VB01 "$STUDIO/check-01"` to inspect the restored pair in VideoBench. Repeat for VB02 in another new folder if you saved a second encode. Check the file labels, coverage, VMAF graph and ratings against the original review. Scores remain absent for encodes that were never measured.

If `tapedeck --help` lists **check-store** and **backup**, you can check the prefix with a small marker first. The backup command then copies the chosen revision to storage, restores it into a new local directory and verifies the copy. Use a destination that does not exist.

```sh
tapedeck check-store studio/experiments
tapedeck backup "$STUDIO/library" "$TAPE_ID" studio/experiments "$STUDIO/verified-copy"
```

For a reviewed program and its encodes, save both the source and queue tapes. Export each outlet decision and keep the link folders and IDs separately. After restoring the tapes and importing the decisions, run `source-check` for each rendition. The [program recovery guide](https://github.com/groovybits/tapedeck/blob/b595cff11278b29c318427f9d753b1d0e817e211/docs/recover-program.md) covers the commands. Packet evidence stays with the original program.

## Upgrade the player and reopen an experiment

Browser tapes belong to the browser profile and the exact address you used. Bookmark it. Switching from `127.0.0.1` to `localhost`, changing ports or using another profile opens a different shelf. Keep your original files and exported reports outside the browser. Clearing site data can erase tapes.

1. Finish any active work. For a [two-encode experiment](EXPERIMENTS.md#keep-both-encodes-in-tapedeck), choose **TapeDeck → Save both encodes**. Check the shelf shows both results. Note the selected B, start times and pair counts. Close the player.
2. In the same Compose folder, leave the current `compose.registry.yaml` and `.env` in place. Save the new release’s [registry file](compose.registry.yaml) as `compose.next.yaml`. Keep the current image locally. Pull the replacement before switching.

```sh
docker compose -f compose.next.yaml pull videobench &&
  docker compose -f compose.next.yaml up -d videobench
```

3. Reopen the bookmark in the same profile. Check the version on the player, choose **TapeDeck → Load** and switch between B1 and B2. The selected B, starts and saved pair counts should match your notes before you compare again.

To go back, close the player and run this command in the original folder. Repeat step 3 with the original tape.

```sh
docker compose -f compose.registry.yaml up -d videobench
```

This restores the player version. It cannot recover deleted browser data. If the shelf looks empty, check the address and profile before changing anything.

For a Mac folder tape, retain the entire folder outside the app bundle. Quit the app and keep your previous app or installer. Open the new build, choose **TapeDeck**, open the saved folder and verify both outputs and cues. To roll back, quit and launch the previous app. A browser shelf and a tape folder are separate stores.

### Check what came back

| Where you saved | What to verify after reopening |
| --- | --- |
| Browser TapeDeck | Keep the same browser profile, scheme, host and port. Check the saved cue and both encodes. [Analysis length](PLAYER.md#choose-a-start-for-each-deck) reopens in seconds, even if you entered timecode. Compare the votes saved with the tape against the current ratings. |
| Mac folder | Open a copy of the entire tape folder. Check both recordings and the saved analysis before moving the original. |
| TapeDeck library | Restore the IDs you backed up into a new library. Run `tapedeck verify` for each revision. Reopen a report and compare the recording, recipe and ratings with the originals. |

Keep the original library until you have verified the restore. A browser bookmark alone cannot move a tape to another computer. Export your recordings and ratings separately before changing browser profiles or clearing site data.

### Reproduce the recovery check

The [upgrade test](tests/ui/upgrade.cjs) generates two silent clips and two encodes, saves both reports and swaps the player at the same local address. It verifies the selected encode, start times, report contents and media hashes through an upgrade and rollback. It uses a temporary browser profile and discards its own fixtures when finished.

Use Node, Playwright, a Chrome build with H.264 support, FFmpeg with libx264, Python 3 and unzip. Set `CHROME_PATH` if Chrome is outside Playwright. Download [the 0.9.0 source ZIP](https://github.com/groovybits/videobench/releases/download/suite-v0.9.0/VideoBench-0.9.0.zip) or [the 0.8.0 release ZIP](https://github.com/groovybits/videobench/releases/download/suite-v0.8.0/VideoBench-0.8.0.zip) into a separate directory. Run the command for your archive. The test identifies the release by its published SHA-256 before unpacking.

```sh
node tests/ui/upgrade.cjs /path/to/VideoBench-0.9.0.zip
node tests/ui/upgrade.cjs /path/to/VideoBench-0.8.0.zip
```

## Build the Mac app

For the exact **1.9.0 (37.0)** source, get the [Mac source ZIP](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58-source.zip) and [its checksum](https://ensomnia.net/lab/downloads/VideoBench-macOS-1.9.0-b8f56a58-source.zip.sha256). Run `shasum -a 256 -c VideoBench-macOS-1.9.0-b8f56a58-source.zip.sha256` in the download folder. After verification, extract the ZIP and work in the `videobench` directory. Use the Mac build instructions in that archive. The Mac archive includes the standalone build number and notice checks. Its release-day notes refer to earlier downloads.

These steps produce a local development build. To install the notarized release, use the [Mac download](#install-videobench-on-a-mac).

On macOS 14 or later, install Apple Command Line Tools with Swift, Python 3.12+, CMake, pkg-config and Rust 1.74+. Download the two pinned source archives in the [Mac build instructions](desktop/macos/README.md#build-from-a-checkout-or-source-archive) before building. For the Mac 1.9.0 archive only, run `export VIDEOBENCH_REVISION=b8f56a585c5e5c778a0323e640b97a67e1dc915a` in the same Terminal window before building. For a different checkout, use its own revision.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
python3 desktop/macos/build.py
python3 desktop/macos/scripts/package-app.py
open desktop/macos/build/VideoBench.app
```

The locally signed universal app and `VideoBench-macOS.zip` are in `desktop/macos/build/`. Keep the locally signed ZIP private. To encode locally, install Homebrew FFmpeg with the required encoders. [Check the delivery options](ENCODER-PLAN.md#delivery-editor) before loading a new copy into B.

## Add command-line analysis

The [Homebrew tap](https://github.com/groovybits/homebrew-ensomnia) installs the macOS command-line pair.

```sh
brew tap groovybits/ensomnia
brew install groovybits/ensomnia/framealign groovybits/ensomnia/ffmpeg-phalign
framealign --help
ffmpeg-phalign -hide_banner -h filter=framealign
```

FrameAlign reports matched pictures and gaps using ordinary FFmpeg and FFprobe for input. The separate `ffmpeg-phalign` executable sends aligned pictures through FFmpeg filters and leaves stock FFmpeg in place.

For Rust projects, use the component versions printed by `tools/suite.py --list` with Cargo. [framealign](https://crates.io/crates/framealign) supplies the library and CLI. [ffmpeg-phalign](https://crates.io/crates/ffmpeg-phalign) builds filter graphs in Rust. Running those graphs requires the patched FFmpeg executable.
