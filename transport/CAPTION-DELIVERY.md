# Caption delivery regression

Run this check from the repository root.

```sh
node tests/caption-delivery.mjs
```

The test uses Node 24, Python 3, FFmpeg and FFprobe. Verified locally with FFmpeg 9.0.1. The fixture generator reads only the bundled flash example. The test uses a private temporary directory, permits only local file inputs to FFmpeg and reads the checked-in caption module directly. It requires no browser or external service.

It checks each service's actual text, clear events, issue flags and 90 kHz presentation times relative to the first video picture. FFprobe checks all 240 video packet presentation times. **Exact** means all events agree with the source on that clock.

| Generated path | CC1 and 708 S1 | Teletext 888 and 889 |
|---|---|---|
| A, TS remux to new PIDs | Exact | Exact |
| A, four continuous HLS TS segments | Exact | Exact |
| A, HLS back to TS | Exact | Exact |
| A, video and audio only in HLS | Exact | Missing |
| A, remove AVC SEI | Missing | Exact |
| A, remove AVC SEI and omit subtitles | Missing | Missing |
| A, delay subtitle timestamps by 22,500 ticks | Exact | Same text, starts and clears 250 ms late |
| B, TS remux and continuous HLS segments | Exact | Both loss indicators vanish, page 889 shows ORPHAN at 5 s |

B has a deliberately missing header. On the source, both pages indicate data loss at 5 s. Valid headers restore page 888 at 5.1 s and page 889 at 5.2 s. Remuxing regenerates continuity counters, hiding the interruption. Page 888 appears to remain continuous. The orphan row updates 889 until its fresh header arrives. The test checks this changed behavior explicitly.

The four-service HLS path uses FFmpeg's segment muxer with an HLS playlist, MPEG-TS segments and `-individual_header_trailer 0` to keep continuity counters across cuts. The A/V-only path uses the HLS muxer. All segments in a playlist feed one decoder in order, preserving captions loaded before a cut and shown after it. The test covers timed payload delivery. It does not verify adaptive switching, standalone segment playback, subtitle conversion to WebVTT or support in a specific HLS player.
