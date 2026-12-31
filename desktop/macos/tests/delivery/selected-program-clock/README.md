# First picture after selecting a transport program

On a Mac with Xcode command line tools, Python 3.11+ and the same Homebrew FFmpeg used by the app, run from the repository root.

```sh
python3 -IB desktop/macos/tests/delivery/selected-program-clock/probe.py
```

The probe makes a three-second, two-program MPEG transport stream in temporary storage. It picks each program through the native transport reader, then uses the Source fps H.264 MP4 folder writer with stereo AAC. Program 101 has English 440/660 Hz markers. Program 102 has Spanish 880/1100 Hz markers. The prepared movie for each has a single audio track, so the delivery index is zero.

AVFoundation checks 72 coded pictures at 24 fps, the final picture duration and a continuous three-second video edit after an initial empty edit. It measures the start of that edit relative to audio at zero. A blank image presented in the gap is outside the 72 pictures. FFprobe checks the saved audio language and format. A one-second window of the FFmpeg decode checks the left and right tones.

The prepared first picture follows audio by 1,024 samples at 48 kHz, or 21⅓ ms. With FFmpeg 8.1.1 the saved first picture moved to 41 ms in both files. The default diagnostic accepts the original time or reports that specific reproduction. Add `--strict` to require exact preservation. A refused export fails either mode.

This is a component check. It does not exercise the signed app, playback on B, live capture or trimmed exports.
