# Check caption delivery

Compare a local transport stream with its untrimmed export using Node 24. Run one of these commands from the repository root.

```sh
node tools/check-delivered-services.mjs source.ts delivery.ts
node tools/check-delivered-services.mjs source.ts --segments first.ts second.ts third.ts
```

For HLS, list the continuous MPEG-TS segments of one rendition in playback order. Use finished files. Each side supports up to 256 MiB of 188-byte packets, one stable program with one MPEG-2, AVC or HEVC video and up to four teletext PIDs. Playlists, URLs, clock resets and separate subtitle files are outside this check.

The JSON report shows visible updates and clears by CEA-608 channel, CEA-708 service and Level 1 teletext page. It omits filenames and text. A positive delay means the export is late relative to the first picture on each side. The checker reports timing differences only when the full sequence matches. Service identifiers can survive a PID change. A change in wording, layout, teletext descriptor or decoder status warrants a closer look.

The JSON `coverage` field records whether you supplied one file or continuous segments, how many files were checked on the delivery side and how many services the reader found on each side. A pass covers the decoded screens, clears and relative timing in those inputs. Check the playlist, other renditions and player rendering separately.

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

## Check the encoding and packaging steps

Run these tests with FFmpeg, FFprobe, Python 3 and Node 24. They generate all inputs locally.

```sh
python3 -IB tests/queue/caption_roundtrip.py
python3 -IB tests/queue/stream_language.py
```

The eight-second test reel carries CC1 and CEA-708 service 1 inside AVC. The test compares their start and clear times after encoding and packaging as continuous MPEG-TS and four HLS segments. It checks both the source rate and an explicit 30 fps request on the same 30 fps clock. Removing the caption data must flag both services as missing. Check conversions to a different rate separately.

Mapping only video and audio from the original transport stream into MP4 loses teletext pages 888 and 889 before encoding starts. The encoder also warns when it omits a separate subtitle track. Keep the original if those services matter. The audio test checks the first AAC track’s language in each rendition, recording and segment.
