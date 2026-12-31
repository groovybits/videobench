# Check Mac deck B audio timing

Use this standalone check when the first peak appears late or the last one is missing.
It compares the linear RMS in **Save B levels** with the same times in a local decode.
It does not test speaker output.

## Reproduce

On macOS with Python 3.11+, FFprobe and FFmpeg with libx264 and AAC, run from the repository root.

```sh
probe=desktop/macos/tests/audio-levels/check.py
work=$(mktemp -d)
python3 -IB "$probe" generate "$work/media"
echo "$work/media"
```

1. In the standalone app, start with empty decks and keep speakers muted.
   Load `Pulse.mp4` from the printed folder on B alone. Leave playback stopped.
2. Wait for **Audio measured · B** in Report. Open **Audio** and select
   **Save B levels**. Use the name `Pulse-auto.csv` in that same folder.
3. Click **Measure B**, wait for it to finish, and save again as `Pulse-manual.csv`.
   Optionally play through the last picture, then repeat the measurement and save
   a third CSV under a new name.
4. Eject both decks. Repeat for `Linear.mov` and the silent control `Quiet.mp4`,
   using distinct file names. Keep the original movie names.

Run a separate check for each saved CSV. A mismatch returns 1. Invalid files or
a failed decode return 2.

```sh
python3 -IB "$probe" check "$work/media/Pulse.mp4" "$work/media/Pulse-auto.csv"
python3 -IB "$probe" check "$work/media/Pulse.mp4" "$work/media/Pulse-manual.csv"
python3 -IB "$probe" check "$work/media/Linear.mov" "$work/media/Linear-auto.csv"
python3 -IB "$probe" check "$work/media/Quiet.mp4" "$work/media/Quiet-auto.csv"
```

## Check the first two pictures

The same generator also creates `Short64.mp4` and `Short65.mp4`. Each has 18
pictures at 24 fps and one Spanish stereo track at 48 kHz. The 880 Hz left
and 1100 Hz right tones start at zero. One track presents 3,072 frames and
the other 3,120. The last 48 frames require a new AAC packet.

Repeat the automatic and manual checks on B with each short file. Keep the
original filenames and save a separate CSV for each measurement. For example,

```sh
python3 -IB "$probe" check "$work/media/Short64.mp4" "$work/media/Short64-auto.csv"
python3 -IB "$probe" check "$work/media/Short65.mp4" "$work/media/Short65-manual.csv"
```

Rewind B, then step through the 18 pictures. The meter should show the burst
on pictures 1 and 2, at 0 and 42 ms, and reach the floor by picture 3 at 83 ms.
A whole-file peak alone cannot establish when the burst occurred. The checker
verifies the track length, decodes only the presented samples and compares
against silence from the audio end to the picture end at 750 ms.

## Expected signal

The three six-second inputs share 180 H.264 pictures at 30 fps. The PCM and AAC cases carry
nine left bursts at 880 Hz and ten right bursts at 1100 Hz. The first left burst
starts at zero. The last left and right bursts start at 5.870 and 5.932 seconds
and extend to six seconds. Both ends have short ramps. The quiet AAC control
should report zero on both channels throughout.

For the six-second inputs the checker verifies the generated intervals in a 48 kHz
decode, then reads 160 bins per channel at the CSV's own timestamps. This
avoids assuming a particular Web Audio rate. It never shifts the measurements
to make them agree. For these markers the active RMS is about 0.216, and
the allowed absolute RMS difference is 0.01. This leaves room for resampling
and rounding at edges. The silent control requires exact zeros. The check
does not try to locate individual samples within a bin.

Record the build, source file, automatic or manual measurement, and the first
and last reported mismatches. Keep all generated media and CSVs outside Git.
