# Finding a displayed picture in a transport recording

The timeline reader follows a program's video stream in an aligned, 188-byte MPEG transport stream. It associates a displayed presentation timestamp (PTS) with a source packet when exactly one eligible video PES header carries that timestamp. Its file offset points to the sync byte of the packet that began that PES. A PES can span many transport packets and can carry several pictures. The offset identifies a timestamp anchor and does not guarantee an independently decodable picture.

## Run the generated check

Use the same prepared Rust and native dependencies as the transport reader, plus FFmpeg, FFprobe and Python 3. Run from this crate's directory.

    ./run.sh

The check builds the example and tests offline. It generates temporary video and audio, measures the resulting recordings and removes the media. The example also accepts your own local recording. This invocation lists program 7's video and PES events without supplying decoded frames.

    target/debug/examples/timeline recording.ts 7 </dev/null

Add a decimal video PID after the program number to select one of several video streams. A requested PID must be declared as video by the selected program. Automatic selection follows changes to a program with a single supported video stream.

To locate displayed pictures, pipe one row per decoded picture into the same example. Each input row contains the segment number, video PID and signed presentation timestamp in original 90 kHz ticks, separated by whitespace. Use a dash for a missing timestamp. For example, this looks up PTS 129600 in segment zero on PID 256.

    printf '0 256 129600\n' | target/debug/examples/timeline recording.ts 7

The output is tab-separated. Packet numbers, byte offsets, segments and input row numbers start at zero.

| Row | Fields after the row name |
|---|---|
| video | Offset where selection or segment changed, program, video PID, PMT stream type, segment |
| inactive | Offset where the selected video became unavailable |
| pes | Segment, video PID, start packet number, byte offset, raw PTS, raw DTS |
| frame | Input row, matched start packet number, byte offset |
| unresolved | Input row and reason |

Raw timestamps use a 33-bit counter at 90 kHz. A dash means that field was absent. Decode timestamps (DTS) describe decoding order. Some tools infer DTS for display even when a PES omits it. The reader reports only explicitly carried DTS and never uses it as a substitute for PTS. Program clock references use a different clock.

## Rust integration

Use [Timeline](timeline.rs) with one selected program per recording. Timeline::new(number) starts with unknown packet continuity. Timeline::with_transport accepts a fresh Transport and an optional video PID. Push every packet once in file order, including null packets. Check finish() at end of input. Discard the reader on errors.

Each result preserves the original PacketReport alongside the current video selection and any completed PES anchor. Record the PID and segment when passing material into the decoder. Carry those identifiers through picture reordering. A decoder may still return older buffered pictures after the transport advances to the next segment. Pass the resulting Frame rows and PES anchors from the same reader to timeline::locate. Use actual presentation timestamps in the original time origin. Exclude any frame whose originating segment is unknown.

The join uses PID, segment and PTS modulo 2³³. This allows FFprobe's negative timestamps at rollover and avoids sorting decode-order B-pictures by packet number. Process a complete bounded batch with the reorder tail, shorter than a full 33-bit counter cycle. Repeated keys on either side are ambiguous. Missing PTS, unmatched timestamps and ambiguous matches have no offset. The PES header reader buffers at most 19 bytes. The offline example stores the batch in memory.

The current reader accepts MPEG-2 PES syntax with stream IDs 0xe0 through 0xef. PMT selection recognizes types 0x01, 0x02, 0x10, 0x1b and 0x24. Generated coverage here uses MPEG-2 video. Changes to the selected program, signaled discontinuity, selected-stream continuity loss or corrupt timing can begin a fresh segment. File input cannot establish network arrival jitter.

## Evidence

[Generated checks](prove_timeline.py) keep FFprobe packet positions out of the join input. They compare returned offsets with each displayed frame's pkt_pos and use the original PES flags to distinguish explicit from absent DTS.

* The original and wraparound recordings each matched 50 of 50 displayed packet positions, including 32 B-pictures. Each carried 18 explicit DTS and omitted 32. The recordings share the same source pictures.
* A PMT remap from PID 256 to 600 matched 100 of 100 positions across repeated presentation times. Removing a video packet started a new segment at the next affected packet.
* [Rust tests](tests/presentation.rs) cover fragmented headers, timestamp marker errors, missing values, explicit zero DTS, discontinuities, rollover, reordering and duplicate timestamps.

These checks measure timestamp attribution on generated streams. They do not measure perceptual image alignment accuracy.
