# Mac HEVC HLS audio selection

Run from the repository root on macOS 14 or later with Xcode Command Line
Tools, Python 3 and a local FFmpeg with ffprobe, libx264, libx265 and AAC.

```sh
python3 -IB desktop/macos/tests/delivery/hevc-audio/check.py
```

The test builds a temporary Swift driver for the Mac folder writer. Each
generated MOV has two stereo tracks at 48 kHz. One carries 440 Hz on the left
and 660 Hz on the right. The other carries 880 Hz and 1100 Hz. A second MOV
reverses the streams without re-encoding them.

| Frame rate | Pictures | Track choices in each order | Expected HLS parts | Last AAC packet |
| --- | ---: | --- | --- | ---: |
| 24 | 144 | Both indices with two English tags, then Spanish with distinct tags | 6 × 1 s | 256 samples |
| 30000/1001 | 180 | English and Spanish by index with distinct tags | 3 × 2.002 s | 544 samples |

Each of the ten saved packages must contain just the selected stereo pair
and language. For the fractional rate, a two-second target and a 60-picture
GOP give 6.006 seconds of video and 288,288 audio samples per channel.
Both rates produce 283 AAC packets including priming, so packet count alone
cannot verify the final duration.

The test checks playlist durations against actual picture intervals and
compares independently decoded parts with continuous video. It checks AAC
continuity and placement at cuts and the audio endpoint relative to the
last picture. After priming, it measures both markers in 50 ms windows,
including one ending at the final source sample. Each marker completes
whole cycles in 50 ms. This shorter window caught a substituted final AAC
packet in both fractional-rate controls that passed a 100 ms check.
The timing checks allow up to 1 ms for edit-list rounding and assume
FFmpeg's native AAC encoder.

This covers the saved files. It leaves track selection in the app, program
and PID selection, playback on B and device testing to separate checks.
