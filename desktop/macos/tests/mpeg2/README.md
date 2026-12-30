# Mac MPEG-2 transport delivery

From the repository root, use Python 3.11 or later, Xcode command line tools and Homebrew FFmpeg with libx264, MPEG-2 video, AAC, MP2 and AC-3.

```sh
python3 -IB desktop/macos/tests/mpeg2/check.py
```

The test generates three MOV files in a temporary directory. It compiles the Mac folder writer and passes each recipe to the same player code the app uses. It verifies the original file after every attempt. No media, user settings or installed app is required.

| Picture | Saved sound | Expected pictures |
| --- | --- | --- |
| 720p30, 16 s | AAC, MP2, AC-3 and video only | 480 per file |
| 1080i, 25 fps, top field first | AAC | 100 |
| 1080i, 30000/1001 fps, bottom field first | AAC | 120 |

Each export uses program 101, PMT PID 4096, video and PCR PID 256 and optional audio PID 257. The check reads packet continuity and clock spacing, counts decoded pictures and verifies presentation times and forced keyframes. For interlaced video it compares the alternating black and white marker rows against the requested field order. Stereo tracks must carry the lower tone on the left and the higher tone on the right. Audio packet counts apply to these generated inputs and the tested FFmpeg encoders.

The reported transport rate uses the entire file size divided by the picture duration. It includes audio and transport overhead. The 100 ms PCR gap limit applies to these local file tests. Network arrival timing, strict CBR, the signed app interface and playback on B need separate checks.

A 24 fps interlaced request, a PID collision, six-channel MP2 and a missing audio track must each fail without leaving a file in the destination.
