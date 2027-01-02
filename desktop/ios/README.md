# Perception Studio for iPhone and iPad

**[Open the web player](https://ensomnia.net/lab/videobench/)** · [App Store status](https://ensomnia.net/lab/downloads/#apple-store) · [Compare features by device](../../PLAYER.md#what-can-i-do-on-this-device)

Anyone can use the [public web player](https://ensomnia.net/lab/videobench/). Check the [installation guide](../../INSTALL.md) for current versions. See [Downloads](https://ensomnia.net/lab/downloads/) for public availability. [Internal TestFlight](../../INSTALL.md#get-the-iphone-or-ipad-app) requires an invitation and iOS or iPadOS 18 or later.

The [Mac Catalyst beta](../../INSTALL.md#test-the-mac-app-with-testflight) runs on macOS 15 or later. For desktop camera controls, live tuners, Mac tape folders and FFmpeg jobs, use the [direct Mac download](../macos/README.md).

[Side-by-side decks at phone width](../../docs/monitor-phone.png) · [Desktop layout](../../docs/monitor-decks.png) · [Encoding roadmap](../../ROADMAP.md#encoding-and-delivery)

The pictures show the shared browser interface. Check [current builds](../../ROADMAP.md#available-now) before looking for the same controls in TestFlight.

<a id="test-1831-67"></a>
<a id="test-1833-68"></a>
<a id="install-testflight-1833-68"></a>
<a id="test-190-70"></a>
<a id="install-testflight-190-70"></a>

<a id="install-testflight-191-71"></a>
<a id="install-testflight-194-72"></a>

## Install the TestFlight build

Invited internal testers can install 2.1.0 build 74 for iPhone, iPad and Mac Catalyst. Check [Downloads](https://ensomnia.net/lab/downloads/#apple-store) for availability. Invited testers can open **TestFlight → Perception Studio**, choose **Install** or **Update** and confirm the version and build number. Include both numbers and your device in [feedback](../../SUPPORT.md).

The hosted player and TestFlight have separate versions. Choose an available output under **ENC** and check which source and destination appear before starting. To try the latest web changes, open [VideoBench](https://ensomnia.net/lab/videobench/).

The [earlier checks](#test-1827-66) below describe build 66. Check which controls are available in your installed build.

<a id="test-1827-66"></a>
<a id="testflight-1819-65--playback-and-tape-controls"></a>
<a id="test-1819-65"></a>
<a id="test-1816-64"></a>
<a id="test-1812-63"></a>
<a id="mpeg-ts-and-hls-in-candidate-1812-63"></a>
## TestFlight 1.8.27 (66) · Playback and tape controls

This internal build covers iPhone, iPad and Mac Catalyst. Choose **ENC** on either deck. Check **From** and **To**. Both keys start with B as the destination. For a short H.264 copy, open the [Browser editor](../../PLAYER.md#re-encode-h264-at-a-different-frame-rate). This route allows a temporary MP4 up to 64 MiB and TS media up to 96 MiB. On device offers H.264 and HEVC. Check that a portrait recording stays upright and keeps its shape on B.

In a build with **MPEG-TS source and notices** under **ENC**, open a short SDR H.264 MP4 on A. Choose **ENC → Advanced settings → MPEG-TS · H.264 · 1080p · AAC**. Keep source timing and the default program and PIDs. Choose **Encode MPEG-TS → B** or confirm replacement of B. This route uses WebCodecs for H.264 and copies one compatible mono or stereo AAC track. It needs local browser encoding support.

**Full file** is a separate option for compatible recordings. Try a progressive HD H.264 MP4 with limited-range BT.709 color and stereo AAC. Look for **Custom fps** and check the B setting before you confirm. Availability depends on the movie, hardware and free space. Check both picture and sound after saving.

**Save TS** keeps the complete file. To inspect it again choose **MPEG-TS → Scan B**. When the cuts pass inspection, **Save HLS ZIP** exports a single local rendition. Keep the extracted playlist and segments together. The saved audio may include extra samples at either end. Keep the original for exact cuts. [Input requirements and limits](../../tools/transport-remux/README.md#run-the-optional-browser-export-locally)

To save the source offline, open **ENC**, scroll to **MPEG-TS source and notices** and choose each link in turn. The three ZIPs include the transport and full-file writers, the shared player and the native Apple host. Save the notices, rebuild instructions and checksums too. Use **Save to Files** on iPhone or iPad, or choose a destination on Mac.

<a id="test-1810-62"></a>
## Recording and saved tapes

Build 65 used an earlier Browser encoder.

For the **1.8.27 (66)** checks, open **Test Tapes** for the built-in examples. Use **ENC** to open the encoder, even during analysis. The direct Mac download has separate native delivery tools.

Select a reading in the report and follow it across graphs. Zoom into a quiet section and check whether the displayed coverage refers to that window. Ask about a transport error in LLM AI and open the proposed experiment. The selected deck and packet section should agree with the report. Measurements remain available if the writer is unavailable.

Start with **Test Tapes → Quick test card**. Then choose a recording from Files or Photos. Open the readout under the tape for video and audio details. Use **ENC → From → To** to make one H.264 copy. Try A to B and B to A. Verify the confirmation when replacing the source deck. Save a tape, quit and reopen it, compare again and check **Audio**, **Report** and **Save CSV**. Include the build number and steps in TestFlight feedback. Keep personal clips private.

### Test 1.8.3 (61)

This was an earlier beta. Its encoder button reads **REC** and the on-device encoder requires 48 kHz AAC to keep sound. Update in TestFlight for **ENC** and 44.1 kHz support.

<a id="try-the-optional-encoder-in-a-development-build"></a>

## Try the on-device encoder

The default remains **Browser · H.264 MP4**. If the local encoder is available, choose **ENC → From → To → Encoder** and select an **On device** H.264 or HEVC output in MP4 or MOV. Choose a bitrate, check the audio choice, then record. If an eligible browser recording fails, **Try the on-device H.264 encoder** selects that option for the next attempt.

In **TestFlight 1.8.27 (66)** the on-device encoder re-encodes one mono or stereo AAC track at **44.1 or 48 kHz**. It keeps the original sample rate and duration. The track must start at zero and run continuously to the last picture or end up to 250 ms earlier. Choose video only to omit the audio.

Start with a short, progressive 8-bit BT.709 SDR H.264 or HEVC file up to HD. The encoder accepts upright video, 180° rotation and 90° turns in either direction. It rotates the pixels so the copy displays upright without a rotation tag. Mirroring, scaling and nonstandard offsets are unsupported.

This path supports continuous 23.976, 24, 25, 29.97, 30, 50, 59.94 or 60 fps and selected variable camera timings. Constant fractional rates require complete pictures at the exact 1001-based interval. The encoder accepts square pixels, including an explicit 1:1 tag. The input limits are 120 seconds, 3,600 pictures and 256 MiB. The copy can use up to 64 MiB.

With several soundtracks, use a copy with one AAC track or turn off audio to make a silent version. Extra tracks such as captions and timecode block conversion. The new file can omit descriptive tags such as title and language. Keep the original for those fields. Use Browser for custom dimensions or two copies.

**Camera checks for build 66** · Try the following cases with a copy of the recording. Check the displayed decision before encoding.

- For a movie with timed metadata, ENC asks before encoding. Choose **Cancel** to keep both decks as they are or **Encode without metadata** to leave those tracks out of this copy.
- For some near-30 fps camera movies, the app can preserve a mix of 20- and 21-tick pictures on a 600 Hz clock. It checks every displayed interval and the final media edit. Gaps, repeated timestamps and incomplete edits stop the job.

On supported systems, the app checks the first picture of an HEVC MP4 directly from the new file before loading the deck. If that check is unavailable, the player tries to open the picture while paused. If both attempts fail, use **Save MP4** before closing ENC. The destination deck keeps its previous clip.

To exercise the saved HEVC picture and recovery paths with a simulated bridge, run `VIDEOBENCH_APPLE_HEVC=1 node tests/ui/apple-record.cjs` from the project root. Repeat with `VIDEOBENCH_WEBKIT=1`. These extra checks require local HEVC playback, WebCodecs and FFmpeg with libx265.

After encoding A to B, choose **Play B** and the **B** speaker. Repeat at a different bitrate and check the sound again. Find both copies in TapeDeck. With generated clips, try both deck directions. Check the orientation, picture times, channel order and exported size. Cancel once and verify that both tapes are unchanged. Checks on a Mac do not establish which profiles a physical phone will accept.

## Compare a recording

1. In VideoBench, choose **Test Tapes → Quick test card → Run reel**. Expect 23 pairs and one gap.
2. In the phone’s **Camera** app, film five seconds of moving text or a slow pan across a bookshelf. Return to VideoBench and tap **Choose** on A to select the recording from Photos or Files. Keep the original. A short H.264 MP4 or MOV is a good first test.
3. Choose **ENC → Balanced → Encode A → B** to encode a copy. Save an existing B before choosing **Replace B**. For build 51, dismiss the keyboard after editing the bitrate.
4. With **Analyze on load** enabled, wait for the pair count and tap **View report**. Otherwise use **Compare clips**. Pause on the moving text, choose **A/B**, slide the wipe and compare the letters. Tap **Play B** to watch the copy. [Check limits or recover a completed MP4](../../SUPPORT.md#recording-and-playback).
5. [Share the result](#sharing-a-comparison) or [save a tape](#opening-a-saved-tape).

**Encode A → B** uses a clip already on A. For a new recording with a live preview inside the player, try [Tuner in a supported browser](../../PLAYER.md#compare-a-camera-recording). The native mobile app uses the system picker.

## Explain a result

In **LLM AI 🧠**, the app selects Apple Intelligence when available. If the model is unavailable, choose **Model → Apple Intelligence** and tap **Check again**. If the option is missing, open **Models → Check this device**. You can switch to **Measurements** while it prepares. Use **Models** for setup. Choose a writing style, ask a question and tap **Send**. Leave the question blank for a summary.

In TestFlight **1.8.27 (66)**, Apple Intelligence automatically summarizes eligible file reports when ready and selected. Turn off **Auto-summary** in **Report** or **LLM AI** to stop for this session. Automatic requests omit your draft question and media. Live inputs require a manual request. The measured overview appears even without a model. In an iPhone browser, select the report text and choose [Writing Tools → Summarize](../../SUPPORT.md#where-is-the-question-box-on-iphone).

On-device writing requires Foundation Models, iOS or iPadOS 26 or later and an available Apple Intelligence model. The bridge takes a short question, an optional preset style and a summary of measured facts. It returns plain text. The player checks reported numbers against the evidence and falls back to measured results when an answer is unavailable or fails validation. Check the interpretation against the measurements. The app excludes clips, filenames and custom tape labels from its evidence. Leave personal details out of your question. TinyBERT searches notes. It cannot generate answers. Neither model changes scores.

## Sharing a comparison

Load clips on A and B. When analysis finishes, open the report and choose **Save CSV**. This shares the matched sample measurements without attaching either clip. In the iOS share sheet, choose **Save to Files** or a destination you trust. Cancel to keep working in the app.

Choose **Save MP4** or **Save MOV** after a supported encode to share the video. If the first picture fails to open and **ENC** offers a save button, save the copy before closing the encoder and check playback in another player. The share sheet also accepts the player’s annotated MP4 copies and JSON exports for settings, ratings, reviews, VMAF and TapeDeck. A review may contain your notes. `Tape.json` can include file fingerprints and measurements. Keep the original recordings separately. The app removes its temporary export when you finish or cancel sharing. Use the web player for other download formats.

## Opening a saved tape

Choose **TapeDeck**, name the tape and save it. Reopen **TapeDeck** after relaunch and choose **Load**. Windows in this app share one WebKit profile. Keep your source files. WebKit storage can be cleared, and tapes saved by earlier per-session builds are outside this profile.

The app stores a loopback port and a WebKit profile identifier in its Application Support folder. The bundled player gets a fresh private URL on each launch. The server serves only bundled assets. Recordings and results stay in the app’s WebKit storage.

If the address is busy, close any other local server using it or wait a minute, then tap the retry message. VideoBench leaves the library alone and will only open its own listener. If the saved settings cannot be read, keep the app installed and restart the device. Deleting the app can remove the library.

## Build

The separate [StoreMac scheme and checks](STORE-MAC.md) cover the Mac App Store candidate. Both Apple targets share a marketing version and build number in `Studio.xcconfig`. The web player has an independent patch version.

Open `desktop/ios/PerceptionStudio.xcodeproj` in Xcode 26 or later and select an installed iOS simulator. For an unsigned build from the repository root, run

```sh
xcodebuild -project desktop/ios/PerceptionStudio.xcodeproj \
  -target PerceptionStudio -configuration Debug -sdk iphonesimulator \
  CODE_SIGNING_ALLOWED=NO build
```

The Xcode build phase uses the Mac staging helper to verify and package the current player, models and code notices directly from the repository. If a retired asset remains in a prior build, use **Clean Build Folder** and rebuild. There is no copy of the player to maintain in this folder.

## Stage the optional transport writer

The ordinary unsigned build omits the writer. For build 66, keep the three source ZIPs, two notices, rebuild guide and checksum file together with the rebuilt `transport.wasm`. Use the player and staging helper from the matching Apple archive. Older builds can have different file lists. Follow `TRANSPORT-REBUILD.txt`. Check the digest of `TRANSPORT-SHA256SUMS.txt` against the reviewed package before passing that digest to Xcode. The player ZIP must be the full Git archive with prefix `videobench/` and a commit comment matching `VIDEOBENCH_REVISION`.

```sh
xcodebuild -project desktop/ios/PerceptionStudio.xcodeproj -scheme PerceptionStudio \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO VIDEOBENCH_REVISION="$REVISION" \
  VIDEOBENCH_TRANSPORT_PACKAGE="$KIT" VIDEOBENCH_TRANSPORT_SHA256="$CHECKSUM_DIGEST" build
```

For Catalyst use scheme `StoreMac` and destination `generic/platform=macOS,variant=Mac Catalyst`. Use fresh build directories when switching packages. For a signed Release archive the publisher must also set `VIDEOBENCH_TRANSPORT_TESTFLIGHT=YES` for this candidate. To verify an existing archive, supply the same package, revision, digest and opt-in as environment variables to the archive check below. The check reads the archived resources without changing them.

## Release archive

With full Xcode and the iOS SDK selected, run this from the repository root.

```sh
/usr/bin/python3 -IB desktop/ios/tests/archive.py
```

This builds an unsigned device archive with the shared **PerceptionStudio** scheme in a temporary folder. The check covers the arm64 executable, iPhone and iPad support, version, compiled icon, privacy manifest and every bundled player file. It removes the temporary archive afterwards. To inspect an archive you already have, use `--check path/to/PerceptionStudio.xcarchive` with the matching source and player revision. No Apple account is needed for the unsigned check. Signing and installation are separate steps.

The iPhone, iPad, Mac and web icons use the same [Perception Studio artwork](../../lab/videobench/studio.webp). To regenerate them after an artwork change, run `xcrun swift app-icon.swift` from `desktop/ios`. The [privacy manifest](PrivacyInfo.xcprivacy) covers the [app-container file metadata](https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitypereasons) checked when reopening TapeDeck.

## Focused checks

```sh
desktop/ios/check.sh
node desktop/ios/phone-model.cjs
node desktop/ios/tests/library.cjs
```

The first command validates the project syntax, stages the player, checks the shared manifest and type-checks the Swift sources. Its [export tests](tests/PlayerExportTests.swift) check local Blob URLs, filename and media type combinations, and temporary file cleanup across two exports. It reports a Mac Catalyst fallback when the iPhoneOS SDK is missing. The second uses Playwright with WebKit installed and a loopback server. It tests the phone-only message interface with simulated replies, including free-form questions, optional automatic summaries, cancellation and rejection of unsupported numbers in a synthetic MPEG-TS scan. These checks do not establish a signed iOS build or on-device Apple inference.

The library check uses the Swift listener on macOS, Playwright WebKit and an FFmpeg-generated MP4. It saves a tape, closes the browser and server, restarts both and checks the recording and cue. It also checks a separate profile, a busy port, invalid settings and expired URLs. The simulator check also opens the native share sheet.

## Simulator smoke test

Pull requests that change `desktop/ios/` or [the simulator workflow](../../.github/workflows/ios-simulator.yml) run this check on a standard GitHub-hosted macOS runner. To run it locally, select Xcode 26 or later with an installed iOS simulator runtime that supports iPhone and iPad. From the repository root, run

```sh
/usr/bin/python3 -IB desktop/ios/tests/simulator.py
```

By default the script builds the unsigned Debug app once and creates a fresh simulator for each device family. CI runs the same script in parallel with `--family iPhone` and `--family iPad` so a startup delay on one runner cannot block the other. It loads the bundled synthetic Pulse MP4 into deck A, saves a tape through the player controls, terminates the app and relaunches it. Each device must load the saved tape, restore its filename and 0.5-second cue, and return every original byte. The test then imports the second Pulse clip into deck B, analyzes a 1.5-second excerpt and taps **Save CSV**. It checks that the system share sheet appears and that the file contains the reported number of matched pairs with consistent timestamp differences. The script removes its own simulators after each run.

Only a Debug simulator build with `STUDIO_SIMULATOR_SMOKE` includes the two fixed test actions. The test supplies local files to the player’s file inputs and stops at the share sheet. It does not exercise the system file picker, a destination app, physical hardware, Apple Intelligence, signing or distribution.

The earlier 1.0.0 pilot passed the [unsigned archive, iPhone and iPad checks](https://github.com/groovybits/videobench/actions/runs/51859132350). Both simulators reopened a saved tape, restored the cue and reached the CSV share sheet. Apple Intelligence responses in the separate WebKit checks were simulated. Those checks did not verify on-device writing.

To try your own build on a device, sign in to **Xcode → Settings → Apple Accounts** and select your development team under **Signing & Capabilities**. Use a bundle ID registered to your team. Follow [Apple’s device setup guide](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices) to provision and run it. The unsigned archive cannot be installed directly.

## Current boundary

The shared [static server](../macos/Sources/StaticServer.swift) binds only to loopback and serves bundled resources under a new random path each launch. The [on-device Apple model bridge](../macos/Sources/NativeNoteModel.swift) is shared with the Mac. The phone defaults to the web media path. TestFlight build 62 and development builds can also route eligible local files to the optional Apple encoder. Neither path uses Mac file grants or Ollama discovery. Links to public documentation open separately on request. The WebKit profile and origin are stable across launches. The simulator checks cover CSV sharing through presentation of the share sheet. Physical-device persistence and delivery to a destination app still need separate checks.
