# Physical iPhone Safari check for Beta 7

**Device result pending.** These are targets for a real iPhone. Generating files or running desktop WebKit does not qualify a build. Record the device model, iOS version, Safari version, build revision, URL, date and orientation. A public Beta 6 run covers Beta 6 only.

For a development preview, record the [selected capture path](PREVIEW.md) and keep ordinary and preview exports separate.

## Prepare offline

From the VideoBench checkout, use Node, FFmpeg with libx264 and AAC, and FFprobe. Choose a new output directory.

```sh
sh tests/ui/phone-fixtures.sh "$HOME/Downloads/VideoBench-phone"
```

The [generator](phone-fixtures.sh) uses one encoder thread and about 9 MiB of synthetic media. It reads back the picture IDs and timestamps, then checks the two audio delays. Transfer only the four MP4s to **Files** on the phone without transcoding. Keep both expected CSVs on the computer. Open the candidate in Safari over HTTPS and choose local files. Use no camera roll material or remote streaming URLs.

| Run | Reference A | Start A | Encode B | Start B | Analysis length | Expected pairs |
| --- | --- | ---: | --- | ---: | ---: | ---: |
| Sound shift | A.mp4 | 18.500 | B.mp4 | 19.501 | 4 | 240 |
| Cut | A.mp4 | 18.500 | cut.mp4 | 0 | 4 | 228 |
| Unrelated | A.mp4 | 18.500 | other.mp4 | 0 | 4 | 0 |

All times are seconds. A and B are approximately 24 and 25 seconds long at 60000/1001 fps, 270×480, with 48 kHz mono AAC. Their [desktop companion test](graph-clock.cjs) uses the same clock and amplitude pattern. The top strip encodes a zero-based picture number in eleven bars, white for one with the least significant bit on the left.

## On the phone

1. **Playback.** Set the sound-shift row, tap **Play** and confirm both moving pictures start at the selected clocks. Drag the wipe to both ends and back. Check A, B, pause, resume and backward scrubbing. Rotate the phone. **Edit decks** must restore the starts and length.
2. **Cancellation.** Tap **Compare clips**, then **Cancel** during capture. Confirm no partial report, stale export or lingering sound. Retry without choosing files again. Keep Safari in front. Record stalls, any skipped-picture warning and any request for another tap.
3. **Matched review.** Check that Report opens first. Step forward and back, scrub near both ends, loop and drag the wipe. Compare the two picture numbers when paused. Confirm all seven tabs and their lowest controls are reachable. Save the Report CSV before changing sources.
4. **Sound and clocks.** In Audio, run **Measure A** and **Measure B**. Save both level CSVs. Expect 160 bins per deck for this window. In A/V sync, save picture timing and A/V timing. The target picture offset is +1,001 ms. The sound offset steps from +1,001 to +1,081 ms at A time 20.500 s. Expect relative drift near 0 then +80 ms within 15 ms away from the transition. A blank at the change is acceptable. Record missing estimates separately.
5. **Cut.** Set the second row and compare. In Cadence, inspect the gap and step to its neighbors. The last picture before the cut is 1228 and the next is 1241. A alone has the 12 intervening pictures, a 200.2 ms gap. B has no audio. Save this Report CSV separately.
6. **Unrelated.** Set the final row. During playback use the speaker controls at a comfortable volume to switch A (400 Hz) → B (880 Hz) → Mute. Check that only one tone plays at once. Use **Inspect separately** to scrub each deck. Then compare. Require zero pairs, no quality score, disabled pair export and usable independent playback.

## Record the evidence

Run the [offline Report export check](PHONE-EXPORTS.md) on both unedited exports. It checks the kit clocks and edit, pair order, sample numbers, duplicate rows, timestamps and all capture flags. It cannot certify a device.

```sh
python3 -IB tests/ui/phone-exports.py "$HOME/Downloads/VideoBench-phone" sound-pairs.csv cut-pairs.csv
```

Keep each attempt, including warnings, wrong pairs, missing pairs, repeated images, export failures and cancellations. A timestamp match alone cannot establish pixel identity. Record any checks that could not run as untested. Keep device evidence separate from the fixed alignment benchmark.

## Reuse the fixtures for VideoBench Desktop on macOS

Keep a separate record for the standalone Mac window. Note the app build, macOS version, rendering engine, player revision and whether the app uses the hosted player or bundled assets. Use the same two source clocks and expected pair maps above. Compare a run in the app with a run in the browser using the same player revision.

* Open the files from Finder, cancel the file picker once and reselect a deck. Confirm local playback, audio routing, wipe and export. Reopen the app and verify that the expected version loaded.
* Use a dedicated window title for OBS window capture. Check the preview after resizing, covering the app with another window, then reopening. Verify that unrelated windows and file pickers stay out of the captured picture. A preview is sufficient for this check.
* For a bundled build, repeat with the network disconnected. For a hosted build, record the connection requirement and verify that a failed page load has a recovery path. Keep public-site asset checks and Mac packaging checks separate.

No physical Safari or native Mac result can be inferred from the desktop browser automation.

## Check the same phone clips on desktop browsers

[High-rate control](phone-clock.cjs) · [Recorded results](phone-clock-results.json) · December 22, 2026

The phone kit has a number strip on every source picture. FFmpeg reads that strip after encoding. FFprobe independently obtains the timestamps. The browser test reads the visible bits from each retained preview **after matching**. A credited pair needs the expected ID on both decks and both original timestamps. This catches a valid timestamp over the wrong picture. The unrelated control must finish with no pairs, a blank quality reading and no pairs download.

Use the [capture test environment](CAPTURE.md#reproduce-the-checks), including the pinned MP4Box.js archive and clock module. Both paths regenerate the same four inputs. The first group uses the isolated direct reader. In the second group the original callback path can fail the strict check. Keep failed logs alongside successful ones.

```sh
VIDEOBENCH_FIREFOX=1 node tests/ui/phone-clock.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/phone-clock.cjs
node tests/ui/phone-clock.cjs
env -u VIDEOBENCH_FIXTURE_CLOCK -u VIDEOBENCH_MP4BOX VIDEOBENCH_FIREFOX=1 node tests/ui/phone-clock.cjs
env -u VIDEOBENCH_FIXTURE_CLOCK -u VIDEOBENCH_MP4BOX VIDEOBENCH_WEBKIT=1 node tests/ui/phone-clock.cjs
```

The 24 s and 25 s files use 60000/1001 fps. The comparison covers a four-second window near the end of each clip. The second comparison removes 12 pictures. These counts are diagnostic checks on generated footage, separate from the fixed native benchmark.

| Desktop path | Matched IDs and times / 240 | After cut / 228 | Unrelated |
| --- | ---: | ---: | ---: |
| Firefox callbacks | 18 | 39 | 0 |
| WebKit callbacks | 205 | 197 | 0 |
| Firefox direct | 240 | 228 | 0 |
| WebKit direct | 240 | 228 | 0 |
| Chrome direct | 240 | 228 | 0 |

On December 22 the isolated direct path repeated both comparisons in Chrome, Firefox and WebKit. The [offline checker](PHONE-EXPORTS.md) read all six actual desktop Report downloads. Sample numbers, order, timestamps, capture flags and the real gap all passed alongside the separate picture ID checks. Each engine also withheld a score and pair export on unrelated material. These observations do not verify a physical phone.

On the Firefox callback pass, only 95 and 96 pictures reached the two decks in the first window. The matcher emitted 57 pairs, of which 18 met the full test. On the cut it emitted 67. Forty had the expected times and 39 also showed the right pictures. The direct reader supplied all 240 and 228 pictures on that cut without changing the matcher. This is a reason to prioritize reliable capture before changing matching thresholds.

Playback scheduling varies. These are single desktop observations. A separate timestamp-only check against the bundled Mac server gave 42/240 and 36/228 in Firefox, 204/240 and 200/228 in WebKit. Firefox stopped on the unrelated input in that check. A stopped job earns no credit. The direct path is restricted to the generated files in the harness. It still needs bounded input validation, orientation and edit handling, safe fallback and physical-device tests before general use.

## Check the sound-shift exports offline

Save all four CSVs from **one** sound-shift comparison before loading the cut. In **Audio**, measure both decks and save A levels and B levels. In **A/V sync**, save picture timing and A/V timing. Copy the four original downloads into a new folder for that attempt. From the VideoBench checkout, run the [audio checker](phone-audio.py) with Python 3.9 or later. Replace the folder path with the one you used. If you downloaded the phone kit ZIP, open its extracted folder in Terminal and omit `tests/ui/` from the commands.

```sh
attempt="$HOME/Downloads/VideoBench-sound"
python3 -IB tests/ui/phone-audio.py \
  "$attempt/videobench-video-timing.csv" \
  "$attempt/videobench-audio-a.csv" \
  "$attempt/videobench-audio-b.csv" \
  "$attempt/videobench-av-drift.csv"
```

The command reads up to 128 KiB per file and prints JSON. Exit code 0 means all four tables passed. Exit code 1 means missing or inconsistent evidence. Keep the output with the original downloads and the separate [Report check](PHONE-EXPORTS.md).

* **Picture timing** requires the 240 expected timestamps on both decks, a +1,001 ms offset and no gaps.
* **Audio levels** must cover 160 continuous bins per rendered channel, starting at 18.500 s on A and 19.501 s on B. The checker allows mono or two-channel playback and checks for valid, changing levels.
* **A/V timing** requires 15 windows. The first reliable estimate sets the baseline, which cancels constant browser startup delay. At least three estimates before 20.200 s and three at or after 20.900 s must be available. Each must be within 15 ms of 0 ms before the change or +80 ms after it. The checker lists blank estimates by time and excludes the transition from the drift target. A blank is never counted as zero.

This checks the exported values and their internal consistency. It cannot verify absolute lip sync, the original samples, a device or a browser. The output always says `"device_verified": false`. Run `python3 -IB tests/ui/test-phone-audio.py -v` for the synthetic CSV tests.
