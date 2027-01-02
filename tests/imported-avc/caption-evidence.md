# 2.3 imported AVC caption evidence

The generated files carry identical pictures and a 15-frame caption delay at 30 fps. Generate a fresh pair from the checkout root and assign B its own video PID while preserving the PES timestamps.

```sh
python3 -B transport/caption_samples.py .test-avc-caption-23
ffmpeg -nostdin -v error -n -copyts -i .test-avc-caption-23/flash-b.ts \
  -map 0:v:0 -map 0:a:0 -c copy -mpegts_copyts 1 \
  -mpegts_service_id 202 -mpegts_start_pid 512 -f mpegts .test-avc-caption-23/flash-b-512.ts
```

| Deck | File | Program | Video PID | First flash | PES PTS (90 kHz) | Picture index |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A | `flash-a.ts` | 7 | 256 | 1.000 s | 222000 | 30 |
| B | `flash-b-512.ts` | 202 | 512 | 1.500 s | 267000 | 45 |

The offline Node check used FFmpeg-decoded thumbnails and ffprobe timestamps. The checkout matcher returned 240 pairs. In a minimal DOM, the production caption reader and transcript handler passed the checks for CC1 and 708 S1. The A and B transcript buttons showed distinct times, sought the owning deck and selected its own picture. Both services reported start and clear delays of +500 ms. A's jump left B before its first change. The local harness is in the ignored fixture directory as `check.mjs`.

Browser and device checks are pending. Start the local web player with `python3 -B tools/serve.py --port 0` and open the printed URL. Open the two files as A and B and choose **Compare clips**. Under **MPEG-TS → Captions → Closed captions & teletext → Timed transcript**, select CC1 on each deck. Use the keyboard to activate A's **1.000 s** and B's **1.500 s** `FIRST FLASH` buttons and check the two positions above. Repeat with 708 S1 on both decks.
