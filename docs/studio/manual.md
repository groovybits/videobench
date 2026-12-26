# Perception Studio operator guide

VideoBench brings two recordings, their clocks and their measurements into one workspace. Try a known gap first. Then use the same steps with your own clips.

[Open VideoBench](https://ensomnia.net/lab/videobench/) · [Install on your device](https://ensomnia.net/lab/#install) · [Troubleshooting](https://ensomnia.net/lab/support/)

## Find a missing picture

1. Open [Test Signals](https://ensomnia.net/lab/videobench/#signals), choose **Quick test card** and select **Run reel**. The example needs no files or account.
2. Open **Scopes**. The monitor starts on pair **10 of 23**. A is the reference. B is the copy. Read both clocks before you move the playhead.
3. Turn on **Gaps** if needed. Step back one picture on the timeline. **Unpaired · A only** marks a picture that has no partner on B.

![The Quick test card shows pair 10 of 23 with the scope readouts beside the picture.](../quick-card.png)

**What changed?** At pair 10, A is at 1.250 seconds and B is at 1.125 seconds. The copy skipped one sample. In **Report → Save CSV**, the 23 matched rows keep their original sample numbers. A jumps from 9 to 11 as B advances from 9 to 10.

## Follow one moment across graphs

Return to pair 10. Open **Graphs**. Choose **A · Audio · Mono · Waveform** under **Measurement** and **A · Peak regional activity** under **Compare with**.

![A shared cursor on the waveform and activity graphs marks A at 1.250 seconds. B reads 1.125 seconds.](../graphs.png)

1. Move the cursor to a peak. Use **+** to zoom, the arrows to step and **Fit** to return to the full interval. The two plots use different units.
2. Check both clocks. A dash means that the other deck has no verified partner at that position. A gap in sampled previews alone cannot prove frame loss.
3. For two compatible, completed files, run **VMAF → Run VMAF**. Check the scored count, model and working resolution alongside the mean. A missing score stays blank. The Quick test card illustrates alignment and skips full-file scoring.

**Check a transport recording.** Open **MPEG-TS** and select the program and video PID on each deck. Inspect packet and continuity counts. Packet arrival timing requires a receiver clock. A saved TS file alone cannot reconstruct when packets reached the network interface.

## Record a copy and compare it

**Start with a short clip.** Choose a local file on A, such as an H.264 MP4. If B holds work you need, save it first. To compare an existing copy, load it directly on B and skip recording.

### Make the copy

1. Open **Record** under the decks and choose **Balanced**. For a quick comparison, leave export to an FFmpeg recipe off. A recipe saves instructions for a later run.
2. Choose **Record A → B** or **Replace B**. Keep the player visible until it finishes checking the first picture. Your original stays on A.
3. With **Analyze on load** enabled, choose **View report** when the comparison finishes. Otherwise, choose **Analyze**. Press **Play B** when you want to watch the copy.

### Check what you made

Compare duration, dimensions, frame rate, video bitrate and audio tracks before judging the picture. Total file bitrate includes audio and other tracks. Use the wipe to inspect the most visible difference. Look at coverage before comparing quality scores.

**Browser and iPhone or iPad.** Check the recording window. For supported MOV and MP4 inputs, a quick copy can stop at 120 seconds or 3,600 frames, whichever comes first. At 60 fps that is 60 seconds. Keep the input within 256 MiB and each output within 64 MiB. Check whether compatible AAC was copied.

**Mac.** The [native app](https://ensomnia.net/lab/#mac-download) uses separate local tools. Quick encoding needs Homebrew Python 3, FFmpeg and FFprobe. For a larger job or a delivery file, use [the Mac encoding guide](https://github.com/groovybits/videobench/blob/main/desktop/macos/README.md#make-a-quick-copy). Check the destination before starting.

**If B stays unchanged**, save the finished MP4 before closing Record if that option appears. Try the saved file separately. [Get recording help](https://ensomnia.net/lab/support/#record).

## Explain and keep the results

### Ask about a measurement

Start in **Report** for the readings. Open **LLM AI → Models** to check which writers are available. **Measurements** gives a factual summary. **TinyBERT** finds existing notes. Select a writer to generate prose. Leave the question empty for **Summarize** or ask a specific question and choose **Send**.

> How much did the video bitrate change? How many pictures contributed to the score, and where should I look for lost detail?

Verify any explanation against the readings and inspect the pictures it describes. If audio, frame rate or duration changed, a smaller file alone tells you little about compression efficiency. Review what would leave your device before using an external model.

### Save a comparison

- **Browser or mobile app.** Open **TapeDeck**, name the tape and choose **Save tape**. Return to **My tapes → Load** in the same browser profile or app on the same device. The website and native app have separate libraries.
- **Mac app.** Use **Save local tape… → Save Copies**. Keep the folder together, including the recordings and `Tape.json`. Use **Open local tape…** to reopen it.
- **Ratings.** Use the **Ratings** tab to score what you saw. Compare reviews made with the same sources, order and time range.

### Choose what to share

**Report → Save CSV** exports matched readings. **Save MP4** includes the video. Inspect reports and remove private details, file paths and access links before sharing. Keep a separate backup of your originals.

[Find a tape](https://ensomnia.net/lab/support/#library) · [Compare ratings](https://github.com/groovybits/videobench/blob/main/SHARING.md) · [Ask for help](https://ensomnia.net/lab/support/#help)
