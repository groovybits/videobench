# Locate a matched picture on both transport decks

Run the [native build](BUILD.md) from this directory. Add FrameAlign with `--sadd` to PATH alongside FFmpeg, FFprobe and Python 3. The comparison is an optional local example for small, trusted MPEG-TS recordings with MPEG-2, AVC or HEVC video. Choose one continuous program and video PID per side, with aligned 188-byte packets and a 90 kHz timebase. The [direct packet graphs](README.md#open-a-recording) need only a recording.

```sh
./run.sh
python3 -IB prove_compare.py
python3 -IB examples/compare.py reference.ts candidate.ts > compared.tsv
python3 -IB examples/compare.py --json reference.ts candidate.ts > compared.json
```

## Select services in a multiplex

Use the program numbers shown in the **MPEG-TS** tab. For two services in the same recording, pass the same path twice. If one program has more than one video stream, add the corresponding `--left-pid` or `--right-pid` with its decimal or hexadecimal video PID.

```sh
python3 -IB examples/compare.py --json --left-program 101 --right-program 202 a.ts b.ts > compared.json
python3 -IB prove_mpts.py
```

The reader refuses ambiguous selections. It uses a temporary stream copy of each explicitly selected video to isolate decoding. It checks that the service number, codec and complete sequence of displayed timestamps agree. Packet positions, clocks and table evidence refer to the input recording. If a recording ends partway through a packet, the report includes the remaining byte count in `tail_bytes`. Those bytes still participate in the full size and SHA-256 check. They cannot contribute a packet, clock or picture anchor. A fragment without a sync byte is rejected.

To exercise the direct graphs with generated recordings, run `node tests/packet-meter.mjs` and `node tests/ui/packet-meter.cjs` at the repository root with Playwright and Chromium available.

[Generated checks](prove_mpts.py) use two services with the same frame count and different start times. They compare both directions after reordering the programs, compare unrelated services within a multiplex, test two video PIDs inside one program and verify packet offsets directly against the originals.

[compare.py](examples/compare.py) uses FrameAlign's returned picture IDs to pair the decks. Each zero-based ID refers to a displayed picture in its own file. FFprobe provides its original signed presentation timestamp. The [Rust timeline](TIMELINE.md) resolves that timestamp against the deck's video PES headers. Neither decode order, equal row numbers nor equal timestamps across decks establish a picture match.

The first TSV column distinguishes paired pictures, unpaired pictures on A or B, and unresolved anchors. Paired rows come first. Unpaired rows follow on their respective sides. Each deck has these columns.

| Column | Meaning |
|---|---|
| frame, pid | Displayed picture ID and decimal video PID |
| frame_pts | Original decoded PTS in 90 kHz ticks |
| packet, byte | Zero-based index and byte offset of the TS packet that started the PES |
| pes_pts, pes_dts | Original 33-bit PTS and explicitly carried DTS in 90 kHz ticks |
| anchor | Packet, MissingFramePts, NoPes or Ambiguous |

A dash preserves missing information, including absent DTS. An unresolved anchor leaves the picture pair intact. A PES offset identifies a timestamp anchor and can precede the start of the picture. It does not imply an independently decodable access point. The example rejects multiple selections or differing decoder frame counts. It buffers results in memory and assumes both decoders expose the same displayed pictures for each input.

[prove_compare.py](prove_compare.py) generates two seconds of video with B-pictures, remuxes it with a different program, PID and time origin, then cuts the front of one copy. FFprobe packet positions are read separately after comparison. The full pair matched 100 of 100 positions. The shortened case matched 88 of 88 positions, including the 12 unpaired pictures. The first pair was A12 with B0. Reversing the decks moved the gap to B. Injected missing, duplicate and unmatched PTS remained unresolved. These are packet attribution checks on generated material.

## Export a console report

Use `--json` to write a single `videobench.transport/1` object to standard output. Keep the two original TS files in the same deck order. The report contains no video, audio, paths or filenames. Adding [--captions](CAPTIONS.md) on AVC and HEVC recordings includes readable CEA-608 and [supported CEA-708 text](DIGITAL.md). It contains SHA-256 fingerprints, so treat it as a record of the files you compared.

* `decks` holds reference A and candidate B in order. Each entry has a lowercase hexadecimal `sha256` over every original byte, integer `bytes`, `program`, `pid` and a `frames` array in display order.
* Each frame is `[frame_pts, packet, byte, pes_pts, pes_dts, anchor]`. Units match the TSV columns. Missing numbers are `null`. The anchor is `Packet`, `MissingFramePts`, `NoPes` or `Ambiguous`.
* `pairs` contains strictly increasing zero-based `[a_frame, b_frame]` IDs. Unpaired frames stay in their own arrays. The trimmed example starts at `[12, 0]`. The unrelated example retains all 50 and 25 pictures with an empty pair list.

The export accepts up to 256 MiB and 4,096 decoded pictures per file. It rejects oversized input or a report over 2 MiB without printing a partial JSON report. It checks both original file hashes before and after analysis as well as file identity, size and modification time. Only use the output after a successful exit.

## Open the report in GroovyVideoBench

Choose **Streams → Open transport report → Open report** and select `compared.json`. Use the slider or step buttons to inspect a pair. Select an unpaired range to walk just those pictures. This view uses the native picture IDs in the report. It stays independent of any loaded preview clips.

Expand **Audio clocks, packets, tables and bitrate**. Choose the corresponding audio PID on each side. The first verified timestamps are compared against the first matched picture pair. Stepping through pictures also shows the nearest observed audio PTS on each deck. Use the table selector to isolate flagged sections or a specific kind of table. **Go to picture** selects the nearest located video packet, even if its picture has no partner. Packet order can differ from display order.

[Recorded evidence](FILE-EVIDENCE.md) describes the optional per-deck fields. Each `audio` row gives the PID, codec, sample rate in Hz, channel count and a list of packet and raw PTS pairs. `tables_detail` records section spans, identifiers and status. A report without these fields remains readable. Timestamp checks cannot establish lip sync by themselves.

**Check original recordings** compares the size and SHA-256 of each selected recording with its entry in the report. A missing or mismatched recording hides the readings until both match or you explicitly return to report-only mode. Matching digests identify the files. They cannot authenticate the person who made the report or validate its conclusions.

From this directory, run `python3 -IB prove_compare.py --browser` to open the generated reports in local Chromium with Playwright. Set `CHROME_PATH` if needed. The check exercises full, trimmed and unrelated inputs, swapped recordings and invalid JSON at three screen widths. From the repository root, `node tests/transport.mjs` checks the importer without a browser.

## Compare packet counters and program clocks

Expand **Packet counts, bitrate and clocks**. Each strip spans one recording in packet order. Click it to select the nearest located picture. Arrow keys step by packet position. Home and End jump to the first and last located pictures. B-picture reordering can make these differ from display order. The picture controls above the strips still follow display order. An unresolved timestamp has no location on the strip and remains visible in the picture controls.

Use the PID selector for per-stream counts. The event slider steps through table snapshots and packet flags independently of the pictures. A transport error, a continuity counter event and a gap in the match map have different meanings. File inputs provide no arrival timestamps. The prior PCR field shows a raw sample in 27 MHz ticks, never an interpolated clock.

With two recordings of known continuity, add `--known-continuous` to request the final uninterrupted rate windows. For other recordings leave this off and the report withholds rates.

```sh
python3 -IB examples/compare.py --json --known-continuous reference.ts candidate.ts > compared.json
```

The `transport` object on both decks contains the following arrays. Older reports without this object still open in the picture view.

| Field | Row order |
| --- | --- |
| pids | PID, packets, continuity errors, PCR samples, transport errors |
| pcr | packet, PID, raw 27 MHz ticks |
| events | packet, PID, type, cumulative per-PID count for cc or tei, or 1 for a discontinuity or invalid PCR |
| tables | packet, change, program, PMT PID, PCR PID, PAT version, PMT version. Invalidation clears the last five values. |
| window | PCR PID, first packet excluded, last packet included, elapsed ticks. Null when unavailable. |
| rates | PID, packets in the measured interval, whole bits per second |
| cues | first packet, last packet, PID, kind, event ID, raw PTS, adjustment, adjusted PTS, duration, auto return |
| cue_errors | first packet, last packet, PID, diagnostic reason |
| carriage (optional) | table packet, elementary PID, descriptor kind, language, teletext type, magazine and page. See [signaling limits](DIGITAL.md). |
| cue_descriptors (optional) | cue index, ordinal, tag, status, segmentation event ID, type ID, duration, segment number, segments expected, sub-segment number, sub-segments expected, UPID type, UPID length |

[Recorded SCTE-35 cues](CUES.md) describes the 90 kHz fields and the separate `--cues` summary.

## Packet bitrate by PID

For a known continuous recording, `target/debug/bench-transport --known-continuous recording.ts` appends tab-separated `pid_rate` rows after the existing PID totals. Fields after the row name are final packet index, final byte offset, PCR PID, program number, measured PID, starting packet index, elapsed 27 MHz ticks, packet count and bits per second.

Each program clock measures the **entire multiplex** over its own final uninterrupted interval, excluding the first clock packet and including the last. The sum includes other services, tables, packet headers and null packets. Never add totals across program clocks. Whole-bit rounding distributes the residual by largest remainder. Unknown continuity, clock resets and damaged intervals with too few fresh observations withhold rates. Three valid clock observations are required. [prove.py](prove.py) verifies a 1,200,000 bit/s single-service input and independent 2,400,000 bit/s sums for both clocks of the same dual-service recording.

[AVC and HEVC metadata](SEI.md) is included as an optional per-deck SEI array in the JSON report. The MPEG-2 example keeps its existing packet and picture fields.
