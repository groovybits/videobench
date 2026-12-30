# Mac HEVC HLS audio selection

Run from the repository root on macOS 14 or later with Xcode Command Line
Tools, Python 3 and a local FFmpeg with ffprobe, libx264, libx265 and AAC.

```sh
python3 -IB desktop/macos/tests/delivery/hevc-audio/check.py
```

The test builds a temporary Swift driver for the Mac folder writer. Each
six-second MOV has two stereo tracks. The first carries 440 Hz on the left
and 660 Hz on the right. The second carries 880 Hz and 1100 Hz. For each
source, a second MOV reverses the streams without re-encoding them.

- With two English tags, select each pair by its explicit index in both orders.
- With English and Spanish tags, select Spanish at index 1 and then index 0.

Each of the six exports must contain one AAC track with the expected label
and channels. The test decodes each local fragment with the initialization
file, then checks the rejoined movie against all 144 independently decoded
pictures. It checks continuous timestamps, AAC placement at the cuts and
both tones in 100 ms windows after priming. The packet counts assume the
generated 48 kHz fixture and FFmpeg's native AAC encoder.

This covers the saved files. It leaves track selection in the app, program
and PID selection, playback on B and device testing to separate checks.
