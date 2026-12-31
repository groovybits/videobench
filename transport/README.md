# Find the transport packets behind a picture

## Open a recording

In **MPEG-TS**, choose **Scan A** or **Scan B** to inspect a local .ts recording up to 256 MiB. The Mac player also scans the original when a supported program opens in a source deck. The graphs appear automatically. Choose the deck, program and PID. Changing a graph selector leaves playback on its original service.

* **Packet share** shows the selected PID's percentage of all complete packets in each of 96 windows, from the start of the recording to the end.
* **PCR spacing** shows the longest observed interval between clock samples in each window for the chosen program. An empty window has no measured interval. This measures recorded program timing. Network jitter requires arrival timestamps.
* Red marks identify windows with transport, continuity, table checksum or malformed packet errors. Counts and the largest PID bars cover the whole multiplex. The monitor identifies a truncated last packet separately. It cannot infer whether an error affected a decoded picture from counts alone.

This lightweight JavaScript scanner parses 188-byte packets and shows the last complete program map it has seen. It keeps a bounded set of counters while reading in chunks. Use the native comparison for detailed table changes, cues, captions and exact picture-to-packet links.

## Check a recording

* **TR 101 290** counts continuity errors, transport error indicators and PAT/PMT checksum failures across the scanned multiplex. Packet positions start at zero. The list shows up to five examples, one per affected graph section. The checks use packet order. They cannot establish timing compliance, packet loss or the condition of an entire service.
* **SCTE-35** shows registered cue PIDs. For supported files, compare timed program `splice_insert` events and section CRCs. A damaged section can fail even when the PAT and PMT have no errors. Its event ID cannot be trusted. Packet numbers identify the end of each section.
* **SEI** shows metadata carriers. For supported AVC, compare how many pictures carry caption markers and the first such picture in presentation order, starting at zero. A PES packet index points to the start of that picture's packetized stream. A marker alone says nothing about caption text.

Direct cue and SEI details require a complete, stable single program up to 8 MiB. The cue check reads up to 128 sections on one registered PID and shows the first five. The SEI check requires one progressive H.264 picture per PES, distinct presentation times and up to 4,096 pictures on one AVC PID. For other layouts, open a [native transport report](BUILD.md). Its A and B observations are separate from the scanned decks. Verify the report against its original files before relying on packet locations.

## Monitor several PIDs

**All PIDs** stacks packet share across the recording. **Overlay** compares traces on a common scale. Select a small graph to inspect one PID. Each page breaks out up to 16 PIDs. Other traffic still counts in the total. The cursor reports packet positions in the same window for every trace. The packet axis does not assume a constant bitrate.

## Network timing

On the Mac choose **Tuner** beside either tape or **File → Live Tuner…** (⌘L), select UDP or RTP and start a capture on a feed you control. The [Rust receiver](../tools/transport-iat/README.md) measures the interval between successive accepted datagrams on one flow. Seven TS packets inside one datagram have one arrival. Socket buffering and scheduling can affect the measurement. A long interval alone does not prove a lost packet.

In the browser, choose **MPEG-TS → Network timing · IAT → Open IAT report**. Use the receiver’s JSON or JSON Lines output. Review the mean and peak in each 250 ms window. A blank has no measured interval. A zero is a measured tie. The histogram counts each interval once, up to and including the displayed limit, with a final bucket over 100 ms. Older reports can carry only the timeline. Without a matching recording the graph stands on its own.

To find a packet in the arrival timeline, keep **Save TS** and **Save IAT…** outputs from the same Mac capture, or [save both with the receiver](../tools/transport-iat/README.md#inspect-the-arrival-timeline). Scan the original TS on either deck and open its report. **Recording verified** means the SHA-256 and packet count match a complete file of 188-byte packets. Select a packet section or follow a finding to see its receiver window. The 96 graph sections divide the recording by packet position. The receiver windows divide elapsed time into quarters of a second. VideoBench uses the packet counts in each receiver window to connect them. A remux, a missing fingerprint or a partial packet leaves timing independent.

The [native file reader](BUILD.md) uses Rust bindings to libltntstools for the program model, stream descriptors, SCTE-35 stream identification and per-PID packet, continuity and transport error counters. Its file-processing clock cannot measure arrival timing. [NIC Monitor](https://github.com/LTNGlobal-opensource/ltntstools/blob/00a42be5ee9fb55d05c23d8333f7e5ae11722d56/src/nic_monitor_pcap.c#L297-L317) uses packet capture timestamps. The local UDP receiver timestamps socket reads directly. The web file scanner reads packet positions and encoded clock references.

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
