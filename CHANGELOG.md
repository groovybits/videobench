# Perception Studio changes

## [VideoBench 2.1.0](https://github.com/groovybits/videobench/releases/tag/suite-v2.1.0) · 2 January 2027

- Play eligible progressive and interlaced MPEG-2 transport recordings, choose program and audio tracks, and inspect the original multiplex.
- Preserve earlier takes on empty imports, improve AV1 original downloads and distinguish preview coverage from scored frames.
- Restore frame rates and encoding for verified reordered AVC clips with an extra frame in the duration header. See the [release notes](RELEASE-NOTES.md).

## [VideoBench 2.0.0](https://github.com/groovybits/videobench/releases/tag/suite-v2.0.0) · 1 January 2027

- Encode eight delivery formats to B on eligible sources and monitor RTP while recording to disk on the standalone Mac. See [release notes](RELEASE-NOTES.md) for build numbers and test coverage.

- Enable 10-bit 4:2:2 H.264 and HEVC MP4 delivery to B in the standalone Mac app with a separately labeled playback copy, original-file download and verified VMAF binding.
- Restore A/B and VMAF for known Test Tapes with checked file identities and frame clocks. Preserve partial results and unmatched pictures on other material.
- Show the effective output raster when software encoding fits AV1 or HEVC to its 1280 × 720 limit.

## VideoBench 1.9.4 · Inspect the file on B

- On the hosted player, try the Test Tapes master in AV1 MP4 or MPEG-2 TS. Check the original on B, the label on any H.264 playback copy and the number of pictures in the VMAF report.
- The standalone Mac source includes longer file output, earlier take recall and RTP recording to disk while the rolling monitor advances. Check [Downloads](https://ensomnia.net/lab/downloads/) for the current signed version.
- Versions 1.9.2 and 1.9.3 were web updates. The previous suite tag is 1.9.1.

## VideoBench 1.9.1 · Set up local answers and inspect transport streams

- **Set up AI on a Mac.** In the standalone desktop app, open **LLM AI → Models → Set up AI on this Mac**. VideoBench checks for Ollama and Qwen3 4B Instruct. If both are missing, the full download is about 2.74 GB. Review the offer before continuing. Cancel during setup or retry later. A sample check must pass before the app shows Ready. Remember saves the model name only when requested.
- **Check what answered.** Ask about a section or the whole report. Measurements stay visible if a model fails its checks. On the hosted player you can explicitly pair with a trusted helper. A failed request explains how to retry. Phone browsers keep the large model off to avoid tab reloads.
- **Choose a take.** Either ENC key starts with A when loaded. With only B loaded, the selected B take becomes the source. Check From before encoding. The player explains when the current device or recording cannot use a preset.
- **Inspect MPEG-TS.** TR 101 290 shows selected checks. SCTE-35 shows cue information and SEI shows video metadata when available. Direct cue and AVC SEI details require a supported stable single-program stream up to 8 MiB. The packet scan accepts up to 256 MiB. The checks do not establish full compliance.

## VideoBench 1.9.0 · Ask about a recording and recover a browser capture

- **Ask about a report.** In a compatible desktop browser, choose a reading or the whole report. Candle can explain the measurements locally with a model you select. You can read the measurements without a model.
- **Keep a longer capture.** Where supported, record MP4 in browser storage or choose a recording folder. After an interruption, check for a partial MP4 and review its ending before using it.
- **Inspect a transport stream.** The report distinguishes packets observed on the tape from packets counted for a program. Continuity errors and transport error flags alone cannot establish packet loss. The local monitor displays eligible 720 × 480 MPEG-2 video at 4:3 when it has 8:9 pixels and limited-range SMPTE 170M tags.

## VideoBench 1.8.34 · Review an AV1 MP4 on B

- **See which pictures were kept.** For an eligible AV1 Main MP4 encoded from A to B, paired playback, stepping and VMAF use the first verified output for each retained source picture. **Encoder order** lists repeats and skips separately.
- **Check the fit.** When the encoder can verify where it put the picture, preview and scoring use that area. **Save AV1 MP4** keeps the whole frame, including the bars.

## VideoBench 1.8.33 · Review an HEVC Main MP4 on B

- **Compare the pictures you encoded.** On a compatible browser, encode a complete H.264 MP4 from A to B as HEVC Main MP4. Look for **Encoder order**. When the player verifies both picture clocks and the saved file, paired playback, stepping and VMAF use the first output for each retained source picture. Repeated outputs and skipped inputs appear separately.
- **Check the active picture.** When the browser encoder records the exact fit, preview and scoring compare the picture inside the bars. This also applies at **Source** frame rate. The saved MP4 keeps the full frame.

## VideoBench 1.8.32 · Compare H.264 pictures in MP4 and MPEG-TS

- **Check a rate change on B.** After a local H.264 browser encode from A to B, look for **Encoder order**. When the player verifies the submitted pictures and both clips’ timestamps, paired playback, stepping and VMAF use the first output for each retained source picture. The report counts repeated outputs and skipped inputs separately.
- **Compare the picture inside the bars.** When this encoder records the exact fit, preview and scoring use the same picture area. This also works with **Source** or an explicitly unchanged frame rate. The saved MP4 or TS keeps its full frame and bars.

## VideoBench 1.8.31 · Check browser answers and use the original recording on Mac

- **See why a browser suggestion is missing.** Ask about VMAF or scored pictures to see the measured summary when the report has the required readings. The report keeps measured values visible when the local writer cannot provide a verified suggestion. Check **Models** for availability or download status. A file reference or link can prevent submission. The player also distinguishes a 30-second timeout, an empty reply and a number or unit it could not verify. Choose **Measurements** to read the results without a writer.
- **Save the complete transport stream on Mac.** If a selected program plays from an MP4 copy, check **Stream info → Original TS** for the full byte count. Choose **Download** to keep all programs and tracks. Leave the original accessible and choose a folder without a file of the same name.
- **Return to a previous take on B.** Direct AV1 Review keeps up to six takes in a session. Use the B picker to restore a take and its start time. Keep the source files available. If the Mac cannot verify a linked original, the current take stays selected.
- **Encode from the AV1 original on B.** In the standalone Mac app, use a checked AV1 take from direct Review or choose an eligible AV1 MP4 original through the file picker on B. Open **ENC** on B and select **Advanced settings → Encode B to folder**. Check that the panel identifies the AV1 original when an H.264 copy is playing. The folder job keeps both decks and their cues. If the original changes or becomes unavailable, choose it again on B. A playback copy alone cannot restore the link.

Browser suggestions require a compatible local writer. This release adds no model. The Mac workflows above apply to standalone builds made from this source. The signed download and TestFlight update separately.

## VideoBench 1.8.30 · Check the soundtrack in a saved movie or a transport stream

- **Find out why the picture is silent.** When a selected MPEG-TS program has only an unsupported audio track, the player shows its type and packet identifier (PID) before playback. A program with no listed audio gets a separate message. If several tracks include AAC, choose one under **Listen A** or **Listen B**. Choose the track to save separately under **ENC → Audio to keep**.
- **Keep the selected audio language on Mac.** The standalone Mac writer checks the selected track’s language in direct H.264 and HEVC MP4 exports, including temporary movies for B. For H.264, **Stop and Save** checks the partial file under its final name. A track with no declared language can still carry sound.

## VideoBench 1.8.29 · Check selected sound before Mac delivery and read the saved HEVC level

- **Check the audio before saving.** In the standalone Mac editor, open an original MP4 or MOV. Advanced settings list the selected audio track and the tracks that will be left out when the file can be read. Check the index even if both tracks have the same language. If a requested track is missing, choose another or select **No audio**.
- **Read the finished picture settings.** After a supported browser HEVC MP4 encode, open **Output details → Video** for the level recorded in the file. This can differ from the level requested from the encoder. The original codec identifier stays visible.
- **Keep the previous result handy.** After a browser encode, you can reopen the external FFmpeg choices without losing the Save action for the current take.

## VideoBench 1.8.28 · Enter a target bitrate for full-file H.264

- **Choose the video rate on A or B.** On the web, open **ENC → Custom fps · 720p or 1080p → Full file** for a compatible H.264 MP4 with AAC. Under **Video target**, choose **Custom · kb/s** and enter a whole number from 3000 through 12000. Press Enter or leave the settings area to review it. The four presets are still available.
- **Check the result.** For example, 5275 requests 5.275 Mb/s of video. The browser may produce a different average. Compare **Encoded H.264 avg** with **TS file avg**, which also includes sound and transport overhead.
- **Keep the take.** Select the B option before encoding to keep an eligible result alongside the previous version. Save the TS or download the same recording as an HLS ZIP.

## VideoBench 1.8.27 · Set the picture rate and check the finished broadcast file

- **Choose the output on either deck.** For a compatible 1080p H.264 MP4 with AAC, use **ENC → Custom fps · 720p or 1080p → Full file**. Choose the frame size, frame rate, H.264 profile, maximum level, video target and keyframe spacing. The player checks each combination.
- **Read three different rates.** Compare your target with the average encoded H.264 rate and the complete TS file average, including audio and packet overhead. A constant video rate request can still vary by browser and scene.
- **Keep a version on B.** The custom path can select a verified TS up to 256 MiB on B when storage and playback allow. Above 96 MiB it needs space for a recovery copy. The original-rate path still loads up to 96 MiB. Use **Save TS** for a separate copy or **Save HLS ZIP** for a local playlist and segments.

## VideoBench 1.8.26 · Download the current take from either deck

- **Find the file after closing ENC.** Choose a take on A or B. Select its picture size and frame rate, check the filename in Stream info, then choose **Download** beside **Done**. This works after reopening a tape that still has the complete clip.
- **Keep every track.** The browser saves the existing file without encoding it again. An MPEG-TS download includes every program and audio track. Check them before sharing.
- **Know which copy you have.** Stream info identifies the original AV1 file when it is available behind an H.264 playback copy. When only a preview or playlist excerpt is available, the panel explains how to find the complete recording.
- **See the first report at a glance.** On wide, shallow screens, the report shortcuts share a row. Expand the findings to read the details.

## VideoBench 1.8.25 · Compare an H.264 copy after a frame rate change

- **Play both pictures together.** In the Browser editor, change the frame rate of a short H.264 MP4 from A to B. When the player verifies the encoder’s picture order against both clips, A/B playback and the step keys use that order.
- **See what counted.** The preview and VMAF use the first copy of each retained picture. The report lists repeated outputs and skipped inputs separately. Use Gaps to inspect them.
- **Return to a take.** Switch B to an earlier take and back on the same working tape. Keep the original on A. A fresh file selection requires a fresh check.

## VideoBench 1.8.24 · Check more AV1 recordings in the browser

- **Open an AV1 Main MP4 on either deck.** The VMAF reader can now handle files that decode some pictures early and display them later. The displayed pictures keep their original times.
- **Check a rejected file.** If the sequence in the video disagrees with the MP4 header, the message identifies the affected deck. Keep your original. Ask the sender for a copy with consistent AV1 headers.
- **Check this browser separately.** Playing a video does not guarantee access to its decoded picture data. Opening a saved report works independently of video decoding.

## VideoBench 1.8.23 · Resume a local inspection and check an AV1 recording

- **Return to a local clip.** Switch back to the same tab. The player can continue a paused read or restart from the selected start when it couldn’t keep the reader. An explicit Stop stays stopped on return. With **Analyze on load** enabled, press **Play** to retry unfinished analysis. Pause to see the report.
- **Type seconds or a clock.** Under **Analysis length**, enter 90 for a minute and a half or fill in hours, minutes, seconds and optional frames. The field highlights an invalid entry. Choose **Full clip** to clear it.
- **Try 15 more Test Tapes.** Choose **Scenes → Hard cuts** and look in **Graphs → Range & limits → Analysis range** for cuts at 1 and 3 seconds. Compare those with a short flash or a dissolve.
- **Check an AV1 MP4.** On a compatible browser, try a short AV1 Main copy made by VideoBench on either deck. Open **VMAF → Run VMAF**. The reader checks the original picture data. Some browsers can play a file without providing the decoder access needed for measurement.

## VideoBench 1.8.22 · Change the frame rate of an HEVC or AV1 MP4 copy

- Start with a short progressive H.264 MP4 tagged limited-range BT.709. Open **ENC** on either deck and choose an 8-bit HEVC or AV1 MP4 preset. Set **Output fps** to an available rate from 23.976 to 60. The destination stays selected.
- The browser checks the encoder and the 3,600-picture budget. If the selected rate becomes unavailable, both decks stay intact. Pick another rate or codec to retry.
- Check **Output details** for the picture count and measured rate. Save the MP4, reopen it on an empty deck and use **Graphs → Range & limits → Analysis range** to inspect a scene.

## VideoBench 1.8.21 · Inspect a finished recording on B

- Choose **ENC** on either deck, set **To** to **B**, then open **Full file**. Check **Add the TS to this tape and select it on B**. After verification, a compatible MPEG-TS file up to 96 MiB becomes the selected B version without a download. Use the tape menu to return to an earlier version.
- For a fresh H.264 movie, choose **Advanced settings → Rate control → Constant bitrate** when your browser supports it. Compare the target with the measured video average under **Output details**. The transport stream has its own overhead and rate.
- Open **Graphs** after the picture scan. Numbered sections mark likely scenes. The current scene follows the cursor. A flash stays in its scene. Use **Range & limits → Analysis range** to inspect one section.

## VideoBench 1.8.20 · H.264 controls on either deck

- Choose **ENC** on A or B to open **Advanced settings** in the browser. Set From and To directly. Changing the output frame rate keeps your destination. Use **Quick settings** for automatic sizing or a two-rate A → B copy.
- Choose Source or eight H.264 rates from 23.976 to 60 fps. The encoder drops or repeats pictures and preserves the movie duration. The browser checks the output count before replacing the destination. Existing limits apply.
- Unavailable combinations are dimmed. External FFmpeg commands and import of finished files remain separate on A → B.
- Stats sits beside Settings on the picture. The overlay stays readable on Light Silver and uses translucent deck labels.

## VideoBench 1.8.19 · One Play key and a simpler tape picker

- The deck menu shows the filename as soon as you open a clip. Choose **Keep** in the menu to add that file to the working tape. Opening a single file leaves your collection alone.
- Choose **ENC** on A or B. Both start with B as the destination. Check the destination before replacing a clip. Supported files start analysis automatically unless you switch it off.
- Press Play to resume the current view at the paused or scrubbed position. Select **A/B** for a split view or **Δ×8** for differences. The speed menu sits beside Play. The far-right eject symbol clears both decks.
- The two speaker keys start muted. Tap one to listen, tap the other to switch, or tap the active one to mute. To listen to both on a shared timeline, enable **Settings → Advanced playback → Allow both speakers**.
- The player reports a pause immediately and shows **Use device volume** when the browser overrides its volume setting.

Short supported encodes can load directly into B. **Full file** still saves a separate file and leaves both decks in place. Automatic handoff of full files to B is [planned](ROADMAP.md#next--encoding-on-this-device).

## VideoBench 1.8.18 · Compact tape decks and full-file exports

- Light Silver is the new default. Brushed gray panels and silver keys frame light dials with dark readings. Saved finish choices take precedence. Macroblock uses a new arrangement of colored tiles each time the player opens.
- Choose videos from the cassette itself. The web player can preload up to six local videos on either deck. The URL bar opens in place, with link requirements under **i**.
- Play, encode or analyze directly on A or B. On wide desktops the tapes stack to the left of the picture with analysis on the right. Phones keep both tapes above the picture. The scrub bar and shared playback keys sit together below it.
- Keep both decks loaded while saving a full H.264 transport stream or a local HLS ZIP. On a compatible build, load an eligible 1080p MP4 or MOV, choose **ENC** on that tape and select **Full file**.
- Review storage, picture framing, AAC track and omissions before encoding. Scan a saved TS up to 256 MiB on B or inspect a larger file up to 8 GiB as a packet summary.
- Standalone Mac source builds can now stop a supported H.264 job early, check the partial MP4 and load the result on B. Cancel still discards unfinished work.

The full-file option needs the separate writer, local browser storage and compatible H.264 support. The standard source server and container omit the writer by default. If a browser reports an unsupported picture range, keep the original and try Chrome. The shorter **Encode MPEG-TS → B** route has separate limits.

## VideoBench 1.8.17 · Controls on each tape

- [Choose a tape](PLAYER.md#try-your-first-comparison) before opening the encoder. Each tape has an independent analysis action. The shared player keeps playback and comparison under the picture.
- Standalone Mac source builds can [save a file and inspect it on B](desktop/macos/README.md#save-a-large-file-and-inspect-it-on-b). A saved excerpt sets A to the chosen start and B to zero. Ejecting B leaves the saved movie on disk.

## VideoBench 1.8.16 · Camera framing

- [Camera preview](PLAYER.md#compare-a-camera-recording) shows the reported size and aspect ratio. Tape thumbnails keep the complete picture.
- Browser copies fit the picture inside the requested frame. Check **ENC** for a side-bar or top-and-bottom bar notice when the source dimensions are known.
- The direct H.264 reader checks for conflicting pixel shapes before converting eligible anamorphic MP4 inputs. Keep the original if the shape is uncertain.
- When the local FFmpeg encoder has an explicit target size, it fits the display shape into a square-pixel output and records the scaling and padding in the receipt.

## VideoBench 1.8.15 · Keep the whole picture in MPEG-TS

- The [1080p MPEG-TS preset](PLAYER.md#transport-delivery) now centers portrait video with black bars at the sides. Wider pictures get bars above and below. The preview on B, saved TS and HLS download use the same framing.
- To correct a stretched copy, encode again from the original. Existing files stay unchanged.

## VideoBench 1.8.14 · Larger transport copies and visible retry guidance

- The [browser MPEG-TS writer](PLAYER.md#transport-delivery) accepts temporary MP4 files up to 64 MiB and checks transport output up to 96 MiB. The same media budget applies to a local HLS ZIP.
- Check the estimated size before starting. If the output exceeds the limit, the player suggests a lower bitrate and keeps the previous deck intact. The selected bitrate stays under your control.
- Browser recording still starts at the beginning and stops at 120 seconds or 3,600 pictures, whichever comes first. Input is limited to 256 MiB.

## VideoBench 1.8.13 · Local AV1 MP4 and clearer audio choices

- Encode eligible H.264 MP4 sources to [AV1 Main on B](PLAYER.md#browser-av1) when the browser supports encoding and playback. Check the saved headers, picture times and dimensions before replacing B. Use **Save AV1 MP4** to keep the result.
- See incompatible audio before recording AV1 or HEVC. Choose video only explicitly or prepare a compatible AAC track. Keep the original for separate captions and other tracks.
- Keep **Advanced settings** in place during encoder checks with either touch or keyboard focus.

## VideoBench 1.8.12 · Encode to MPEG-TS on B and save an HLS playlist

- Load a short SDR MP4 on A. Open **ENC → Advanced settings → Delivery preset** and choose **MPEG-TS · H.264 · 1080p · AAC**. Check the audio and omissions before you replace B.
- **Encode MPEG-TS → B** creates new H.264 pictures locally. The writer packages them with one compatible AAC track or with no audio. After the picture and packet checks, use **Save TS** or open the MPEG-TS analyzer on B.
- **Save HLS ZIP** splits that recording at keyframes. Unzip it and keep the playlist and parts together. This gives you one on-demand rendition. If the last audio packet ends too early for a safe split, you can still save the TS.
- Use a build with the transport writer and a compatible browser encoder. Preserve the original for exact audio trims, separate captions and metadata. Existing MP4 options remain available.

## VideoBench 1.8.11 · Try HEVC MP4 in a compatible browser

- Open **ENC → Advanced settings → Delivery preset** and choose **MP4 · HEVC · 8-bit · Source**. Start with a progressive, upright H.264 MP4 tagged limited-range BT.709. Check your bitrate and choose compatible AAC or no audio. H.264 remains the default.
- The browser checks the HEVC encoder using a generated gray picture. If it cannot confirm the requested color settings, **Switch to H.264** changes the codec and keeps the size, bitrate and audio choice. You decide when to encode.
- The player checks the saved HEVC headers and the first playable picture before loading B. Use **Save MP4** for the file. Codec support varies by browser and device.

## VideoBench 1.8.10 · Recover a missing picture and read quiet tracks

- When the browser reports no picture dimensions, the player explains what’s missing. With an eligible local MP4 or MOV and an empty second deck, open **ENC** to check whether you can make an H.264 copy there. Nothing converts automatically. A measured size limit still has its own message.
- In **Streams**, **Audio** and **Picture**, a held cursor identifies the deck and time. **Measured silence** means the measured samples were zero. **No audio here** marks a time outside the track. **Unavailable** means the player lacks a reliable reading.

## VideoBench 1.8.9 · Inspect a moment while playback continues

- In **Streams**, **Audio** or **Picture**, choose **Hold cursor** on A or B. Inspect a bitrate spike or sound level with the chart or arrow keys while the video keeps playing. Switch panels to see the same instant. **Follow playback** returns to the playhead.
- Choosing or dropping a local HLS playlist or media fragment on a deck leaves the current tapes, program selection and B variants in place. Open one standalone TS recording or a complete MP4 instead.

## VideoBench 1.8.8 · Choose the soundtrack and inspect receiver rates

- Monitor a compatible AAC track in a local MPEG-TS program. Under **ENC → Audio to keep**, choose the track to save separately. Check the PID when two tracks have the same language.
- For MP4 and MOV inputs, see which audio tracks a terminal command omits even after closing Advanced settings. For original MPEG-TS inputs, even a single program, VideoBench withholds the terminal command because track numbers can select the wrong picture or sound. Open a verified MP4 or MOV of the intended program on A to use **Copy command** or **Save command**.
- Browser copies still use the selected TS program. If a program advertised sound and its final map no longer lists it, the browser holds the destination until you resolve the audio choice.
- Open a timed receiver report under **MPEG-TS → Network timing · IAT**. Reports captured with `--pid` show multiplex, PID packet and payload rates for each complete 250 ms window. A partial window has no measured rate.
- The offline HLS test checks caption timing and AAC packet spacing through TS and fragmented MP4 segments. Continuous playlist playback and automatic language switching remain outside this test.

## VideoBench 1.8.7 · Test Tapes and clearer reports

- Open **Test Tapes** above the decks and choose a sample. Start with the **Quick test card**, or pick a broadcast tape to inspect programs and captions.
- Find **Multiplex bitrate** under **MPEG-TS**. In **Tools**, open **Media reports** to view full-resolution measurements.
- Bookmarks still open the tape shelf and saved report viewer. Existing tapes and report files keep their formats.

## VideoBench 1.8.6 · One tape for sources and encodes

- Choose **+ Source** to keep a local file. Finished camera takes and local encodes join the working tape automatically. Pick any earlier version on either deck to encode from it.
- Open **TapeDeck → My tapes** to remove inactive copies or save up to 64 entries, subject to available storage. Reopen the set and its active report in the same browser profile. Save before leaving the page. Keep your original files.
- A selected local MPEG-TS program keeps the full multiplex, including other services. Tapes saved with only the selected video keep that limitation.
- After a complete direct download, **Record clip** asks before keeping the file locally. This does not record a live stream or playlist.
- Developers can try a bounded libav remux prototype with generated MP4 and transport fixtures. It is separate from the web encoder.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. The new tape controls are in the web player.

## VideoBench 1.8.5 · Captions, audio and live rates

- Select **A + B** in the caption controls to see both services on the picture. The report labels each deck separately. In **Test Tapes**, try the two-program caption recording to see how a missing teletext page differs from an empty caption.
- Select a local transport program on both decks. Eligible files queue VMAF automatically. You can switch panels during processing or turn automatic scoring off. Live inputs and temporary previews stay excluded.
- **Report** lists audio track counts and formats. The AI meter shows when a model request is active.
- In the Mac tuner source and receiver CLI, inspect multiplex, packet and payload rates for a selected PID. Freezing the Mac graph keeps reception running.
- The Apple encoder source preserves supported 44.1 and 48 kHz AAC timing.

**Apple availability.** Existing internal testers have **1.8.3 (61)** for iPhone, iPad and Mac Catalyst. The direct Mac download is **1.1.0 (27.0)**. Changes to native code require a new build.

## VideoBench 1.8.4 · Encoding and the Analysis report

- Use **ENC** to encode a copy from either deck. Opening the picker gives immediate feedback. If a manual scan is underway, you can finish it or stop it to open the encoder.
- Supported H.264 High 10, High 4:2:2 and High 4:4:4 MP4 inputs now use the local decoder. Check the conversion notice before making an 8-bit 4:2:0 copy. Keep the source for its original bit depth and chroma.
- The **Analysis report** groups source details, preview coverage, full-file quality and timing. The print view uses the same organization.
- Replacing a deck with an encode keeps the speaker you selected. Explicit mute stays on. Playback waits until you press Play.
- Leaving fullscreen after rotation brings the monitor back into view and redraws paused previews.

**Apple availability.** The internal TestFlight build remains **1.8.3 (61)** on iPhone, iPad and Mac Catalyst and uses **REC**. The direct Mac download remains **1.1.0 (27.0)**. The iOS source now expands the monitor in place. Verification on a physical device remains open.

## VideoBench 1.8.3 · Choose a console finish

The new console artwork opens **About Perception Studio** from the player header. The same artwork appears on the web shortcut and in new Apple builds.

- Choose **Settings → Console finish** for Classic Dark, Light Silver or Macroblock. Your preference saves on this device when storage is available. The video and scopes keep their original colors.
- See current [desktop](https://github.com/groovybits/videobench/blob/suite-v1.8.3/docs/quick-card.png) and [phone browser](https://github.com/groovybits/videobench/blob/suite-v1.8.3/docs/quick-card-phone.png) views.
- Apple development builds handle all four standard camera rotations and explicit square pixels. The optional local encoder preserves continuous 48 kHz mono or stereo AAC that ends up to 250 ms before the video. Physical iPhone verification remains open.

## VideoBench 1.8.2 · Follow stream bitrates and audio levels

- **Open Streams** with one or two supported MP4 or MOV files. Follow how much data each track uses over time. Compare the payload with the file average, including container overhead.
- **Listen and measure.** See individual waveforms, sample peaks and RMS levels in dBFS for supported mono and stereo tracks. A dash means no reading. Silence reads −∞.
- **Keep your place.** Select a time, switch to Audio or Picture and follow the same deck. Each deck has its own clock. Longer files show a moving 30-second window.
- **Apple development builds.** The optional on-device encoder writes H.264 or HEVC to MP4 or MOV, including continuous 23.976, 29.97 and 59.94 fps clips. Physical phone validation remains open.

## VideoBench 1.8.1 · Record from a camera MOV

- **Record a phone clip.** Load a QuickTime MOV on A, choose **Record → Balanced** or **Smaller file** and save a copy to B. The web player now handles more portrait recordings, reordered frame times and compatible AAC audio. Check the recording status for any conversion before saving your copy.
- **Set the analysis length.** Enter seconds or a duration such as `00:01:30`. For frame precision, select the rate and enter timecode. Invalid entries leave the previous length in place.
- **Ask a question on the phone.** Open **LLM AI** on the web to ask about the measurements. Apple Writing Tools stays available as a separate choice.

## VideoBench 1.8.0 · Reuse delivery settings

- **Save an encoding preset.** Open **Record → Advanced settings → My presets** in the web player. Give a setup a name. Load it for a different clip and check the values before you start. A preset stores settings only and never starts a job.
- **Keep control of the next encode.** If you edit a field or switch to a quick profile while a preset loads, the newer choice wins. You can keep up to 32 presets in the same browser profile on this site.
- **Check services before export.** The delivery panel and HLS packager explain what goes into the output. The packager includes video and optional AAC audio. Check embedded captions separately. Separate subtitles, teletext and SCTE-35 cues are outside the package.

## VideoBench 1.7.0 · Inspect an event across decks

- **Keep your place in Graphs.** Select a time in an audio trace on A, check B and switch back. A keeps the exact reading until you choose another time or replace the source. Shorter charts now limit inherited zoom to their available samples.
- **Check caption delivery.** The service table explains which programs it compares. The command-line report lists the files and service counts it checked and identifies what remains unverified, including other renditions and player rendering.
- **Monitor arrivals in the Mac source build.** Set each UDP or RTP tuner’s peak interarrival time limit before listening. The event log shows the measured peak, one second without accepted datagrams and the return of traffic. A quiet period alone cannot identify a network fault. The current Mac download and TestFlight build predate this control.

## VideoBench 1.6.0 · Read the measurements and try a change

- **Check the sound.** Under **Report → What changed?**, open the sample peak for A or B. The reading includes dBFS and the measured interval when available. A/V sync estimates show the change in milliseconds, the time on A and the number of usable windows. They cannot establish absolute lip sync.
- **Try two bitrates.** Under **Inspect picture difference**, change the lower or higher video target. The prediction updates before you choose **Review in Record**. Compare the finished files to check the result. Whole-file bitrates also include audio and packaging.
- **Choose a writer.** The **LLM AI → Model** menu explains where your question goes. Select **Measurements** to read the report without an AI writer.
- **Clear a picture preview.** Choose **Cancel review** or close the sharing drawer before sending. This removes the selected stills and approval while keeping your edited text. A request already sent cannot be recalled.

## VideoBench 1.5.0 · Reliability and on-device reports

**Web player, source and Linux container.** In **LLM AI 🧠**, select a supported local writer to see **Auto-summary** beside the model controls. Browser models and local Ollama still start with summaries off. Open **Report → Results at a glance** to inspect measurements even if the writer is unavailable or you stop it.

**Next Apple build.** The source includes automatic summaries for file reports in the next native apps. When Apple Intelligence is ready and selected, it will summarize the measurements on the device. Switch **Auto-summary** off in **Report** or **LLM AI** for the session. Automatic requests omit your draft question and media. Live inputs and paired services require manual requests.

**Apple availability.** The new native build is not distributed yet. Internal TestFlight remains at **1.4.0 (56)** for iPhone, iPad and Mac Catalyst, with summaries off until you choose **Report → Enable auto-summary**. The direct Mac download remains **1.1.0 (27.0)**.

## VideoBench 1.4.4 · Check graph exports and open measurements from the report

- **Graph exports.** In **Graphs → Range & limits**, choose **Set in** and **Set out**. Zoom changes the visible **Window**. The times under **Selected** stay fixed. Check the deck, measurement, unit and row count before choosing **Save range CSV**. The file includes both endpoints and leaves missing values blank.
- **Report links.** In **Report → Results at a glance**, use **Check against measurements** to open a VMAF score or inspect a packet error. The links work with **Auto-summary** off and stay available if you stop the writer. A new report replaces the old links.

## VideoBench 1.4.3 · Find recently saved tapes

Choose **Recent ↓** in TapeDeck or Test Tapes to see tapes saved in this browser, newest first. Each new tape shows its save time. TapeDeck highlights the tape after confirming it appears in the list. If the save succeeds but the list cannot refresh, reopen TapeDeck before saving again. Choose **Load** to restore the clips, start times and analysis length. For a rated comparison, open **Report → Saved personal ratings**.

## VideoBench 1.4.2 · Keep camera audio in sync when video starts late

REC now accepts supported MOV and MP4 recordings with a verified delay of up to 250 ms before the first picture. The copy starts at that picture, preserves the original frame intervals and keeps compatible AAC audio in sync. If a timing check fails, REC leaves both decks unchanged and explains what to try next.

## VideoBench 1.4.1 · Automatic scoring after recording to B

With **Analyze on load** enabled, each eligible recording to B starts one new VMAF run against the current A. This works when recording from either deck. Replacing B clears its previous score. Declining the replacement keeps the existing results. Turn off **VMAF after analysis** in Analyzers to skip scoring.

## Perception Studio 1.4.0 · Internal TestFlight

Invited testers can install build 56 on iPhone, iPad and Mac. See [Downloads](https://ensomnia.net/lab/downloads/) for the current public versions.

- **Recording.** Follow REC progress with a screen reader, including when a recording stops or loads into a deck. On the Apple apps, share a completed MOV copy or export a selected graph range as CSV.
- **Stream details.** Inspect sample rates on more QuickTime audio tracks and see H.264 bit depth when the file specifies it.
- **Reports and graphs.** Jump from a peak to its audio waveform or from a transport warning to the affected part of the recording. Switch graphs on the same deck without losing your place. Zoom in to see how many readings fall inside the selected interval.
- **Analysis.** Keep measured results visible when switching writers. On supported Apple devices, return from Settings to refresh Apple Intelligence availability.
- **Delivery.** Check how to review an output before exporting an FFmpeg command. Advanced settings explain size and duration limits for HLS previews.

**Reported camera issue.** Some iPhone recordings stop at “Checking frame times” before encoding begins. Keep the original recording and follow the [recording help](https://ensomnia.net/lab/support/#record). The cause is still under investigation.

**Reported scoring issue.** Automatic VMAF may not restart after you replace the encode on deck B. If scoring stays idle, open **Analysis → VMAF** and start a new run for the current decks.

## VideoBench web player 1.1.1

- Find **REC**, **PLAY**, analysis, **More** and the settings gear together below the decks. The keys stay in place when a tape loads.
- Open **Analysis → VMAF** to check inputs, review options and run a score. Automatic scoring still uses the analyzer settings.

## Perception Studio 1.1.0

- **1.0.12 · Camera and local tapes.** The Mac source build preserves variable frame timing, offers a verified copy for a specific camera color conflict and separates AV1 originals from playback copies. Find a recent save under **File → Recent Local Tapes**.
- **1.0.13 · Frame matching.** Replay screening checks distant partial repeats. The [generated tests](https://github.com/groovybits/ffmpeg-phalign/blob/suite-v1.1.0/upstream/optional/ACCURACY.md) distinguish missed, incorrect and ambiguous pairs. Very short replays can still be ambiguous.
- **1.0.14 · AI explanations.** Enable **Auto-summary** with a supported local writer. Open the breakdown for topic notes linked to the underlying readings. Close it to pause. The notes never change the scores.
- **1.0.15 · Graphs.** Inspect the longest threshold crossings first. Disconnected samples and gaps add no duration.
- **1.0.16 · Encoding.** Set transport and network identifiers, PMT PID, table version and repetition intervals. Check worker HEVC Main 10 support independently from 8-bit HEVC. TapeDeck preserves validated AV1 and hardware recipes.
- **1.0.17 · Release checks.** Test long-running player cleanup, private sharing, local worker cancellation, saved measurement integrity and restoring reviews across versions.

## Perception Studio 1.0.0

- Bring the seven 0.9.1–0.9.7 updates together. Check a recording, compare it with the original, review uncertain pictures and reopen a saved experiment. [Read the release notes](RELEASE-NOTES.md).

## VideoBench 0.9.7 · Perception Studio 0.9.0

- Check the downloaded source, checksums, Compose file and release manifest against the same commit before promoting a container.

## VideoBench 0.9.6 · Perception Studio 0.9.0

- Compare the timing and motion of nearby pictures at the edge of a matched sequence. Competing matches and breaks in timing keep uncertain pictures out of the score.

## VideoBench 0.9.5 · Perception Studio 0.9.0

- See whether Record can load B, check a supported setting or save a separate file. The player explains incomplete preview capture, model choices and where tapes are stored.

## VideoBench 0.9.4 · Perception Studio 0.9.0

- Keep the TapeDeck library on the same local address across iOS app launches. If that address is busy, retry after it becomes available. The iOS build is a development preview.
- In the iOS pilot, use **Report → Save CSV** to open the system share sheet. The temporary CSV stays local until you choose a destination.

## VideoBench 0.9.3 · Perception Studio 0.9.0

- Check the right saved records after a restore. The recovery test now verifies that its download link and example use the same release as the rollback check.

## VideoBench 0.9.2 · Perception Studio 0.9.0

- Check a shared review against both original files, including a same-size replacement. Use a new storage path for each revision and check when a signed link expires.

## VideoBench 0.9.1 · Perception Studio 0.9.0

- Move among Test Tapes with the arrow keys, select a signal with Enter, and start it from the focused action. Follow the illustrated guide to inspect a gap and save a CSV.

## Perception Studio 0.9.0

- Record a supported copy, check the result and reopen a two-encode experiment. Includes the five 0.8.1–0.8.5 player changes and a matching set of native tools. [See the release notes](RELEASE-NOTES.md).

## VideoBench 0.8.5 · Perception Studio 0.8.0

- Stop a two-copy recording and retry with the same settings. Check both original decks, the comparison and its rating before the retry.

## VideoBench 0.8.4 · Perception Studio 0.8.0

- Use agreement across nearby moving pictures to check compressed footage beside a verified run. Uncertain pictures remain unscored.

## VideoBench 0.8.3 · Perception Studio 0.8.0

- Check the output file before it replaces B. Compare video rate and geometry, verify AAC timing on browser copies and review supported timed text separately. Missing evidence stays visible.

## VideoBench 0.8.2 · Perception Studio 0.8.0

- Try Water cut and Night drive in Test Tapes. Step through a 30 to 15 fps conversion and inspect the effect of heavy compression on fast-moving lights.

## VideoBench 0.8.1 · Perception Studio 0.8.0

- Open Record to check whether the source and chosen output work on this device. The panel distinguishes unsupported formats from checks that require decoding or a worker.

## Perception Studio 0.8.0

- [Record a copy, compare it and reopen the experiment](INSTALL.md). This release brings the 0.7.1–0.7.23 player changes to the coordinated suite. See the [release notes](RELEASE-NOTES.md) for the browser, Mac, storage and file recovery changes.

## VideoBench 0.7.23 · Perception Studio 0.7.0

- Check a saved two-encode experiment from 0.7.0 in the current player, including the active tape, start times, run length, reports and original file contents.

## VideoBench 0.7.22 · Perception Studio 0.7.0

- Look for consistent motion at two scales beside an established match. Competing sequences and suspected replays can still leave a picture unpaired. Those pictures stay visible and unscored.

## VideoBench 0.7.21 · Perception Studio 0.7.0

- Save VMAF scores, timeline position and ratings with the encode they describe. Reopen a two-encode experiment and switch B to check each result. A missing score stays empty.

## VideoBench 0.7.20 · Perception Studio 0.7.0

- Record a browser camera take to B with its compatible mono or stereo AAC-LC track. Quick MP4 and Advanced MOV keep audio timing, including sound that starts before the first picture. If the track is incompatible, choose No audio to make a silent copy.

## VideoBench 0.7.19 · Perception Studio 0.7.0

- A timed SRT retry in the local receiver can finish its last read after the sender restarts. The capture window stays the same. A hard timeout still prevents an incomplete recording from replacing the selected tape.

## VideoBench 0.7.18 · Perception Studio 0.7.0

- Check a change in shadow levels in the Lanterns test. Frame matching can recover consistent picture sequences when the exposure changes. Check the unpaired counts alongside the score.

## VideoBench 0.7.17 · Perception Studio 0.7.0

- Open [Test Tapes](DEMO.md#four-diagnostic-tapes) to compare a 24 to 30 fps conversion, a twelve-frame freeze, a stereo channel swap and lost shadow detail. Each tape includes a master you can encode.

## VideoBench 0.7.16 · Perception Studio 0.7.0

- Switching encodes restores the saved VMAF reading and graph position. Opening VMAF during comparison keeps the comparison running. You can also turn on scoring after analysis. Repeating analysis on the same tapes keeps your question. Changing the tapes clears answers from the previous comparison.

## VideoBench 0.7.15 · Perception Studio 0.7.0

- Use a stopped camera take on A and record a copy on B. The Mac encoder accepts full-range 4:2:0 camera pictures. Supported fragmented H.264 camera takes in the web player keep their frame times and produce a video-only copy. Keep the original take for sound.

## VideoBench 0.7.14 · Perception Studio 0.7.0

- **TapeDeck → Open delivery** shows the average bitrate of each continuous TS recording. Select a recording to compare it with the HLS average and peak. The TS calculation uses the full file size over the video duration, including audio and transport overhead.
- The worker keeps the first audio language tag in MP4, TS and HLS and checks for language changes between renditions. An exact frame rate match avoids resampling that can shift embedded captions one picture early. Separate subtitle tracks are omitted with a warning.

## VideoBench 0.7.13 · Perception Studio 0.7.0

- In **Tuner**, tap **Stop**, then **Use recording on A** or **Use recording on B**. A WebM recording can now become available even when the browser waits for playback before showing the first frame. If the preview fails, retry or save the clip. Your current tape stays in place until you load the recording.

## VideoBench 0.7.12 · Perception Studio 0.7.0

- In **TapeDeck → Open delivery**, choose a worker receipt and up to six transport streams. Check the sizes and bitrates, then load one rendition on either deck. A failed file check leaves the loaded pair intact.
- [Create adaptive HLS and continuous transport streams together](tools/VARIANT-QUEUE.md#make-adaptive-hls-and-transport-streams-together) from a completed H.264 sweep or queue. The worker checks the actual video and audio cut points before producing a master playlist.
- [Review a supported HEVC transport recording on B](ENCODER-PLAN.md#delivery-editor). The Mac app prepares a local playback copy. On the web, the FFmpeg command can create the review MP4 alongside the recording.
- Preserve the final picture duration when FFmpeg omits it on a verified constant-rate timeline. This prevents a valid AAC track from appearing to run past the video.

## VideoBench 0.7.11 · Perception Studio 0.7.0

- In [Report → Annotated MP4](SHARING.md#share-a-video-or-a-chart), choose sound from A or B and optionally burn in the selected captions or teletext. The two choices are independent and start off each time. Sound needs a continuous local excerpt with one compatible AAC-LC track. Only complete packets inside the excerpt are copied.
- Use **Copy media link only** on the [comparison card](https://ensomnia.net/lab/share/) to share the viewing URL without the post or measurement chart. Check the recipient's access at the storage provider. Removing media access cannot retract separate result links or copied measurements.
- A new frame rate conversion check verifies that reviewing repeats preserves a known missing picture, the scored pairs and both CSV exports.

## VideoBench 0.7.10 · Perception Studio 0.7.0

- Keep the H.264 transport stream and [review its pictures on B](ENCODER-PLAN.md#delivery-editor). Mac saves the TS and checks an MP4 stream copy. In the browser, prepare a local FFmpeg command and load the finished MP4. This path supports progressive 8-bit 4:2:0 AVC with AAC or no audio.
- In **Report → Annotated MP4**, opt in to saving your review controls with an A/B tape. A matching comparison restores framing, duration, wipe position, picture mode, start choice and score display. Keep exported movies separately.
- When a camera or shared screen disconnects, review any usable partial clip before loading it. No data or lost permission leaves the existing deck unchanged.
- On the [comparison card](https://ensomnia.net/lab/share/), **Writing help** can suggest a question if the browser already has an on-device model. Review the draft before copying it. The prompt contains the matched pair count and two clock differences. Links and draft text stay out of the prompt.

## VideoBench 0.7.9 · Perception Studio 0.7.0

- Open **Cadence → Review repeats** after comparing short excerpts with different steady frame rates. See how often a sample from the slower tape corresponds to more than one on the faster tape.
- Check distinct sample coverage, extra uses and unmapped samples on each deck. [Rate review](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) leaves the one-to-one scores, gap navigation and CSV intact.
- The browser matcher and shared app player use [FrameAlign 015587fa](https://github.com/groovybits/framealign/tree/015587facc858ff843bf330aedd770e7317dc1e0), including updates to file recovery. The packaged suite stays at 0.7.0.

## VideoBench 0.7.8 · Perception Studio 0.7.0

- After **Stop** in Tuner, choose **Use recording on A** or **Use recording on B**. The controls stay in view on phones. Save the take or retry the preview without recording again. The selected deck follows **Analyze on load**.
- In **Report → Annotated MP4**, choose a wide, square or vertical copy. Fit the entire preview or center crop it. Set a separate wipe, start at the current picture and choose a time limit.
- Show or hide scores in the copy. A single-deck view uses a slate for a missing picture, keeping the other tape out of the image. The silent export includes both deck clocks and no caption track.
- See [Sharing](SHARING.md) for the difference between an annotated video, a timing chart and a link to your own media. The packaged suite stays at 0.7.0.

## VideoBench 0.7.7 · Perception Studio 0.7.0

- Open stream info on either tape to see Matroska and WebM tracks. Declared bitrates are labeled **tagged**. The Streams panel keeps them separate from measured MP4 and MOV track averages.
- In Mac build 23.7, choose **Record → Advanced** to send an 8-bit AV1 MP4 to B with AAC or no audio. If the Mac needs an H.264 playback copy, VideoBench checks timing and retains the original AV1 for Save, TapeDeck and VMAF. The combined limit is 48 MiB. Browser recording stays on H.264.
- Compare caption services, teletext pages and clears in a local TS export or a continuous set of HLS transport segments. See [caption delivery](transport/CAPTION-DELIVERY.md) for the command and supported inputs.
- The suite and alignment engine remain at 0.7.0.

## VideoBench 0.7.6 · Perception Studio 0.7.0

- Step through captions on A and B without moving the timeline as cues appear, clear or wait for the picture to decode. The overlay includes a readable transcript for CEA-608 and CEA-708.
- Run VMAF on the caption flash pair in the browser. The generated test recordings now declare limited-range BT.709 SDR. The intentional half-second delay on B remains intact. The Mac app’s bundled caption test provides packet review.
- In Mac build 23.6, choose **Camera** beside **Tuner** on either deck to preview a camera with an optional microphone. Review the recording before replacing a tape. Screen capture remains available in supported browsers.
- The suite and alignment engine remain at 0.7.0.

## VideoBench 0.7.5 · Perception Studio 0.7.0

- Open **Tuner** on A or B in a supported browser. Preview a camera, screen, window or tab with optional audio. Record a clip, then save it locally or load it on the selected deck.
- Compare A and B frame rates in **Report**. Recurring gaps that fit a different frame rate are labeled separately from unexplained gaps. Pair counts and scores stay unchanged.
- Shorter analysis panels keep more of the picture monitor in view while you check the readings.
- **MPEG-TS** now has separate tabs for the program overview, packet IDs, bitrates, clock timing, network arrivals, and captions and teletext. Use clock timing to check PCR spacing and network arrivals to inspect captured datagram intervals.
- Mac build 23.5 uses the same player. The suite and alignment engine remain at 0.7.0.

## VideoBench 0.7.4 · Perception Studio 0.7.0

- Read closed captions and DVB teletext on A and B directly from local transport recordings. Select independent programs and services, inspect page layout and step through timed changes on the picture monitor.
- Compare start and clear times for unique matching phrases. Repeated lines and missing data carry separate warnings. The new Teletext test puts B half a second late and interrupts both pages on B at five seconds.
- The Mac app reads text from the original packets, including when playback uses a remux. The shared player uses the same [Rust caption decoder](tools/caption-core/README.md) as the transport tools.

## VideoBench 0.7.3 · Perception Studio 0.7.0

- Read picture size, frame rate, codec and bitrate on each loaded deck where the source provides them. Select either strip to open stream details. Rates from decoded pictures are marked with ≈.
- Record progressive H.264 to B in MP4 or MOV on supported browsers. Choose a 720p preset or source dimensions and check the actual profile. B stays in place when the requested copy cannot be verified.
- Open a delayed caption pair or a damaged caption sequence from Test Tapes. The browser can measure compatible transport audio from a local copy of the selected AAC stream, avoiding a WebKit stall.
- Mac build 23.3 includes the same player. The suite and alignment engine pins remain at 0.7.0.

## VideoBench 0.7.2 · Perception Studio 0.7.0

- Open **Record** and choose **Record A → B** or **Replace B** to make a copy. Watch **REC** and the progress meter. With **Analyze on load** enabled, the comparison starts as soon as B is ready. Choose **Back to bench** to see the results.
- **Advanced settings · Broadcast & streaming** keeps the recording action in reach. In a browser, change the H.264 target bitrate at **Source** size and set the maximum GOP in frames. **Output details** shows the longest group in the finished MP4. Controls marked **FFmpeg only** apply to the command.
- After a successful comparison, **Play** stays on the main row and **Analyze again** moves to **More**.
- **Report** compares the average bitrates of the loaded inputs. **Streams** breaks down supported MP4 and MOV files by track. **MPEG-TS → Multiplex bitrate** compares the full multiplex on each deck, with a separate reading for every PID when the clock allows.

## VideoBench 0.7.1 · Perception Studio 0.7.0

- **Play** uses both loaded tapes or the only one available. Each deck can play, inspect or eject its own tape. **More** contains **Inspect separately** and **Clear both decks**.
- **Report** and print show offline VMAF and coverage beside preview quality. Similarity uses VMAF NEG. Choose Perceptual to lead with v1. Look for SSIM, PSNR by plane, banding and color details where available.
- Use **Stats** on the monitor for clocks, frame numbers and synchronized readings. An unconfirmed picture never receives a score. Choose **Annotated MP4** in Report to save a separate silent review with visible gaps and readings. It uses preview resolution and supports up to two minutes, 3,600 pictures and 64 MiB.
- The phone deck keeps **Clip limits** next to **Saved results**.

## Perception Studio 0.7.0

**Released** · VideoBench and the Mac app (build 23.0) share the same player. FrameAlign, FFmpeg PHAlign and TapeDeck are pinned in [suite.json](suite.json).

- Start **Encode** with a preset. Open **Advanced settings · Broadcast & streaming** for [delivery options](ENCODER-PLAN.md#delivery-editor). Choose **Encode to B** or **Replace B** for a compatible copy. The browser explains which settings carry over. Mac can also write a new folder.
- Use **Ratings** for personal scores and blind comparisons. **Report** keeps the measurements and links to the review.
- [Reopen a review](tools/QUEUE-TAPE.md#compare-two-saved-reviews), inspect a saved gap and [check a replay](tools/QUEUE-TAPE.md#check-a-replay). Native TapeDeck can link each reviewed encode to the original program copy and check separate outlet approvals after a restore.
- FrameAlign can show likely pairs without scoring them. FFmpeg PHAlign adds an explicit position comparison for independently verified one-to-one inputs. Content matching remains the default.

## VideoBench 0.6.16 · Perception Studio 0.6.0

- Return to [a saved gap](tools/QUEUE-TAPE.md#compare-two-saved-reviews) on either deck. Likely pairs remain visible and unscored. Moving through a gap leaves the saved VMAF position alone.
- Compare a requested H.264 recipe with what the encoder used and what the file contains. [Check a replay](tools/QUEUE-TAPE.md#check-a-replay) in the player, CLI or worker queue.
- Mac build 22.16 uses the same player and validates saved selections before opening them.

## VideoBench 0.6.15 · Perception Studio 0.6.0

* [Compare two saved reviews](tools/QUEUE-TAPE.md#compare-two-saved-reviews) in Report. See the recipe when saved, preview cues, pair counts, capture warnings, ratings and offline scores together. The comparison leaves both reviews unchanged.
* Mac build 22.15 keeps the selected audio PID and packet share with new transport recordings saved as supported MP4 copies. Inspect audio, video and clock spacing with one cursor.
* Full-length Mac reviews can return to their saved pair after a new analysis with identical timing and pair indices.

## VideoBench 0.6.14 · Perception Studio 0.6.0

* Reopen a saved comparison in **Report** and inspect picture activity, luma, contrast, near-black pixels and still duration. The graph follows the saved pair. Unpaired samples stay visible and unscored.
* Save a selected transport program with its original video share, mux errors and PCR spacing. Review the saved graph independently of any new scan of the playback copy. Mac build 22.14 saves these measurements alongside supported TS remuxes.
* The tape shelf shows a small PID chart when there is no decoded picture. Rescanning a selected program in the browser reads local bytes without trying to use the Mac bridge.

## VideoBench 0.6.13 · Perception Studio 0.6.0

* On iPhone, **Apple Intelligence · Writing Tools** is back in the **Model** menu. Tap **Select report text**, then use **Writing Tools → Summarize** on the selected text. A ready in-app writer still takes priority. Switching keeps your question.
* Choose **Report → Save CSV** and [create a post](https://ensomnia.net/lab/share/). Save a PNG of the matched picture clocks or copy a link to the readings. The chart works without uploading footage.

## VideoBench 0.6.12 · Perception Studio 0.6.0

* Open Graphs to inspect one or two measurements. Zoom in on a dip and step through its neighbors. A timed VMAF report follows the preview only when both picture times agree. Gaps stay unscored.
* With automatic VMAF enabled, scoring can start as soon as picture matching finishes while audio analysis continues. Reopen stored audio readings for the selected TapeDeck revision.
* In the Mac tuner, choose Test A and B and then Compare captures for a two-receiver UDP or RTP test on this Mac.
* On Mac, if native playback fails for a supported AV1 MP4 up to 256 MiB, use a temporary H.264 playback copy. Encoding and offline VMAF still read the original.

## VideoBench 0.6.11 · Perception Studio 0.6.0

* Open Your ratings automatically. Keep scores locally with the comparison, collect rating files on the tape and review group averages separately from your own ratings.
* Tune two independent network inputs on Mac. Monitor continuously with a bounded rolling sample. Timed capture remains available for datagram timing exports.
* Start a new master with a balanced H.264 quick copy. In the browser, choose two HLS renditions from a supported master or compare two programs in one local multiplex.
* Save an active comparison and reopen its preview pair, picture differences and personal ratings in Report. View saved pair pauses both sources at their recorded times. After analysis the player returns to that pair if the timing and pair map agree.
* Reopen the selected full-file VMAF metric and scored row independently of the preview. Older reviews keep their original data.
* Use the current TapeDeck source for CLI transfer of these fields. The published 0.6.0 CLI predates this review format.

## VideoBench 0.6.10 · Perception Studio 0.6.0

* Switch tabs without moving the wooden shelf. Long reports remain accessible.
* Test the receive path with a five-second single-program or multi-program transport stream. Use UDP or RTP and inspect measured arrival intervals. The container test stays on loopback. The Mac also offers an explicit LAN multicast test. The hosted player can save a standalone Python sender.
* Keep validated broadcast and streaming settings with an eligible local tape. The Mac checks FFmpeg support and explains which settings need another encoder. Restoring a draft never launches a command.

## VideoBench 0.6.9 · Perception Studio 0.6.0

* Pick **Test Tapes** to see seven built-in examples, or **TapeDeck** to see your own recordings. Compatible saved clips get local previews. Analyzed tapes show their pictures on the labels.
* Each analysis tab has an icon. **LLM AI 🧠** selects a ready built-in writer, retains the conversation while checks finish and keeps drafts when you switch models. Optional style and prompt controls live below the chat. Apple Writing Tools has a separate dark editor.
* **Encode → Broadcast & streaming** adds 13 presets across six containers and six video codecs. Create an FFmpeg command in the browser or render directly into a new folder on a Mac with Homebrew FFmpeg. [See controls and limits](ENCODER-PLAN.md#delivery-editor).

## VideoBench 0.6.8 · Perception Studio 0.6.0

* In **LLM AI 🧠**, start with a topic or type a question. See which measurements are available and open a missing check without changing the defaults.
* Open **TapeDeck** above both tapes. Find **Encode**, **VMAF** and the **Analyzers** gear together below them. The VMAF tab still shows results.
* On iPhone, choose **LLM AI 🧠 → Source → Apple Intelligence**. Select the report and open Writing Tools from the system text menu.
* Use **Draft a post** with a writer to prepare a comparison for review. You control what gets shared.

## VideoBench 0.6.7 · Perception Studio 0.6.0

* On iPhone, open **LLM AI 🧠 → Select for Writing Tools** to summarize a copy of the report with Apple Intelligence. The source menu lists usable choices. Installing TinyBERT leaves your writer and draft alone.
* A selected MPEG-TS program can start AAC up to one audio packet after its picture. MP4 copies preserve that delay, even on a second encode.

## VideoBench 0.6.6 · Perception Studio 0.6.0

* Load one local clip for automatic inspection or add a second to compare. **Play both** takes priority. Use **Analyze** to apply changes. Turn off **Analyze on load** in Analyzers for manual operation. VMAF stays optional.
* Matched previews use a common sampling grid for selected MPEG-TS programs and encodes. FrameAlign checks neighboring picture order and follows confirmed runs on each side of an edit. Likely pairs are labeled separately and stay out of scores.
* Save a measured local pair in TapeDeck. Choose **Report → TapeDeck → View saved graphs** to inspect the full-file VMAF graph and export scores without recalculating. Older summaries remain readable.
* The browser and Mac player include the newer FrameAlign revision identified in Matcher source. The coordinated CLI and container release remains 0.6.0.

## VideoBench 0.6.5 · Perception Studio 0.6.0

* TapeDeck opens to **My tapes**. Choose your own reference and encodes, save a pair or reopen an experiment. **Test tapes** holds all seven optional examples, including single-program and multi-program MPEG-TS.
* **LLM AI 🧠** puts the answer first. Ask a question or choose **Summarize**, then expand **Sources** to check the readings. The native apps select Apple Intelligence when ready. TinyBERT stays available for searching existing notes.
* Inspect gap pictures and the largest preview difference directly in **Report**. Open the two-bitrate experiment there or follow a suggested plan from the AI tab.

## VideoBench 0.6.4 · Perception Studio 0.6.0

* Look for the brain while LLM AI prepares an answer. A pair of bubbling test tubes by the monitor lights up during comparison, audio preparation for VMAF and scoring. The progress bar still shows the measured work. Both indicators respect reduced motion.

## VideoBench 0.6.3 · Perception Studio 0.6.0

* Open **TapeDeck** to try heavy compression, six missing frames, a 200 ms audio delay or scaling from 720p to 360p. **Run demo** starts the compression test. Audio and VMAF run on the loaded files by default. The quick card is still available separately.
* Choose **Encode master** to test your own settings on the ten-second reel, or **Encode copy** for another generation. [See the pictures, timing and sources](DEMO.md).
* Each PK meter follows its own tape. Where live audio is available you can see peaks during the scan. Both meters update when the recorded levels are ready.
* Switch analysis tabs without stretching the monitor. The lamps track comparison activity. The VMAF strip shows which step is still running, including the wait for audio. Cancelling audio alone lets the queued score proceed.

## VideoBench 0.6.2 · Perception Studio 0.6.0

* Open **TapeDeck** or **Encode** above the tapes. Press **Play A**, **Play B** or **Play both**. Switching pictures keeps a measured comparison in place. Independent previews have separate timelines.
* Read audio peaks in dBFS and average preview brightness on each deck. A dash means the reading is unavailable. Direct playback can show peaks where the browser exposes the recording’s audio. Compare to measure the tracks separately.
* Choose **Add VMAF** to score completed files without opening a window. Follow the meter above the picture, cancel there or open the score to see its graph. Manual runs and saved report import remain under **VMAF**.

## VideoBench 0.6.1 · Perception Studio 0.6.0

* Open **Encode** and choose **Plan an FFmpeg recipe** for up to six renditions. Review the codec, size, frame rate, pixel format, preset, GOP, B-frames and audio. See [what runs here](ENCODER-PLAN.md).
* Keep a full-file VMAF summary with its two verified recordings. Save it even before comparing previews. Keep the separate report for individual scores. Restore the selected program from a supported local TS recording.
* Hide gaps while stepping through pairs. Show them again to return to the same unpaired picture before seeking elsewhere.
* Inspect a worker's encoder and pixel format support before queuing a recipe. The [worker guide](tools/VARIANT-QUEUE.md) explains how to check each host.

## Perception Studio 0.6.0

### VideoBench 0.6.0

* Keep compatible program audio on export, resume at a gap and recover a playable first SRT recording after an interruption. A short recording cannot establish why the sender went quiet.
* Compare two supported dark HLG MP4s with local decoding. Review measured compression and sync together in LLM AI 🧠.
* Use the native Rust tools for reciprocal picture checks above moving graphics. The optional FFmpeg setting `framealign=cli_defaults=1` uses standalone tracking on equivalent 8-bit input.
* Retry an interrupted TapeDeck backup after verifying the original recording.

## VideoBench 0.5.10 · Perception Studio 0.5.0

* Compare two local, compatible BT.2020 HLG MP4s using the decoded signal. This preserves detail that the browser can lose when it prepares dark pictures for display. The report identifies the HLG preview. It does not simulate HDR display brightness.
* If the decoder cannot confirm both tracks, the browser switches both decks to playback together. The matching rules and VMAF settings stay the same.

## VideoBench 0.5.9 · Perception Studio 0.5.0

* The Mac and command-line SRT receivers can keep a playable first recording when the sender goes quiet. A successful retry still supplies the entire replacement. Recordings from separate connections are never joined.
* Check the saved attempt and media length in the Mac delivery panel or the local arrival monitor. A timeout alone cannot tell you whether the connection broke.

## VideoBench 0.5.8 · Perception Studio 0.5.0

* Switch back to a saved comparison and open **Audio** to see its readings. Playback gives the first picture at a gap more time to load.
* Ask **LLM AI 🧠** about bitrate and A/V drift together. The answer keeps the measured values visible, explains relative timing and identifies missing readings. When a needed measurement is missing, the app skips the model request.
* Distinguish preview sampling gaps from proven frame loss. Check model suggestions against the report before acting on them.

## VideoBench 0.5.7 · Perception Studio 0.5.0

* In **File → Live Input** on Mac, enable **Retry once** to reopen a feed after an early SRT close, an expired rolling HLS segment or a confirmed interruption on an explicitly live RTSP stream. The [command-line receiver](tools/live-sample/README.md) uses the same rules. Only the new attempt supplies the recording.
* Check **Media length** when the app flags a short SRT sample. A quiet source and an interrupted feed can produce the same short recording. Try a longer window for more time to detect interruptions.
* Reject an RTSP clock that jumps behind the start of the recording. Normal 32-bit timestamp wrap remains supported.

## VideoBench 0.5.6 · Perception Studio 0.5.0

* Keep compatible AAC when exporting an H.264 transport program to MP4 in the browser. The completion message identifies the program and audio PID or explains why the copy has video only.
* The multiplex preview stays video only. Packet graphs still use the full original recording. Turn off audio copy under **Advanced settings** for a silent export.

## VideoBench 0.5.5 · Perception Studio 0.5.0

* When the browser misses pictures during a full local MP4 comparison, VideoBench can recheck both files on the device. It uses a new timeline only when it preserves the earlier timestamps and pairs and adds matches.
* Leave a pair unscored when the browser skipped both alternative pictures and the file check shows a conflicting match between the same two anchors. The report identifies these disagreements.
* Keep the first comparison available if the file decoder cannot read a source. The retry supports two SDR files or two HLG files.

## VideoBench 0.5.4 · Perception Studio 0.5.0

* Keep picture coverage and relative audio timing together when a question asks for both and the writer falls back to measurements.
* Explain that VMAF compares corresponding pictures, including compressed copies. Filter a misleading claim from the browser model that only identical frames qualify.

## VideoBench 0.5.3 · Perception Studio 0.5.0

* Default summaries keep the measured values and ask the built-in browser or Apple writer for an interpretation and a suggested check. A custom prompt or a typed question still uses the complete set of report readings.
* Reject answers that confuse A/V timing in milliseconds with frame rate. Keep the measured report available if a writer cannot produce a usable answer.

## VideoBench 0.5.2 · Perception Studio 0.5.0

* Ask questions or summarize measurements in the public player with a [paired Ollama computer](tools/PAIRED-NOTES.md). A trusted private HTTPS helper and one-time code are required. TinyBERT searches existing notes.
* Check for misleading claims about lost frames and compression. Review model answers alongside your measurements.
* Preserve compatible AAC and end timing for reordered variable-rate phone clips. Store large preview images more efficiently when saving comparisons in the browser.

## VideoBench 0.5.1 · Perception Studio 0.5.0

* The Mac picker names Apple Intelligence. Open Models to select it or find Ollama. Browser setup distinguishes built-in writing from note search.
* On iPhone, select a copy of the current question and measurements for Apple Writing Tools. Copy or share the text with your chat app. The original measurements and direct API review stay separate.
* The [0.6 field plan](ROADMAP.md#06--field-testing-and-everyday-reliability) starts with everyday recordings and live receiver tests. Mac SRT checks now test Homebrew and the bundled library independently.

## Perception Studio 0.5.0

### VideoBench 0.5.0

* Follow each explanation back to its measurements. Edit a task prompt, tune local Ollama inference and test a model on sample data. Optional external review lets you inspect the evidence and select individual pictures before sharing.
* Switch between encodes without losing your position in a gap. A repeated display of the same VMAF result keeps the conversation intact.
* On Mac, copying a selected transport program now checks the space needed for a quick encode separately from a batch job.
* TapeDeck adds storage setup, connection checks and verified backup with an independent restore path.
* The [suite manifest](suite.json) pairs the browser player, container image and Mac build 21.0 with TapeDeck 0.5.0. [Install or upgrade](INSTALL.md) and [reopen a saved experiment](tools/QUEUE-TAPE.md).
* FrameAlign, the WebAssembly matcher and FFmpeg PHAlign retain their 0.4.0 source revisions. [Review the native measurements](RELEASE.md#verification-scope).

## Perception Studio 0.4.0

### VideoBench 0.4.0

* **Full screen.** Use the corner icon or press F in the monitor. Separate Playback, Video and Audio controls let you switch the picture while listening to the same deck. Select Hide to inspect a paused picture. Tap to restore controls.
* **Check the pictures behind a gap.** Choose **Show gaps** and **Next gap**. The report distinguishes unresolved pictures from samples outside completed matching windows. A gap alone cannot establish a dropped frame.
* **Review measurements in Report.** The second tab, **LLM AI 🧠**, holds questions, answers and model setup. Choose Plain English, Scientific, Literary, Playful or Broadcast briefing. Local writers can add an optional automatic summary to Report.
* **Choose a local model.** Start Podman or Docker with [the helper](ANALYZERS.md#use-ollama) and `--serve`. On localhost or Mac, open **Models**, pick a Qwen or Gemma preset or a custom local model, then choose **Download and use**. [Private HTTPS pairing](tools/PAIRED-NOTES.md) ranks finding categories by default. Written answers require `--allow-answers` and an explicit request.
* The suite includes the 0.3.1–0.3.4 player changes below, including local report summaries, the expandable monitor and video-only browser encoding from a selected progressive MPEG-TS program. The Mac build number is 20.0. TapeDeck stays at 0.3.0.

### Native frame matching

* FrameAlign 0.4.0 and the Rust-backed FFmpeg `framealign` filter recover more picture pairs in short completed files with regional recovery enabled. [Try the commands](RELEASE.md#recover-pairs-in-completed-files). The browser thumbnail matcher and the C `phalign` filter have separate behavior.
* On [210 evaluation cases](https://github.com/groovybits/ffmpeg-phalign/blob/6a1047ff8f4dceaec238842520d7b53013d13b79/benchmark/experiments/studio04/RESULTS.md), coverage rose from 10,675 to 11,704 of 18,354 eligible pairs (58.16% to 63.77%). The 176 development cases gained another 1,399 pairs.
* Across all 386 comparisons, both tools kept the 20,412 earlier matches and added 2,428 with no wrong or duplicate pairs. All 70 cases with no targets returned no pairs. Of 33,719 eligible pairs, 10,879 remain unmatched. [Review the limits, CPU time and remaining misses](RELEASE.md#verification-scope).

## VideoBench 0.3.4

* **Ask about your report.** The measurements appear first. LLM AI 🧠 opens with a single action. Choose **Summarize** or type a question and choose **Send**. TinyBERT and paired Ollama offer **Find notes**. Read earlier answers and open supporting measurements without leaving the report. Only the current question and measured facts go to a selected on-device writer.
* **Step through previews.** Use the labeled buttons or focus the monitor and press ← or →. Each step pauses playback. Step by matched pair or include gaps to see each retained sample. Before inspection the original playback controls step in seconds.
* **Expand** puts the controls over the picture and fades them during playback. Pause to keep them visible. **Full** enters full screen and **Bench** restores the console. Mac build 19.4 includes the same player. Suite packages remain at 0.3.0.

## VideoBench 0.3.3

* **Encode a program from MPEG-TS.** Load a recording in A. For a multiplex, select the program and video PID, then choose **Encode to B**. The browser makes a video-only H.264 MP4 from the selected progressive video. Audio and transport measurements stay with the original recording.
* The encoder now reads presentation timestamps from the selected program instead of looking for an MP4 sample table. It checks the timestamps again during encoding and estimates only the final picture’s duration from the median interval. Compare reads both files directly so the browser display rate cannot skip pictures.
* [Check single-program and multiplexed inputs](tests/ui/ts-encode.cjs). Mac build 19.3 bundles this player and keeps its native encoder. Suite downloads remain at 0.3.0.

## VideoBench 0.3.2

* **Expand → Full → Back** changes the monitor size in place. Keep the same frame, playback speed, wipe position and sound selection. Tap or move the pointer to reveal hidden controls. Escape and × restore the bench. Where system full screen is unavailable, the player fills the browser window.
* **See what was checked.** The report separates unpaired pictures that entered a comparison from samples outside all completed matching windows. Neither count proves that a picture was dropped.
* [Repeat the monitor checks](tests/ui/monitor-size.cjs) and [check overlapping windows](tests/ui/window-coverage.cjs). These changes apply to the web player and Mac build 19.2. Suite packages remain at 0.3.0.

## VideoBench 0.3.1

* **Compare a phone recording with its encode.** The browser reads local MOV pairs and copies made in the player using the same FFmpeg decoder and picture fingerprints used by the offline quality check. This avoids gaps caused by missed screen updates. Both decks return to playback together if direct decoding is unavailable. The report identifies the fallback. VMAF remains optional.
* **Read the overview.** Report automatically summarizes the measurements, including preview coverage, comparable file bitrates and any full-file VMAF results. **Summarize report** works without a model.
* **Ask about the encode.** In **LLM AI 🧠**, an installed browser text model, Apple Intelligence in the native app or [local Ollama](ANALYZERS.md#use-ollama) can answer a question even with one finding. Local Ollama can also write summaries automatically if you opt in. TinyBERT searches existing findings. Measured notes remain available if a model fails.
* **Find your tapes.** Open TapeDeck → **Where are my tapes?** for instructions on browser storage, Mac folders and [private MinIO backups](INSTALL.md#choose-where-to-keep-a-tape).
* [Repeat the portrait, missing picture and HLG checks](tests/ui/phone-compare.cjs) with generated clips. Browser testing uses Chromium and WebKit. The Mac app uses the same interface and retains native decoding. The suite download stays at 0.3.0.

## Perception Studio 0.3.0

### VideoBench 0.3.0

* **Try a recorded program.** [Start with a five-second multiplex](INSTALL.md#test-a-recorded-program-on-two-workers), choose a program, make four encodes and reopen the verified experiment with TapeDeck 0.3.0. The example copies the chosen video to MP4 without re-encoding. It keeps the original recording intact.
* **Follow a transport error.** [Reproduce a real receiver window](ANALYZERS.md#repeat-the-recording-checks) with a generated stream. Inspect the affected PID without changing the selected playback program. Cancel or retry model ranking without losing the measurements.
* **Save a review.** The browser, Mac build 19.0 and player container now share the batch controls introduced in the 0.2.4 player update. FrameAlign and FFmpeg PHAlign use the same matching revisions as 0.2.3.

### VideoBench 0.2.4

* **Open the whole batch.** Choose **TapeDeck → Open folder** in the browser or **File → Open Local Tape** on Mac. Open a completed worker export to keep the master on A and switch between up to six encodes on B. The report follows the selected recipe and shows the number of attempts. Return to an encode to resume its comparison in the current session.
* **Pick up a review after quitting.** Choose **TapeDeck → Save review**, then reopen the same worker export. See the measurements for each encode, the last selected slot, cues and wipe. Compare again to return to your saved pair or gap when the timeline agrees. [What the review keeps](tools/QUEUE-TAPE.md#resume-a-batch-review).
* **Check every recording first.** Verify the recipe, master and each encode against the local queue index before changing decks. A separate export digest is optional in the browser. The Mac app opens verified recordings in a new window. [Instructions and limits](tools/QUEUE-TAPE.md).

## Perception Studio 0.2.3

### VideoBench 0.2.3

Start with **Run demo**. Watch the moving targets on the vintage test card. The clocks on the card show 24 fps source timecode sampled eight times per second. B softens the image and omits sample 10 at `00:00:01:03`. Choose **Show gaps** to see the missing picture and use the wipe to compare the fine lines. This is an illustration for comparing motion and detail, not a calibrated color reference.

* **Share the player.** The preview now shows the timed test card and live scopes from the demo. Search and social metadata use the same versioned image.

* **Inspect a recording.** See all PID traces together and follow a packet error into the picture and audio. Open the corresponding UDP or RTP arrival report. VideoBench links receiver timing to a recording only when the packet count and SHA-256 match. On Mac, use **Save IAT** to keep the timing report.
* **Plan the next test.** Choose **LLM AI 🧠 → Summarize → Plan an experiment**. Review the measurements, edit the settings and decide whether to run the test. A local model can rank findings. The measurements also work without it.
* **Run the batch.** Open **Workers** on a local queue server. Check progress, cancel or retry an encode and reopen completed variants with their recipe, tracks and cues in [TapeDeck](https://github.com/groovybits/tapedeck/tree/suite-v0.2.3). Each revision keeps its own files. Browser saves stay in their original profile.

[Run the worker interruption test](tests/queue/restart.py) · [Verify recovered pairs](tests/ui/queue-review.cjs) · [Check receiver timing](tests/ui/arrival-report.cjs)

## After 0.2.0

### VideoBench 0.2.2

* Open four instruments from the [Ensomnia Labs toolbox](https://ensomnia.net/lab/#tools). Older experiment links still work.
* Compare [PID traffic](tests/ui/packet-meter.cjs) across a whole recording with a stacked graph, overlay, mini graphs and a shared packet cursor. The single PID inspector remains available.
* Inspect the distribution of UDP and RTP datagram intervals in the native receiver and the [web report viewer](tests/ui/arrival-report.cjs). Plain TS files do not supply arrival times.
* Use [TapeDeck](https://github.com/groovybits/tapedeck) from source to bring all the [encodes from a queue](tools/QUEUE-TAPE.md#open-in-native-tapedeck) into a local Rust library.
* Compare three report search models on [24 reproducible questions](gsi-wasm/TRANSPORT.md). This tests finding the right note, independently of frame alignment accuracy.

### VideoBench 0.2.1

* [Checking a file against itself](tests/ui/identical.cjs) now verifies the entire local file in chunks even above 256 MiB. When preparation and start times agree, both decks use the same captured samples, including repeats. The report still discloses skipped capture frames.
* [LLM AI 🧠 on phones](tests/ui/gsi-browser.cjs) brings the answer and the first measurement into view. The report explains when a single finding needs no model to rank it.

* The player badge shows the update number and short Git revision on the Labs site and in the staged Mac app. Downloads still identify their coordinated suite.
* [Follow report findings](ANALYZERS.md#follow-a-finding) to the affected PID, packet or audio drift peak. Picture navigation requires a verified link. [Packet and picture check](tests/ui/transport-mac.cjs) · [Report navigation check](tests/ui/finding-navigation.cjs)
* The browser encoder checks compatible phone formats and H.264 settings. Errors identify the step that stopped. [Generated recording checks](tests/ui/phone-encode.cjs)
* A [private HTTPS player](tools/PAIRED-NOTES.md) can pair with Ollama. The [iOS target](desktop/ios/README.md) shares the Apple model bridge and is still in development.
* From source, [queue variants](tools/VARIANT-QUEUE.md) on two workers, retry interrupted jobs and [archive verified files](tools/QUEUE-TAPE.md) for TapeDeck. [Recovery check](tests/queue/variants.py) · [Reopen check](tests/queue/tape.py)

* **Show gaps** keeps the selected deck’s soundtrack playing through unpaired pictures. A frame pairing resumes without rewinding the audio. The soundtrack still stops at its actual end or the selected excerpt boundary. [Reproduce the check](tests/ui/gap-audio.cjs).

* Install [TinyBERT](ANALYZERS.md#search-a-report-on-your-phone) on demand for local English report search. Use WebGPU when its result agrees with the WebAssembly check. Reopen verified weights from browser storage or remove the model. Measurements remain visible if setup fails.
* Share the Apple model availability and ranking code between macOS 26 and iOS 26 targets. There is no App Store release yet.

* File checks start enabled where applicable. [Analyzers](ANALYZERS.md#set-up-your-checks) previews a preset or typed goal before applying it. Choose VMAF during a comparison or add it from the report. Live inputs skip offline scoring.
* **LLM AI 🧠** separates report review from MPEG-TS pattern detection. Device checks show a result on each attempt. Local installs can [start a small Ollama model](ANALYZERS.md#use-ollama) with Docker or Podman and use it to choose a first finding.
* Controls show press, focus and busy states. Speaker level shows a percentage. Resetting a deck already at zero preserves the analysis. Gap notes open the pictures and CSV exports acknowledge the request.
* WebKit can retry a supported SDR encode through the local decoder when the first path changes its color tags. The retry still has to pass color checks.

* Browser encodes now keep a compatible AAC track from the original MOV or MP4, including its timing. Choose silent output under **Advanced settings**. Each result reports what happened to the audio. [See the limits and packet checks](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser).
* The [feature guide](https://ensomnia.net/lab/features/) groups 12 tasks by what you want to check.

## 0.2.0 · First stable suite

* [Open the player](https://ensomnia.net/lab/videobench/) to compare encodes, review gaps, score finished files and inspect MPEG transport recordings.
* [Install locally](INSTALL.md) with Docker or Podman, or build Mac 18.0 from source. [Save an experiment](EXPERIMENTS.md) and check both results after reopening it.
* **Perception Studio** from Ensomnia Labs brings together **VideoBench** and **TapeDeck**. The Mac app keeps the VideoBench.app path. Existing tapes, result formats, models and the two [RC1 matching engines](tests/suite/RC1.md) are unchanged.

## RC1 · Frame matching review

* Replayed 386 fixed comparisons with the Rust CLI and the FFmpeg framealign filter. All ordered traces reproduced. The matching code and package versions stayed fixed.
* [Run the independent review](tests/suite/RC1.md) with the two held-out sources. It found 3,625 of 5,978 original picture pairs and left 2,353 unanswered. It returned no wrong or extra pairs on those clips.
* [Install or roll back](INSTALL.md) using the coordinated source and container tags. The local Mac build is 17.0.

## Beta 16 · Install and recover

* [Install the suite](INSTALL.md) from a numbered release, check the four versions and verify a saved experiment after an update. The guide covers Docker, Podman, local MinIO, the Mac build and both command-line packages.
* Cancel now stops a pending **Delete all** in Saved results until the browser commits the deletion. Completed deletions cannot be undone. Open decks, TapeDeck and the original files are separate.
* [Storage checks](tests/ui/result-store.cjs) cover cancellation before the database opens and after the browser queues the write. They check all six saved results and a completed deletion.

## Beta 15 · Live inputs and storage

* One [player image](HOME.md#capture-a-feed) includes bounded UDP, RTP, SRT, HLS and RTSP receivers, a timing viewer and a loopback check. The regular Mac app bundles its own SRT caller.
* [Rehearse a handoff](README.md#rehearse-a-handoff) on two recordings. Delay guidance requires a shared time origin and consistent recent matches.

* The [Mac app](desktop/macos/README.md#monitor-a-live-transport-stream) adds File and Live inputs, a cancellable UDP, multicast or RTP capture, live timing and traffic graphs, and a separate way to open the finished sample for program playback or packet inspection. The original file window retains both decks. VMAF remains offline.
* The native [transport sampler](tools/transport-iat/README.md#inspect-the-arrival-timeline) now reports quarter-second windows. Compare delivery timing with TS packet counts, transport errors, continuity errors and RTP sequence gaps. Empty intervals remain unknown.
* [Generated loopback checks](tools/transport-iat/loopback.py) compare the window totals with the entire flow and verify the saved TS bytes. The browser uses completed recordings.

* [TapeDeck 1.6.0](https://github.com/groovybits/hls-video-gallery/blob/suite-v0.2.0-beta.15/tools/tape-archive/STORAGE.md) adds verified local storage and an optional MinIO service for S3 archives for samples and tape folders.

## Beta 14 · Saved experiments and exports

The browser and Mac build 14.0 include the four development steps below. The underlying FrameAlign, FFmpeg PHAlign and archive package versions are unchanged.

## Beta 14.4 development · Check a rendition before saving

* [Compare finished copies](EXPERIMENTS.md#check-an-export) against shape, size, audio and separate caption track requirements. Show measured coverage and preview error alongside missing evidence.
* Keep draft text separate for each copy. LLM AI 🧠 uses local rules to suggest a setting and add measured details to a draft.
* Require fresh approval after changes. Save the chosen MP4 and a separate review with its digest. No external posting.

## Beta 14.3 development · Reversible decisions

* [Edit reference A](EXPERIMENTS.md#review-a-cut-without-changing-the-master) with measured cues, explicit approval, undo and a silent preview. Review candidate breaks and possible B coverage of an A gap before making a decision.
* Export an approved local timing list. [Render a new MOV](tools/render-edits.py) from a supported master with exact video and audio boundaries. The original is never rewritten.
* [End-to-end fixture](tests/ui/edit-render.cjs) verifies 24 reordered pictures and 44,100 audio samples. [Safety checks](tests/quality/render-edits.py) cover uncertain edits, existing destinations and interrupted writes.

## Beta 14.2 development · Blind picture review

* [Compare blind](EXPERIMENTS.md#compare-blind) in the shared web and Mac player. Review two measured copies of the same reference picture, score each from one to five, keep ties, add notes, repeat with randomized labels and reveal when ready.
* Leave missing and unsampled positions visible. Keep review votes independent of the matcher and export them separately. Switching slots preserves the session. Updating a measurement retires the previous review.
* Compare coverage and preview error by marked scene. Check measured file bitrate, runtime or preview error against a limit. Existing tapes without elapsed time remain readable.
* [Generated browser checks](tests/ui/experiment.cjs), [Mac checks](desktop/macos/tests/tapes/run.py) and [clock tests](tests/quality/blind.mjs) cover score disclosure, incomplete inputs, local tape recall and exact reference alignment.

## Beta 14.1 development · Paired TapeDeck experiments

* Start with a master and choose two target rates in the browser, or set up two variants on Mac. [Keep both copies](EXPERIMENTS.md#keep-both-encodes-in-tapedeck) with their actual settings, sizes, start points and preview measurements.
* Reopen either variant and save a new experiment without losing either report. Changing one B start invalidates that comparison alone. Keep coverage and missing measurements visible.
* Existing single-deck and active A/B tapes still open. Check the [browser experiment](tests/ui/experiment.cjs) and [Mac folder tests](desktop/macos/tests/tapes/run.py).

## Beta 13 · Decks, analysis and experiments

* See the state of A and B on the Report tab. Start the demo, inspect a single clip or compare both from there. Jump to the next missing program on a multiplex. Find the same TapeDeck name in the browser, on the phone layout and in the Mac app.
* Save both results together and review blind in the [next planned beta](ROADMAP.md#beta-14--saved-experiments-and-exports).

The coordinated release includes the browser and Mac changes below. [Inspect unpaired pictures](ANALYZERS.md#inspect-gap-pictures), [choose a transport program](ANALYZERS.md#choose-a-transport-program) or [compare two bitrates](EXPERIMENTS.md#test-two-bitrates). The shared Mac build is 13.0. FrameAlign and FFmpeg PHAlign retain their Beta 12 source revisions.

## Beta 13 development · Transport program selection and Mac 12.12

* Inspect and compare compatible local MPEG-TS recordings in the browser. A deck with one video selects it automatically. Choose a program and PID independently for each multiplex. Original packet graphs remain available. Changing the video clears the earlier comparison and score.
* Run offline VMAF on the selected picture streams. [Decoder copy limits](ANALYZERS.md#choose-a-transport-program) describe audio, capture boundaries, ancillary data and file identity.
* Open **Analyzers → Set up a local model**. Supported browsers offer explicit installation and progress. Supported Macs can use the Apple on-device text model to prioritize existing observations. Measured reports work without either model.

## Beta 13 development · Visual gap review and Mac 12.11

* [Inspect a gap](ANALYZERS.md#inspect-gap-pictures) on the web and Mac. LLM AI 🧠 shows the selected preview, its verified neighbors, the largest regional luma changes and the shift in deck timing.
* Ask an installed image-capable browser model for a separate suggestion. The original measurements stay visible if no model is available. Changing pictures discards any pending suggestion.

## Beta 13 development · Unpaired playback and Mac 12.10

* **Show gaps** plays the available preview pictures between matches and at either end. It starts on for file comparisons with gaps. Turn it off to step through accepted pairs only. The demo starts in pairs-only mode.
* Select a missing position in **Cadence** or use **Next gap** to inspect it in the monitor. A one-sided picture fills the screen. When both decks have extra pictures, the wipe walks them in order within that gap. Their relative timing is unknown. The amber label marks these views as unpaired.
* Unpaired views have no difference image or pair score. They do not add matches to CSV, ratings, experiments or VMAF. A capture gap cannot reveal pictures the decoder did not deliver. [Check both deck orders](tests/ui/gap-playback.cjs).

## Beta 13 development · Two-bitrate experiments and Mac 12.9

* Open **LLM AI 🧠 → Summarize** to inspect the largest paired preview RGB difference, both timestamps, hash distance and coverage. Capture warnings prevent a proposed test. Unpaired samples remain visible.
* [Review two rates](EXPERIMENTS.md#test-two-bitrates) and choose when to run. The browser handles full files. Mac and CLI recipes also support whole-second intervals. Each copy has its own download button.
* Save the measured pair and both rates with a local tape. Reopen it to review the recorded evidence or export a recipe. Old tapes stay readable. [Browser checks](tests/ui/experiment.cjs) and [Mac tape checks](desktop/macos/tests/tapes/main.swift) use generated controls.

## Beta 13 development · Your video lab and Mac 12.8

* Use [Tools & setup](https://ensomnia.net/lab/videobench/tools.html) to try a bitrate comparison, explore recorded signal measurements or reopen media in TapeDeck. All four setup and report links are available on phones.
* The web and Mac players share the compact **Light, sound, context.** header. Link previews describe the current tools and retain the existing artwork.
* The [experiment guide](EXPERIMENTS.md#try-one-change-at-a-time) separates manual recipes and measured observations from [planned suggestions](ROADMAP.md#beta-13--decks-analysis-and-experiments). Frame matching, scoring and encoder settings are unchanged.

## Beta 13 development · Phone encoding and Mac 12.7

* [Encode a phone MOV](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser) directly to B. The browser reads standard QuickTime rotations, turns the picture upright and fits 4K video into an HD copy. H.264 and HEVC inputs retain their presentation intervals. The result is a video-only H.264 MP4.
* Keep the H.264 sequence header and MP4 color tags consistent. An HLG copy keeps the base signal at 8 bits. The browser can compare it to the original in the separate [HLG diagnostic](NATIVE-VMAF.md#phone-recordings).
* [Generated encoder checks](tests/ui/phone-encode.cjs) cover variable timing, translated quarter turns, raw H.264 color tags, cancellation and unsupported transforms. [The phone workflow](tests/ui/phone-vmaf.cjs) exercises **Replace B → Run VMAF**. Mac 12.7 bundles the same player and keeps the native encoder.

## Beta 13 development · Phone VMAF and Mac 12.6

* [Score portrait video and quarter-turn MOV recordings](NATIVE-VMAF.md#phone-recordings) using the displayed picture orientation. The automatic scoring grid fits up to HD and keeps portrait clips upright when reducing long comparisons. Input sizes now include UHD.
* View the applied rotation and scoring grid. Identical files can share a browser decoder when the matched indices agree. Scores still come from the matched pictures. [Generated checks](tests/ui/phone-vmaf.cjs) cover same-file scoring, an upright encode, a refused 45° transform and a rotated 10-bit HEVC HLG recording.

## Beta 13 development · Scene review and Mac 12.5

* Open [Picture → Review markers](ANALYZERS.md#review-markers) to jump between short repeats, inspect possible breaks or review a brief change. Unpaired pictures stay visible on their own clock. Export the evidence and available partner times as CSV.
* [Generated comparisons](tests/quality/scene-review.mjs) and a [narrow-screen player check](tests/ui/scene-markers.cjs) cover missed partners, false alarms and clock gaps. Scoring stays unchanged.

## Beta 13 development · Recorded transport defaults and Mac 12.4

* Turn on packet analysis, audio and drift checks, and LLM AI 🧠 error hints for local TS recordings. Respect manual choices for the rest of the session. Audio requires a playable track.
* In MPEG-TS, queue optional full-file VMAF with a browser scan or a Mac comparison, or choose **Run VMAF** afterward. A browser packet scan can score two compatible originals even without preview playback. Live inputs never start VMAF.

## Beta 13 development · TapeDeck and Mac 12.3

* Open **Tapes** to use TapeDeck on the web and Mac. Public HLS links, local tape IDs and stored reports are unchanged.
* List the four coordinated tools and their pinned sources with `python3 -IB tools/suite.py --list`. Use the tools in the original tag to verify releases older than Beta 8.

## Beta 13 development · Analyzer preview and Mac 12.2

* [Choose analyzers](ANALYZERS.md) before comparing clips. Review suggested switches, skip scans, measure audio or run a separate offline VMAF pass. Show available readings together in Report.
* Navigate recorded program PIDs, packet counts, clock-based rates and transport flags. Review 10-second preview thumbnails and inspect sampled cuts and flashes.
* Add optional LLM AI 🧠 transport hints and evidence-based notes. Compare local model choices on generated fixtures.
* Sample one explicitly chosen feed with the native [UDP/RTP](tools/transport-iat/README.md) or [HLS, RTSP and SRT](tools/live-sample/README.md) command. These tools preserve TS payloads within their documented profiles. The suite tag remains Beta 12.

## Beta 12 player update · Mac 12.1 and browser

* [Measure more local file types](NATIVE-VMAF.md#which-clips-work) through the extended decoder. Check MOV, MKV, WebM and supported broadcast recordings without making another lossy encode first.
* Read up to 4,096 frame positions per file. Use a reduced working grid for long comparisons and show it with the measured format. Keep real gaps and report scored pairs.
* Keep enhanced tracking on Mac above 2,048 frames. Only the extra regional pass stops at that limit. Check the boundary with `cd desktop/macos && sh tests/scaled/check.sh --long-profile`.
* Label HLG base-layer comparisons separately. Decline mixed HLG and SDR inputs and unsupported transfers.
* The coordinated Beta 12 tag keeps the earlier Mac 12.0 and browser input profile. This follow-up changes the player and its scoring helpers. The matching engine and filter versions are unchanged.

## Beta 12 · Picture and audio instruments

The coordinated build includes the development steps below. [Try the two resolutions](https://ensomnia.net/hls-video-gallery/bench.html#tape-alpine), review [the format checks](tests/broadcast/BROADCAST.md) and read [the measurement limits](PICTURE-QUALITY.md).

## Beta 12.5 development · Locate picture defects

* [Jump to near-black and still intervals](PICTURE-QUALITY.md#locate-picture-defects) in the preview and export each run with its deck and pair status. Gaps and insufficient history stay visible.
* Review levels, possible precision loss and a sampled estimate of blocky regions on each original. Check three consecutive accepted pairs for reduced edge contrast and trailing detail. These indicators leave the alignment and quality scores unchanged.
* In the Mac MPEG-TS panel, follow a selected program from a matched moment to the original video packet. Unknown positions stay blank. [Check the generated input matrix](tests/broadcast/BROADCAST.md) and [replay the CAMBI graph test](tests/ui/cambi.cjs).
* Include the motion helper in the Mac bundle and allow single-video MXF with a leading header partition in local CLI comparisons.

## Beta 12.4 development · Review the presentation clock

* [Check exact or nearby timestamps](PICTURE-QUALITY.md#review-frame-rate-changes-and-gaps) with the comparison CLI. Review clock gaps, variable frame rates, likely rate omissions, repeated selections and accepted display time without altering the scoring map.
* Use `--match-profile scaled-vmaf` to reproduce the native scaled player’s matcher settings in CLI comparisons. On Alpine Light the option recovered the same 138 pairs and distances as the Mac, with 54 pictures left unpaired. Default settings remain unchanged.
* The [Alpine Light example](https://ensomnia.net/hls-video-gallery/bench.html#tape-alpine) now supports the full 360p and 180p demo files in the hosted VMAF player. Choose **Load both → VMAF → Run VMAF**.

## Beta 12.3 development · Scaled VMAF in the browser and Mac 11.5

* Run offline VMAF on differently sized MP4s. Fit the encode to the reference display by default and score only matched pictures. The [size budget](NATIVE-VMAF.md#which-clips-work) covers both complete Alpine light clips.
* Record missing-color assumptions, working size, source hashes and ordered pairs. [Replay a browser map natively](NATIVE-VMAF.md#compare-the-same-frames) to separate pair selection from scoring differences.
* Inspect source precision evidence and matched-pair PSNR in the [CLI picture comparison](PICTURE-QUALITY.md). VMAF inputs remain 8-bit.

## Beta 12.2 development · Picture preparation on Mac 11.4 and the CLI

* Fit both inputs to the reference display or an explicit target in [Size & luma](PICTURE-QUALITY.md#compare-different-picture-sizes). Record the crop, scaling kernel, aspect ratio and added borders.
* Choose the range per deck. Preserve the original Y extrema and counts outside the declared range in CLI reports. Flag missing tags and stop unsupported HDR conversions.
* Inspect the preparation in Cadence and the pair CSV. Keep each B slot’s crop and range. The VMAF dialog directs users comparing the differently sized demo videos to **Compare clips**.

## Beta 12.1 development · Field preparation on Mac 11.3 and the CLI

* Choose the field order independently on A and B. Keep one picture per frame or inspect both fields in sequence. Follow the source time and retained field in Cadence and the pair CSV.
* Use [framealign-lab --compare](PICTURE-QUALITY.md#compare-interlaced-and-progressive-video) on two local files. The result keeps the original clock for every picture, including unpaired pictures.
* Changing the field mode invalidates stale results. Each B slot recalls its own choice. Identical files with different processing go through separate decodes.
* Field comparisons use the same preview conversion on both decks. Mixing FFmpeg with the system display conversion could leave matching pictures unpaired.
* Progressive pictures bypass BWDIF. Mixed scan flags, repeated fields and ambiguous field timing stop preparation with an explanation. VMAF stays separate from field previews.

## Beta 11 · Transport graphs and Mac 11.2

* Open a recording to graph packet share and program clock spacing. Red markers locate multiplex errors. Switch programs and PIDs without reloading the file. The web bench and Mac use the same local scanner.
* Mac inspects the original TS during playback preparation. The **Scan A** and **Scan B** controls also work without a playable video codec.
* The [paired reader](transport/COMPARE.md) accepts two selected services in a single multiplex or separate recordings. It counts complete packets and fingerprints the entire file, including an incomplete final packet.
* [Generated checks](transport/prove_mpts.py) retained all 50 pairs after programs and PIDs changed. Different pictures from the same multiplex yielded zero pairs in both directions.

## Beta 11 · Player update and Mac 11.1

* **Tapes** opens the local shelf in the web bench and the native folder controls on Mac. The browser archive remains on this device. Saved public examples can still open in another window.
* The **MPEG-TS** tab shows the program and video PID for each report. The **VMAF** tab shows coverage, mean scores and an overview of NEG scores. Clear now also works with a saved report and no media loaded.
* **Encode to B** shows the current stage, elapsed time and measured progress. The Mac app identifies the active copy in a batch. A completed transfer reaches 100% when B is loaded.
* **Run VMAF** shows a progress indicator and a visible reason if scoring stops. A failed retry preserves the previous result and labels it as such. VMAF still runs only on completed local files on request.
* [Open a recorded MPEG-TS program on Mac](desktop/macos/README.md#open-a-transport-recording). Choose a supported program and audio track for a temporary MP4. The original recording stays untouched. If the Mac decoder needs a converted preview, the app asks first and keeps the preview out of VMAF and encoding.

## Beta 11 · Recorded MPEG-TS inspection

* [Follow audio timestamps and table errors](transport/FILE-EVIDENCE.md) in Streams. Select a track on each deck, compare the first verified audio times relative to a matched picture pair and jump from a flagged section to the nearest recorded picture. These checks leave unpaired pictures visible.

* [Inspect digital caption services](transport/DIGITAL.md) alongside CC1–CC4 in Streams. Compare supported CEA-708 text, timing, style and window positions, step through packet loss and recovery, and read transcripts at small screen sizes. Program maps now show signaled teletext pages and ancillary PIDs. OP-47 payloads remain unverified.

* [Compare CEA-608 captions](transport/CAPTIONS.md) under Streams. Step through CC1–CC4 on recorded AVC or HEVC, check timing, words, placement and style, and preview supported AVC pictures from verified local recordings. Caption text requires an explicit export option.

* [Trace AVC and HEVC metadata](transport/SEI.md) in Streams. Step through recorded messages on paired or unpaired pictures. A generated transcode retained all 25 picture pairs while intentionally stripping the metadata. Caption markers identify carriage only.

* Compare [recorded SCTE-35 cues](transport/CUES.md) in Streams and on the command line. Inspect packet spans, repeats, cancellations and missing commands. A timing difference requires a consistent clock offset from matched pictures. Cues alone cannot establish that an ad aired.

* Add two independent development checks. [Replay accepted pairs](tests/quality/REPLAY.md) from the original files through native VMAF, compare decoded picture bytes in Chrome and [encode a generated MP4](tests/browser-encode/README.md) in offline Chrome. The direct player now supports [local browser scoring](NATIVE-VMAF.md) and silent H.264 copies.

* Open a [transport report](transport/COMPARE.md) under **Streams**. Step through accepted pairs or unpaired spans, inspect each packet and its original timestamps, and check the two source files locally. Select a packet on either graph to locate the nearest picture. Inspect PID counts, table changes, transport errors and raw program clocks. Confirm continuity before measuring packet rates.

* [Trace a picture to its source packet](transport/README.md) on two short MPEG-2 recordings. The optional Rust tool reports programs, PID counts, transport errors, clock segments and measured rates. The example keeps unpaired pictures and missing or ambiguous timestamps visible.

* Explain when a source file or its metadata changes during encoding. Both command-line runners stop before saving a completed run and suggest retrying in a new folder after the master finishes syncing.

## Beta 10 · Shared player update for phones and Mac

* Open **Encode** or **VMAF** directly above the decks on narrow screens or beside Analysis on desktop. Choose the source files inside either panel.
* [Encode to B](EXPERIMENTS.md#plan-encodes-from-a-phone-or-browser) creates one silent H.264 copy in supported browsers. The Mac app can create up to six variants locally. Keep the original in A, compare the copy or save the active MP4. Advanced settings still export reusable recipes.
* [Run VMAF](NATIVE-VMAF.md) on compatible local clips using WebCodecs and libvmaf in WebAssembly in the browser or native tools on Mac. Inspect matched pairs, export CSV or JSON and reopen a saved report.

## Beta 10 · Encoding experiments

* Include the link preview image in the home container. Check the static player at image build time.
* [Scale individual variants, convert frame rates and add AAC](EXPERIMENTS.md#scale-change-frame-rate-and-add-audio) with separate source and output clocks. Export requested settings, measured dimensions, audio details and picture counts.
* [Choose H.264 or HEVC and 8- or 10-bit 4:2:0, 4:2:2 or 4:4:4](EXPERIMENTS.md#choose-a-codec-and-pixel-format) per encode on Mac or CLI. Check installed formats before the batch and verify each output with FFprobe. Older recipes retain their defaults.
* [Select CRF or a target bitrate](EXPERIMENTS.md#compare-quality-and-bitrate-settings) per encode. See measured file rates beside requested settings in Mac and CLI results.
* [Select a clip or the whole master](EXPERIMENTS.md#select-a-clip-or-a-full-master) from the Mac or CLI. Preserve source gaps and selected clocks, reject oversized intervals before encoding, and withhold deltas between different windows.
* [Compare B-frame settings](EXPERIMENTS.md#compare-b-frame-settings) for each x264 variant on the Mac and command line. Keep the preset default, disable B-frames or set a limit from 1 to 16. Save the choice with the report and reuse it when repeating a run.
* [Repeat a saved experiment](EXPERIMENTS.md#repeat-a-saved-experiment) using **File → Repeat Encoding Experiment…** on the Mac or `framealign-lab --from-run` in a shell. Check master files by content, reuse or change settings, and save deltas in a new folder. Record encoder and matcher arguments without local paths. Compare signal changes only for identical pairs and clocks.

## Website · Link previews

* [VideoBench](https://ensomnia.net/lab/videobench/) now shares a view of the working demo with its A/B wipe, tape decks and video scopes. [Render the card](tools/render-share-card.cjs) from the bundled demo without personal media. Earlier article images remain available.

## Beta 9 · Playback and matched quality

* Beta 9 release checks use automated playback, decoder and export tests. Physical device testing is outside the release criteria.
* [Skip empty edits on the Mac](desktop/macos/README.md#empty-edits-and-real-black-pictures). The comparison now keeps the first recorded timestamp even when AVFoundation draws a black placeholder before the first picture. Recorded black frames stay in the report. Added tests for delayed tracks and [PQ and HLG rejection](NATIVE-VMAF.md#reproduce-the-checks) in the SDR scoring profile.
* [Save a local tape on macOS](desktop/macos/README.md#local-tapes-on-the-mac) and reopen the active clips with their cues and preview warnings across launches. A fresh comparison uses the native decoder. The app now resolves temporary bundle paths consistently and waits for the shared player to be ready before offering saved clips.
* [Save the selected files](tools/tape-window/README.md#reopen-the-active-files) even when the decoder needs a different media type. Check older unnamed video copies before opening either deck.
* Keep [capture warnings and source times](tools/tape-window/README.md#saved-capture-warnings) when saving, reopening and exporting a tape. Distinguish a missed browser callback from a gap in the source.
* Keep B audio running through a [brief one-pair lag](tests/ui/PLAYBACK-LAB.md#one-short-change-in-timing) at normal or double speed when both neighbors agree. Show both timing changes and preserve real edit cues. Added a [muted audio test](tests/ui/rendered-audio.cjs) that checks the rendered tones and silences.
* Restore the selected comparison on both input and change events. Hold numeric fields steady as the graph cursor moves. Verify with [tape recall](tests/ui/variant-recall.cjs) and [layout checks](tests/ui/steady.cjs).
* Follow the audible decoder during continuous playback. Avoid redundant speaker restarts and repeated follower seeks. See the [delayed decoder test](tests/ui/stutter.cjs).
* [Wait for queue and decoder completion](tests/ui/commit-comparison.cjs) before saving results. Preserve partial-preview warnings and exclude partial results from automatic recall.
* Added [matched VMAF](NATIVE-VMAF.md), full-file checks, model plots, gaps and CSV and JSON exports. Browser scoring requires a native report.
* [Check playback retries](tests/ui/CAPTURE.md#lose-one-callback-on-a-separate-file) against exact picture IDs and CSV times after a lost callback. Test a second loss, a changed picture and a real source gap separately.
* Build the [tape preview](tools/tape-window/README.md) from the current player, reject incomplete saved comparisons and check that a failed save leaves no partial tape.
* Clarified planned transport and caption features in the [roadmap](ROADMAP.md).

## Development · Working pictures

* Added [generated format checks](tests/broadcast/working_picture.py) and [acceptance criteria](PICTURE-QUALITY.md) for scan, size, range, precision and scoring. The shipped Beta 8.1 player and native binaries are unchanged.

## 0.2.0-beta.8.1 · Stable playback layout and encode recall

* Graphs reserve room for changing labels. Long encode names stay inside the source decks on narrow desktops.
* Source playback follows the audible deck. The other decoder can catch up while muted. While reviewing results, picture gaps remain visible without forcing a sound seek for every skipped picture. Demo tone changes use brief fades.
* Choose up to six local encodes in B. Switch back to a completed comparison to restore its graphs, position and export. The Mac preview remembers comparisons in that window.
* In a secure browser, **Saved results** can keep individual results including preview images, measurements and personal ratings on the device. Save each result explicitly. Reopen with the same two files and timing settings. The browser may evict this data. Use CSV for a separate record.

The suite tags the same FrameAlign 0.3.0-beta.8, FFmpeg PHAlign 0.2.0-beta.8 and HLS Video Gallery 1.5.3 sources. Matching and native installs are unchanged. This prerelease covers player behavior. Mac builds remain local previews. Playback tests do not establish audio quality on every device.

## Beta 8 · 0.2.0-beta.8

* [Independent output checks](https://github.com/groovybits/ffmpeg-phalign/blob/5207c1717d9a778e74d006c3a26dbacbbceddac9/verify_drain.py) cover the one-sided trim fix, empty results and input limits.
* Rebuilt the WebAssembly player and Mac build 8.0 sources. The four-project release includes HLS Video Gallery 1.5.3.

* [Tape shelf](tools/tape-window/) preview for public HLS pairs and opt-in browser-local saves, including cues and reports. The active release set moves to four components from Beta 8. Earlier manifests stay intact.
* Step 8.3 [clock and field checks](https://github.com/groovybits/ffmpeg-phalign/blob/15a605d6211cfb3ac33101966c69b736b1a0634f/verify_clock_runs.py) passed. The [timeline report](https://github.com/groovybits/ffmpeg-phalign/blob/98c30c93313a3710777e675a153ecb08040bf8e7/verify_timeline.py) from step 8.2 shows quiet intervals, repeated thumbnails and clock changes beyond an export limit. This is available in the paired native development builds.

* [Export controls and unmatched ranges](ROADMAP.md#beta-8--functional-repairs-and-clear-results) are available in the native development builds. The public player remains on Beta 7.

## Beta 7 · 0.2.0-beta.7

* [FrameAlign 0.3.0-beta.7](https://crates.io/crates/framealign/0.3.0-beta.7) and [FFmpeg PHAlign 0.2.0-beta.7](https://crates.io/crates/ffmpeg-phalign/0.2.0-beta.7) are on crates.io. Both downloaded archives match the reviewed packages. FrameAlign provides the library and CLI. The FFmpeg filters require a paired FFmpeg build.

* Reuse a verified reference when switching B. Keep per-encode cue points and export individual ratings separately.
* Inspect picture and audio readings at their timestamps. Gaps in a series stay visible.
* Fix native picker recognition when WebKit rounds modification times. Retry interrupted browser capture when the window returns.
* Try [saved local experiments](EXPERIMENTS.md) from the Mac menu or CLI companion. Keep each run in its own folder. Experiment validation is planned for Beta 9.
* Plan clearer reports, clock checks and playback fixes for Beta 8, experiments for Beta 9, transport, splice and caption inspection for Beta 10, A/V measurements for Beta 11, scene and encoder review for Beta 12, live feed rehearsal for Beta 13 and installation checks for Beta 14. The [release plan](ROADMAP.md) retains the fixed benchmark and five-project release.

* Add the [local AVC control](tests/ui/PREVIEW.md), isolate direct reads in a worker, discard failed batches and label playback fallback.
* Clear the download state on cancellation. Check real picture and sound CSVs with [the phone kit](tests/ui/IPHONE.md).
* Pin both candidate Rust sources and the matching browser rebuild. Share the development player with macOS preview 7.1. See [release notes](RELEASE-NOTES.md).

## After Beta 6

* [Check the five projects, both Rust packages, command-line tools, Mac player and public assets together](tools/RELEASE-SYNC.md). [Homebrew recipes](https://github.com/groovybits/homebrew-ensomnia) are available for the released command-line pair.
* [Reproduce a recorded handoff](examples/README.md). Both native interfaces measured 300 ms. The two-second switch preserved every picture, picture timestamp and PCM sample. A separate 100 ms sound error blocked the join.

* [Recheck edit endpoints](tests/ui/BOUNDARY.md#checking-the-picture-at-the-edit). The test-only trial recovered the remaining directional difference at a cut, plus one pair per direction at an insertion.
* Recheck muted deck timing briefly when the Mac window becomes visible again. [Playback controls](tests/ui/source-resume.cjs) cover 24 cases. This affects source playback only.

* [Explain browser capture warnings](tests/ui/CAPTURE.md#what-the-browser-counted). Show retained samples, browser counts, callback gaps and drops separately. Keep both CSV warning columns and every previous retry rule.

* [Test nearby edits at window boundaries](tests/ui/BOUNDARY.md). The experimental retry preserves the real cut and checks proposed matches in both directions. It runs only in the test harness.

* Local clips chosen through the Mac app can now use the macOS decoder to continue comparison while the window is covered. The desktop transport tracks playback while hidden and cues the decks on return. Browser-only capture still stops on a hidden tab.
* [Recheck the Firefox warning columns](tests/ui/CAPTURE.md#firefox-capture-warning-checks). All eight CSV comparisons agreed on the revised build. Keep the earlier failures and the unresolved WebKit counter discrepancy in the test history.

* [Record four Firefox repeats](tests/ui/CAPTURE.md#results-on-december-22) with 32/32 pictures on both fallbacks. The two warning columns still varied in four of eight export comparisons. Three separate cut and hold runs retained all 27 eligible pairs in each direction.

* [Verify pictures as well as browser timestamps](tests/ui/CAPTURE.md#verify-the-picture-behind-each-firefox-timestamp). Wait for the opening picture on short local files, handle provisional callbacks and require retries to preserve earlier timestamps and pixels. Check real repeated frames, cuts, unrelated clips, cancellation and playback fallback separately.
* [Generate a physical iPhone test kit](tests/ui/IPHONE.md) with independent starts, an audio delay, a twelve-frame cut and expected pair maps.

* [Check the published Podman images and rollback](tests/queue/PUBLISHED.md) using versioned assets, one and three queue slots and fixed resource limits.

* [Run the MP4 index worker with the player](tests/ui/CAPTURE.md#feed-the-worker-index-to-the-player) in desktop tests. Check late portrait selections, drift exports and a single clean decoder restart after an incomplete packet. Keep ordinary playback differences visible.

* [Check decoder fallback and cancellation](tests/ui/CAPTURE.md#exercise-fallback-after-an-unsupported-track-or-partial-decode). Record differences between browser timestamps, sampled pixels and exported pairs. Firefox playback can repeat a picture while advancing the clock.
* [Compare MP4Box.js packet tables](tests/ui/CAPTURE.md#read-an-mp4-packet-table-in-a-browser-worker) and decoded picture numbers against FFprobe and the generated sequence at the start, after a late seek and after a backward seek.

* Compare [the 59.94 fps picture and sound graphs](tests/ui/CAPTURE.md#check-the-5994-fps-picture-and-sound-graphs) with FFprobe timestamps and a separate FFmpeg audio measurement. The packet experiment runs only on generated fixtures in a local browser test.
* [Check original playback of 10-bit HDR-tagged signals](tests/ui/CAPTURE.md#original-playback-of-10-bit-hdr-tagged-signals) in three desktop engines and separate browser codec rejection from a player failure.
* Keep the workbench surface behind all seven instruments. Read both decks side by side on laptops, with picture and sound timing on matching axes. Longer readings and expanded help use the page. [Instrument checks](tests/ui/instruments.cjs) cover the bottom controls, gap thumbnails, tab switching and playback position.

* Keep both decks, the picture, transport and the selected instrument together on a laptop. On phones, show the tapes side by side and fold the setup after playback starts or a pair is found. **Edit decks** restores it. [Layout checks](tests/ui/compact.cjs) use the demo and generated local video at six viewport sizes.

## [Ensomnia Labs video tools 0.2.0-beta.6](RELEASE.md)

* Open Report first, keep the seven clip instruments together and move offline utilities to [Tools & setup](lab/videobench/tools.html).
* [Follow elapsed timestamps during replay](tests/ui/smooth.cjs), cache coverage strips and draw scopes only on demand. Ease moderate muted-source drift without repeated hard seeks.
* Pin FrameAlign bridge.17 for VideoBench, the CLI and FFmpeg. The native [regional pass](RELEASE.md#same-clock-picture-recovery) checks motion and local uniqueness on both decks. Guard color timing at shared file boundaries.
* [Verify 1,791 additions](https://github.com/groovybits/ffmpeg-phalign/blob/19363470a2092dee390c783d71be6defa2ca12b8/benchmark/experiments/beta6/RESULTS.md) with the same 386 comparisons and no lost or incorrect pairs. Publish the separate color, broadcast and sample preservation checks.

## [Ensomnia Labs video tools 0.2.0-beta.5](RELEASE.md)

* [Public player release checks](RELEASE.md#publishing-the-static-player) reject private file permissions before deployment and verify the directory and its files afterward.
* Pin FrameAlign bridge.16 for the browser, Rust CLI and FFmpeg. The native regional pass checks both neighbors in nine regions between [three matching pairs](RELEASE.md#half-and-double-rate-video). Include its regression tests in the native workflow and local test suite.
* [Review the fixed comparison](RELEASE.md#verification-scope) alongside separate transport disruptions, edited 24 to 30 fps conversions and VMAF inputs. Keep one known omission on the separate 48 fps diagnostic visible.
* [Full clip test](tests/ui/full.cjs) verifies real timestamps, window boundaries, one matcher fetch and the zoom control. Set `VIDEOBENCH_LONG_ANALYSIS=1` for 126 seconds. [Broadcast checks](tests/broadcast/BROADCAST.md) record source and output precision for 16 conversions.
* Use **Loop** and **Play** to repeat the demo. The [loop test](tests/ui/replay.cjs) also checks the optional self-hosted playback limit.
* Play local files to the end from each start with a wipe and selectable audio. Use **Set starts here** and **Analysis length** to select an interval. Local analysis covers the remaining clip by default, with smaller previews and time sampling for long selections. URL limits remain unchanged.
* Scan audio across the selection, check drift beyond the opening seconds and show progress during long measurements.
* [Playback regression test](tests/ui/playback.cjs) covers two 126-second H.264/AAC files, different starts, shorter decks, speaker changes, seeking and switching back to analysis. Set `VIDEOBENCH_FULL_PLAYBACK=1` for the uninterrupted 125-second test at 2× speed.

## [Ensomnia Labs video tools 0.2.0-beta.4](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.4/RELEASE.md)

* Pin FrameAlign bridge.15 across VideoBench, the Rust CLI and the FFmpeg integration. The browser still matches captured thumbnails. The native regional pass can use changes before and after a picture to establish a first match in low-motion footage.
* Check motion over equal elapsed time near a 2:1 cut when audio supports the timing. [Compare the native commands](RELEASE.md#optional-audio) on the same clips.
* Keep the [386 fixed comparisons](RELEASE.md#verification-scope) separate from the generated audio checks. Include the new regional checks in the [native verification script](tests/suite/native.sh).

## [Ensomnia Labs video tools 0.2.0-beta.3](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.3/RELEASE.md)

* Use bridge.14 for the browser and native matcher. After capture, retry eligible gaps with [conditional file recovery](matcher/README.md). The [browser parity test](matcher/test.mjs) covers a 112-picture introduction and interruption in both input orders.
* Use the full-resolution Rust regional checks in the native quality helper and corresponding FFmpeg commands. The [fixed native benchmark](https://github.com/groovybits/ffmpeg-phalign/blob/4efca74b711cc45130741242e21c7509095ba0a7/benchmark/experiments/beta3/FIELDS.md) records 378 additional correct evaluation pairs since Beta 2, zero lost and 18 incorrect development timestamps removed in the last revision.
* Put sound and low-motion recovery first on the [roadmap](RELEASE.md#beta-3-to-stable). Keep the same 386 comparisons and report additional studies separately.

### VideoBench instruments

* Feed the robot demo’s test tones to both the speaker and the audio graphs. Show the measured [125 ms A/V timing change](SIGNALS.md#relative-audio-timing) and distinguish an empty deck, silent AAC and video without an audio track in [browser tests](tests/ui/console.cjs).
* Replace the automatic demo and stacked examples with one selectable instrument beneath the monitor. Keep the optional deck demo, report printing and deep links. [Check the console](tests/ui/console.cjs).
* Add [cadence and gap inspection](SIGNALS.md#frame-rates-and-gaps), side-by-side sample clocks, actual neighboring pictures, gap navigation and CSV. Verify [both directions of 24 and 30 fps](tests/ui/conversion.cjs) against decoded picture hashes.
* Add deck statistics, [six picture measurements](tests/quality/preview.mjs), [bounded audio meters](tests/quality/audio-meter.mjs) and [relative A/V drift](tests/quality/sync.mjs). Distinguish browser samples from native measurements.
* Add [34 locally tested FFmpeg commands](tests/quality/filters.mjs), searchable build inventories, conversion outputs and codec block overlays. Keep macroblocking measurements in the media report.
* Restore home queue compatibility with WebKit. Send just the loopback origin on same-origin queue requests and retain rejection of null origins. [Queue tests](tests/queue/server.py).

### Native quality analysis

* Pin libvmaf 3.2.1 and the 1080p v1 model. Compare v1, No Enhancement Gain and legacy scores on the same matched SDR pictures. Report NEG in the existing VMAF field. Keep diagnostics for unsupported sources. See the [offline instructions](HOME.md) and [alignment benchmark](https://github.com/groovybits/ffmpeg-phalign/tree/main/benchmark).

* Plot each model separately on imported quality reports. Check the v1 file and SDR inputs in the copyable command. Include a new generated 47-pair example and preserve older single-score imports.

## [Ensomnia Labs video tools 0.2.0-beta.2](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.2/RELEASE.md)

* Add independent whole-picture and peak 3×3 perceptual activity, detail view, quiet-run indicators and CSV export. Keep gaps visible. Add native signal report v2 with v1 import support and [reproducible controls](tests/matcher/ACTIVITY.md).
* Make area sampling deterministic before browser matching and reuse the downloaded clip for a bounded retry. Test HLS interruptions, playback, VFR, HDR and both queue sizes. Run Docker Compose checks on Linux AMD64 and ARM64.
* Keep native revisions and scoring rules unchanged. Publish rerun counts, headless Firefox capture limits and outstanding phone verification in the [release record](RELEASE.md#verification-scope).

## [Ensomnia Labs video tools 0.2.0-beta.1](https://github.com/groovybits/videobench/blob/suite-v0.2.0-beta.1/RELEASE.md)

* Combine Alpha 3 recovery and the [Beta 1 equal-budget audio study](https://github.com/groovybits/ffmpeg-phalign/blob/ff44b10ac50e455a1063efc868adc112aa92d015/crate-test/BETA-AV.md) in this prerelease. Publish the frozen fixture checks and track unresolved blends and repeated pictures separately.
* Retry one affected short local capture at quarter speed when a browser skips picture callbacks. Keep the better complete capture. Test a forced missed callback and preserve the separate warnings about decoder drops.
* Add [optional file recovery](RELEASE.md#recover-pairs-in-completed-files) to the native FrameAlign CLI and the patched FFmpeg `framealign` and `avalign` filters. Include the recovery comparison and [option checks](tests/suite/bounds.py) in the [native test run](tests/suite/native.sh).
* Track the [unchanged browser matcher](matcher/README.md) separately from the native source revisions in [suite.json](suite.json). Verify its revision and version against the distributed notices and source archive.
* Update the home player image reference, Compose file and player setup command together.

## Roadmap updates

* December 21, 2026 · Split the [path to stable](RELEASE.md#beta-3-to-stable) into Betas 3–8, RC1 and 0.2.0. The first task is a two-way replay of the frozen alignment set. Beta 2 remains the published version.

* Added [perceptual frame sync for primary and secondary feeds](RELEASE.md#perceptual-frame-sync-for-primary-and-secondary-feeds) to the research plan, including a delay example and tests for loss and recovery of sync. The released player is unchanged.

## [Ensomnia Labs video tools 0.2.0-alpha.2](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-alpha.2)

* [Inspect one or both decks](tests/ui/solo.cjs) with separate playheads, sound selection, scopes and signal traces. When a comparison finds zero pairs, keep both decks available and export independent signals without assigning pair scores.
* [Select different local start times](tests/ui/starts.cjs) with millisecond input precision. Preserve source positions in both CSV exports. Reuse one decode only for identical files with equal starts.
* Pin the home player to `ghcr.io/groovybits/videobench:0.2.0-alpha.2`. Coordinate all five repositories under [one suite tag](RELEASE.md). The Rust matcher and Cargo versions are unchanged. See the [public roadmap](https://ensomnia.net/lab/roadmap/).

* [Run native analysis offline](HOME.md#offline-analysis) with Docker, Podman or Compose. [Generated tests](tests/quality/native.sh) check that the quality pass rejects silent pixel format conversion and preserves the original measurements. Added an interval-rate plot for each deck and corrected the median for even counts of frame intervals.

* [Inspect the graphs](SIGNALS.md) for scaled preview samples, aligned FFmpeg quality pairs and independently decoded source pictures. The [generated example](tools/example-reports.mjs) has 47 verified pairs and exposes source, encode and added CAMBI. [Native measurements](tools/inspect_video.py) include black and frozen intervals, blockiness, color, active bits and timing. [Browser checks](tests/ui/meters.cjs) cover all 46 plots.

* [Run at home](HOME.md) with Python, Docker, Podman or Compose. One server queue coordinates comparisons with 1–4 active slots, cancellation and stale ticket cleanup. The [server tests](tests/queue/server.py) and [browser tests](tests/queue/browser.cjs) cover admission and recovery. The static site uses local Web Locks where available.

* [Keep the completed deck](tests/ui/stall.cjs) if the other stalls. Only the affected deck retries. Poll for missing seek events and [offer a direct tap](tests/ui/resume.cjs) if paused seeks stall. Label approximate timing and partial captures on screen, in print and in CSV (`seek_preview`, `a_partial`, `b_partial`). Cancel works during the prompt.
* [Identical local files](tests/ui/identical.cjs) use one decode after a complete byte comparison. The CSV marks this with `identical_files`. A difference in the last byte requires independent decoding even when names, sizes and modification times match.
* Longer phone videos open at the selected start, defaulting to zero. Each deck stops at four seconds or 240 presented pictures. Local MP4, MOV and WebM files can be up to 256 MiB and 4K UHD when the browser can decode them. Remote limits stay unchanged.
* The preview and printed report name the trimmed decks. CSV appends `a_truncated` and `b_truncated` separately from capture warnings. No original file is changed.
* [Generated phone regression](tests/ui/phone.cjs) covers 24-second portrait files, mixed durations, timestamps, cancellation, playback, print, CSV, UHD and the URL boundary.

## [Ensomnia Labs video tools 0.2.0-alpha.1](https://github.com/groovybits/videobench/releases/tag/suite-v0.2.0-alpha.1) · December 21, 2026

* Coordinate all five repositories under [one release manifest](suite.json). Keep existing Cargo versions. See the [test results and roadmap](RELEASE.md) for supported uses and known limits.
* Report browser capture warnings separately for A and B in the printed report and CSV. This appends two fields to the CSV. Existing columns retain their positions. Reset the monitor geometry when switching aspect ratios.
* Allocate media buffers as bytes arrive. Cancel rejected responses, validate MP4 box sizes, handle stalled reads and worker setup errors, and keep failure messages independent of user URLs.
* Use the detected media type for audio and video. Restrict copied FFmpeg commands to two local MP4 inputs with external track references disabled.
* Add repeated playback, real worker, report, app policy, native regression checks and FFmpeg boundary tests. See [privacy and security limits](SECURITY.md).
* Preserve all existing picture matching algorithms. This milestone changes validation, reporting and how the projects ship together.

## [0.1.0](https://github.com/groovybits/videobench/releases/tag/v0.1.0) · December 21, 2026

First public research preview at [Ensomnia Labs](https://ensomnia.net/lab/videobench/).

* Compare short MP4, WebM or single-segment fMP4 HLS inputs with the FrameAlign bridge.12 WebAssembly adapter.
* Wipe, step, loop and compare picture differences. Switch A/B audio separately, adjust level and see timing jumps.
* Inspect timestamps, luma waveform and chroma vectorscope. Print a gap report or save the one-based pair map as CSV.
* Select VMAF, PSNR, SSIM and CAMBI independently in the command generator and import a native JSON report.
* Ship the matcher sources, notices, rebuild instructions and generated test cases with the browser code.

### Evidence

| Check | Observed result |
| --- | --- |
| [Native vs WebAssembly](matcher/test.mjs) | 16 comparisons, 688 identical result rows with the same input samples |
| [URL loader](tests/feed/test-feed.mjs) | 77 offline checks passed, including cancellation and request limits |
| [Browser](tests/ui/) | 23 demo pairs, 47 H.264 pairs after dropping A16, 10 portrait VP9 pairs |
| [FFmpeg switches](tests/quality/check.mjs) | All 16 combinations recovered the expected 47 surviving pairs |
| [Website comparison](tools/verify.py) | All 18 published files matched the checkout |

On the generated 640 × 360 H.264 example, reference picture 16 is absent from B. A17 matches B16, with B about 41.67 ms earlier. Native means over matched pairs were VMAF 98.37, luma PSNR 47.10 dB, SSIM 0.99670 and added CAMBI 0.328. Results can vary with codec and metric versions. These cases test the implementation and do not estimate accuracy on unseen material.

See the [reproduction steps](README.md#verify-the-release).
