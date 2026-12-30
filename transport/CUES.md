# Compare recorded SCTE-35 cues

The Beta 11 example reads scheduled splice commands from local transport recordings. A cue says what the encoder signalled. It cannot establish whether a switch or a commercial actually aired.

[Build the reader and timeline example](BUILD.md), then use the [two-deck comparison tools](COMPARE.md) from this directory with FFmpeg, FFprobe and FrameAlign on PATH.

```sh
python3 -IB prove_cues.py --save build/cue-demo
cd build/cue-demo
../../target/debug/bench-transport reference.ts | grep '^cue'
python3 -IB ../../examples/compare.py --cues reference.ts candidate.ts
python3 -IB ../../examples/compare.py --json reference.ts candidate.ts > compared.json
```

Use a **new** directory with `--save`. Omit that option to run the checks in a temporary directory. The generated pair contains the same 50 MPEG-2 pictures in each recording. The script registers a data stream in the PMT and replaces null packets, preserving every video packet and its offset. FFprobe independently identifies the registered SCTE-35 PID.

| Generated event | Expected observation |
| --- | --- |
| 77 | Two copies in A, one in B. B is 3,600 ticks (40 ms) later against the pictures. The raw clock wraps when adding the adjustment. |
| 88 | Both decks carry an out command. B also carries a cancellation. |
| 99 | Observed only in A. |
| Time signal | One in A. No splice event ID, so no pairing by order. |

## Check delivery through HLS

Run `python3 -IB prove_cue_delivery.py` here. It generates the same five observations in two layouts, with several sections sharing a packet in one recording and one section per packet in the other. It checks both the MPEG-TS segments in playlist order and a new TS remuxed from the playlist. Each comparison requires all 50 pictures to match with resolved packet timestamps on both sides. The controls check that changing the packing preserves the cues and that mapping only video removes them.

The default run reports what the installed FFmpeg preserves with `-map 0 -c copy`. Add `--require-preserved` to fail if either stage loses a registered cue, a repeat or its timing against the pictures. The check covers in-band signalling only, excluding playlist markers and playback.

With FFmpeg 9.0.1, FFprobe exposed three matching section payloads in the shared-packet source and five in the separate-packet source. Both stages retained those respective payloads as private data. All 50 pictures matched, but the reader found no registered SCTE-35 cues in the segments or returned TS.

## See the same comparison in Streams

Open **Streams → Open transport report** and choose the generated `cues.json`. Open **Recorded SCTE-35 cues** to step through event IDs. **Next record** cycles through each packet span for repeated commands. The second report in `segments/cues.json` includes the segmentation examples. The two recording pickers can verify the original files locally.

Run `python3 -IB prove_compare.py --browser` from the transport directory to generate both reports and exercise these controls in the [local browser checks](COMPARE.md).

## Reading the results

`--cues` groups program splice commands by event ID. Counts are in A, B order. Repeats count identical parsed command fields beyond the first observation, excluding packet location and PID. All individual observations remain in `--json`. A cancellation is reported separately from a timing change. Conflicting commands sharing one ID are ambiguous. An observation on just one deck may reflect recording boundaries, damage or an unsupported command.

The timing comparison subtracts the constant B minus A presentation offset of resolved FrameAlign picture pairs from the difference between adjusted cue clocks. All clocks use 90,000 ticks per second. Differences use the shortest signed distance modulo 2³³. No offset is assigned when the resolved pairs disagree, are absent or differ by exactly half a clock cycle. Cues never add or remove picture matches.

`bench-transport` prints tab-separated `cue` or `cue_error`, first packet, first packet byte offset, PID, program and last packet. Cue rows continue with kind, event ID, raw PTS, adjustment, adjusted PTS, duration and auto return. Error rows end with the reason. Packet indexes are zero-based and inclusive. Several commands can share a packet, and one command can span multiple packets. Missing fields are `-` in TSV and null in JSON. Adjusted PTS is (raw PTS + adjustment) modulo 2³³. Duration is signalled, and auto return is 1 or 0 when present.

The reader follows PMT stream type 0x86 with CUEI registration. It verifies section lengths and MPEG CRC, keeps at most one incomplete section per registered program and PID, and discards fragments across table changes, damage or discontinuities. It parses program splice inserts, immediate commands, cancellations and time signals. Null and bandwidth reservation commands have no event. Component, protected, unspecified-length and other unsupported commands are diagnosed. Live cue monitoring remains outside this example.


## Segmentation descriptors on time signals

The optional `transport.cue_descriptors` array in `--json` links each descriptor to its time signal by a zero-based index into that deck’s `cues`. The next field is its zero-based position in the descriptor loop. Multiple signals can share a packet. Native `cue_descriptor` rows follow the parent cue immediately and repeat its first packet, byte offset, PID, program and last packet before the ordinal. The [field list](COMPARE.md) shows the remaining columns.

A `Segment` row preserves the numeric type, segmentation event ID, signalled segment numbers and optional 40-bit duration at 90 kHz. Sub-segment numbers are retained when present on types 0x34, 0x36, 0x38 and 0x3A. The report records the type and byte length of the unique program identifier (UPID) and omits its payload. `Cancel` retains its segmentation event ID. These IDs are independent of splice insert event IDs. The `--cues` summary counts time signals separately and leaves descriptor comparisons to the full report.

An unsupported descriptor tag keeps its numeric tag and the status `Unsupported`. A component descriptor, wrong identifier or malformed field within a framed descriptor yields `Components`, `Identifier` or `Length`, respectively. A length that crosses the descriptor loop invalidates the section. The 4,096-byte section limit and 2 MiB report limit still apply.

The saved `segments/` fixture includes a second pair of recordings with five time signals, eight descriptor rows and a damaged section. It checks that a malformed UPID length cannot hide a valid neighbouring descriptor. No splice or commercial is inferred from these records.
