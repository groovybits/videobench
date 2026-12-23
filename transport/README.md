# Find the transport packets behind a picture

## Open a recording

In **MPEG-TS**, choose **Scan A** or **Scan B** to inspect a local .ts recording up to 256 MiB. The Mac player also scans the original when a supported program opens in a source deck. The graphs appear automatically. Choose the deck, program and PID. Changing a graph selector leaves playback on its original service.

* **Packet share** shows the selected PID's percentage of all complete packets in each of 96 windows, from the start of the recording to the end.
* **PCR spacing** shows the longest observed interval between clock samples in each window for the chosen program. An empty window has no measured interval. This measures recorded program timing. Network jitter requires arrival timestamps.
* Red marks identify windows with transport, continuity, table checksum or malformed packet errors. Counts and the largest PID bars cover the whole multiplex. The monitor identifies a truncated last packet separately. It cannot infer whether an error affected a decoded picture from counts alone.

This lightweight JavaScript scanner parses 188-byte packets and shows the last complete program map it has seen. It keeps a bounded set of counters while reading in chunks. Use the native comparison for detailed table changes, cues, captions and exact picture-to-packet links.

## Compare recordings by picture

This tool inspects short, trusted local recordings. The native reader runs locally. The shared player opens its JSON reports under **Streams**. The Rust reader uses the pinned upstream libltntstools bindings for program tables and packet counters. The two-deck example uses the existing FrameAlign matcher, then attributes the accepted pictures to transport packets. Transport evidence never creates a match.

1. [Build the reader](BUILD.md) and run `./run.sh` to generate the transport, timing and error cases.
2. [Inspect a program](TIMELINE.md) to find video PID changes, clock segments and the packet that carried a presentation timestamp.
3. [Compare two recordings](COMPARE.md) with FrameAlign on PATH. Run `python3 -IB prove_compare.py` for the generated remux, trim and unrelated-content checks. Add `--browser` to check the console with Playwright.
4. [Inspect recorded SCTE-35 cues](CUES.md) to compare timing against matched pictures and review repeats, cancellations and signals seen on one deck.
5. [Check AVC and HEVC metadata](SEI.md) and inspect the original position of a caption or HDR marker.
6. [Compare closed captions](CAPTIONS.md) on CC1 through CC4, step through display changes and view optional local AVC pictures.
7. [Check digital services](DIGITAL.md), identify missing or damaged packets, compare supported CEA-708 windows and inspect teletext and ancillary stream signaling.
8. [Trace audio clocks and table sections](FILE-EVIDENCE.md) to compare track timing and locate CRC errors by packet and picture.

The low-level reader follows independent program clocks. For a recording of unknown continuity, rates are unavailable. With known continuity, an interrupted clock window starts over. The final per-PID rates include packet headers and stuffing. A recording with two programs has two estimates of one multiplex.

The example handles one continuous MPEG-2, AVC or HEVC video selection on each deck. Select the service on each side of a multiplex. Discontinuous footage still needs decoder-supplied segment information. A repeated timestamp can be ambiguous. Missing clocks and decode timestamps remain missing. The reader does not measure network arrival jitter. Table events cover the program and elementary stream fields in the snapshot. The reader also tracks CUEI registration on type 0x86 streams and selected teletext and ancillary descriptors on type 0x06 streams. Other descriptor-only edits are outside this prototype.
