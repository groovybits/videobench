# Synthetic playback lab

Run from the GroovyVideoBench checkout with Python 3, FFmpeg with libx264 and AAC, and FFprobe. Pick a **new** output directory. All source images and tones are generated offline. No personal clips are read.

```sh
python3 -IB tools/playback-fixtures.py "$HOME/Downloads/GroovyVideoBench-playback" --delivery
python3 -IB tests/ui/test-playback-fixtures.py -v
```

Omit `--delivery` for the eight standard AVC pairs. Use `--preset smoke` for just the clean pair and unrelated control. The optional delivery cases use separate HEVC and AV1 MP4 files when libx265 and libsvtav1 are available. Check `unavailable` in the manifest. An encoder being available says nothing about the player’s ability to decode its output. All files are limited to 1 MiB each and the full kit has at most 13 videos. The generator checks the local research disk reserve before starting.

## Try the controls

Choose the two files from a row, start at zero and use the full range. Press **Play** and drag the wipe. Choose A, B and Mute at a comfortable volume. Pause, scrub back, change speed and resume. Try **Compare clips**, step through the marked pictures and loop. Use **Inspect separately** for independent playback if no pairs are accepted.

| A | B | What to look for |
| --- | --- | --- |
| master.mp4 | copy.mp4 | 32 source times. Switch from 440 Hz to 880 Hz. |
| master.mp4 | gap.mp4 | Picture 11 is missing. B jumps from 625 to 750 ms. Silent B. |
| master.mp4 | repeat.mp4 | B shows source picture 10 twice. Neither copy is uniquely identifiable. Silent B. |
| master.mp4 | cut.mp4 | B jumps from source picture 10 to 15. The following pictures arrive 250 ms earlier. Silent B. |
| master.mp4 | delay.mp4 | Picture clocks agree. B's 440 Hz tone starts 125 ms later. |
| portrait.mp4 | portrait-copy.mp4 | 120 pictures at 60 fps. Check orientation, seeking and stepping. |
| master.mp4 | other.mp4 | Unrelated motion. Expect no accepted pairs or quality score. |
| flat.mp4 | flat-copy.mp4 | No motion or sound. Uniform gray cannot establish a unique time match. |
| master.mp4 | hevc.mp4 or av1.mp4 | Optional delivery check with the same 32 picture IDs. |

The audio offset is an onset test. A continuous tone alone cannot resolve an arbitrary time shift. Use the [phone kit](IPHONE.md) for the changing-delay graph, long starts, real device procedure and export checks.

## Read the evidence

In `expectations.json`, use `files[case.a]` and `files[case.b]` to find each filename, measured presentation times in microseconds, planned tone frequency and delay. Entry `case.b_to_a_us[i]` gives the source A time for B picture index `i`. A null value means no distinct source correspondence. Repeated source times describe a repeat. They do not require a matcher to approve both copies. The top strip on marked clips encodes the zero-based picture number in eight squares, white for one, least significant bit first. The generator checks the decoded marks, stream types, dimensions and every clock. The Python test also decodes PCM and checks silence, tone frequency and delayed onset.

Run the existing browser checks separately with the project’s Playwright setup. They generate their own controls. [Playback](playback.cjs) exercises cueing, scrubbing, wipe and sound selection. [Smooth](smooth.cjs) checks player updates and timing behavior. [Rewind](rewind.cjs) checks both clocks after replay. [Solo](solo.cjs) covers independent inspection. Generating a kit provides no browser or device pass.

```sh
node tests/ui/playback.cjs
node tests/ui/smooth.cjs
node tests/ui/rewind.cjs
node tests/ui/solo.cjs
```

## Listen for interruptions

For a repeatable check on a desktop with Node, Playwright, FFmpeg and Chromium with AAC support, set `CHROME_PATH` to the Chromium or Chrome executable. Run these from the repository root.

```sh
node tests/ui/sound-clock.cjs
node tests/ui/stutter.cjs
node tests/ui/rendered-audio.cjs
```

The last check generates two short MP4s with 440 Hz and 880 Hz tracks. It measures the browser's audio render blocks in a muted test context. A loopback server provides only the test processor. The test never opens a microphone or records the computer's audio output.

* First it measures a known 80 ms silence. At 48 kHz, a 128-sample block covers about 2.67 ms. Boundary blocks can contain both sound and silence.
* It switches between the original files, then pairs the generated sound with the demo's known picture times. It checks a skipped preview picture, a lasting edit, a speaker change and a lag that lasts one pair.
* Each result logs pitch, decoder seeks and quiet blocks below 0.003 RMS. The gap values are the end time and length in seconds. Startup, deliberate edits and speaker changes are reported separately from steady playback.

### One short change in timing

In matched review, a brief lag on B could rewind its audio decoder and then seek forward on the next pair. At 1× or 2×, sound now continues if the lag is over 105 ms and at most 125 ms, the pair lasts at most 125 ms and both adjacent pairs have exactly the original timing offset. This allows up to 125 ms of temporary difference between picture and sound on B. Both timing changes remain visible. Slow review, longer shifts and the last pair keep their normal seek behavior. The picture map and exports stay unchanged.

In one generated 125 ms example, the old player made two mid-play seeks and the meter saw about 5.3 ms of silence. The revised player made zero mid-play seeks there and the meter detected no silent block. A lasting 125 ms edit still cued B once. Switching speakers can still produce a short interruption. This test cannot detect every click or establish playback quality on physical hardware.
