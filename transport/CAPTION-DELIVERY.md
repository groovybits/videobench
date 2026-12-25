# Check caption delivery

Compare a local transport stream with its untrimmed export using Node 24. Run one of these commands from the repository root.

```sh
node tools/check-delivered-services.mjs source.ts delivery.ts
node tools/check-delivered-services.mjs source.ts --segments first.ts second.ts third.ts
```

For HLS, list the continuous MPEG-TS segments of one rendition in playback order. Use finished files. Each side supports up to 256 MiB of 188-byte packets, one stable program with one MPEG-2, AVC or HEVC video and up to four teletext PIDs. Playlists, URLs, clock resets and separate subtitle files are outside this check.

The JSON report shows visible updates and clears by CEA-608 channel, CEA-708 service and Level 1 teletext page. It omits filenames and text. A positive delay means the export is late relative to the first picture on each side. The checker reports timing differences only when the full sequence matches. Service identifiers can survive a PID change. A change in wording, layout, teletext descriptor or decoder status warrants a closer look.

Exit code 0 means the decoded services agree, the final relative video timestamps match and the reader reported no errors or warnings. Code 1 means a difference or insufficient evidence, including a source without readable captions. Code 2 means invalid input. Check picture alignment and player support separately.

## Generated regression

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

## Switch between two local renditions

Run `node tests/adaptive-program.mjs` with Node 24, Python 3 and FFmpeg with libx264 and FFprobe. The test creates the recordings locally. It selects program 101 from a two-program multiplex and makes two four-segment playlists at 650 and 180 kb/s video targets. Program 202 has different audio and caption timing and a damaged teletext stream, so selecting the wrong program changes the result.

A scripted receiver switches at 2, 4 and 6 seconds. The return stream must preserve the selected 240 AVC pictures, 376 AAC frames, caption updates and clears, and both teletext pages. The test compares track times to the same first picture. A 90 kHz encoder clock keeps the original audio lead. The muxer regenerates PCR, so the test checks the 100 ms spacing separately.

Both complete renditions are required. The receiver uses their counters to calculate a constant adjustment for each video segment before injecting any loss. At every switch the test drops the last outgoing packet, first incoming packet and an interior packet in separate trials. All nine faults must remain visible. A separate counter jump interrupts CC1 and service 1 at the first switch. A four-bit counter alone cannot reveal every loss.

This offline experiment checks the selected route. Live bandwidth decisions, cue messages and playback in an HLS client need separate checks.
