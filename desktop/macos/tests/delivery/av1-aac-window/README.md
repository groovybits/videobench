# AV1 MP4 cuts at 44.1 kHz on macOS

Run from the repository root with Python 3.10 or later, Swift and matching ffmpeg and ffprobe on PATH. The encoders are libx264, libsvtav1 and AAC. The script generates a disposable 750 ms picture with two stereo tracks and reads back 44 MP4 files with AVFoundation. It prints the two FFmpeg versions and a table. No application, model, recording or user file is needed.

```sh
python3 -IB desktop/macos/tests/delivery/av1-aac-window/probe.py
```

English ends at 70 ms. The selected Spanish track ends at 90 ms or 3,969 frames per channel. Each millisecond advances the audio clock by 44.1 frames. For each Start the probe verifies the skipped frames against the original decoded stereo float samples. It then compares four output-side seeks.

- `none` uses ordinary AAC decoding.
- `+0` uses `atrim=end_pts=3969` on the source clock.
- `-1` and `+1` deliberately move that endpoint by one sample. Each last packet must reflect the injected difference.

The probe compares AV1 packet payloads and timestamps across all four files for each Start. Audio columns show the expected remaining frames, the final packet end, the stream duration in 44.1 kHz ticks, the Apple PCM count, the Apple track range in milliseconds and the MP4 audio track header in milliseconds.

On FFmpeg 8.1.1 the filtered 46 ms cut retains 1,940 frames. At 42 ms the sample counts agree but the header reports 49 ms against a 48 ms edit. At 45 ms the seek skips 1,985 frames. The filtered packet end and Apple read both give 1,984 remaining frames while the stream duration is 1,985.

A pass requires agreement across the six filtered controls starting at 40, 46–49 and 89 ms, including both clock lengths. Starts 41–45 and the ordinary rows are observations so that a different FFmpeg version can improve on these readings. Save the version lines and table when comparing systems. This exercises FFmpeg and the platform reader directly. The separate delivery suite exercises the application writer.
