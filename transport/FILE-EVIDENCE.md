# What a recorded transport stream can tell you

Use [Streams](COMPARE.md) to trace a matched picture back to its source packets. Each recording keeps its own program, track identifiers and clock. A packet error near a picture is a lead to investigate. It cannot establish why the picture changed or whether the viewer saw a glitch.

The comparison accepts short, trusted files with 188-byte packets, one continuous program and one MPEG-2, AVC or HEVC video track. The limit is 256 MiB and 4,096 pictures per deck, with 2 MiB for the combined JSON report.

## Which measurements survive recording?

This map follows the [public nic_monitor sources](https://github.com/LTNGlobal-opensource/ltntstools/tree/00a42be5ee9fb55d05c23d8333f7e5ae11722d56/src). The [native reader](BUILD.md) uses the pinned libltntstools Rust bindings for the program model and packet counters.

| Monitor function | Evidence needed | What the bench reports |
| --- | --- | --- |
| Packet and PID counters | TS bytes | Packet counts by PID, continuity events, transport error indicators and discontinuity flags |
| Program discovery and changes | TS bytes | PAT and PMT snapshots, stream identifiers and versions, plus [section checks](examples/table_checks.py) for PAT, selected PMT and DVB SDT |
| Clock and track inspection | TS and PES headers | Raw PCR at 27 MHz, picture PTS and DTS at 90 kHz and [verified audio timestamps](examples/tracks.py) at 90 kHz |
| Multiplex and PID rates | A known continuous recording with usable PCR | Bits per second over the indicated clock window when `--known-continuous` is supplied |
| Splice and ancillary signaling | Recognized tables or video messages | [SCTE-35](CUES.md), [AVC and HEVC metadata](SEI.md), [caption services and signaling limits](DIGITAL.md) |
| Datagram grouping, arrival jitter, bursts and arrival-clock drift | Original network headers and capture timestamps | Unavailable from these files |
| Stream discovery on an interface, capture drops, forwarding, recording and ongoing alerts | An active capture or monitoring process | Outside this recorded-file view |

The file checks cover selected evidence relevant to [TR 101 290](https://github.com/LTNGlobal-opensource/libltntstools/blob/c0dbb901915c175ed24d37019e729dbde360cacd/src/libltntstools/tr101290.h). They include packet alignment, continuity, transport error flags, table structure and CRC, and invalid PCR fields. A broken packet boundary can stop the inspection. The report provides no full compliance verdict, network timing alarms or PCR accuracy certification.

## Read the two clocks

Select the corresponding audio PID on each deck. Compare each track's first verified audio PTS with the first matched picture on that deck. Subtract A's offset from B's. A positive result means B’s first verified audio timestamp falls later relative to the chosen picture pair. A missing or split PES header may leave earlier audio unmeasured. Different track starts, trimming and encoder delay can all change this value. Listening or comparing audio content is still necessary to establish lip sync.

An audio entry needs a unique packet location and timestamp that agree with the original PES header. Ambiguous entries stay unavailable. A missing audio track leaves the picture map intact.

Each `tables_detail` row gives the first and last packet, PID, table ID, version, status and service IDs. Use the packet location to inspect nearby pictures. Rows follow section completion order, including repeated transmissions. The reader keeps service IDs and versions only for intact current sections. A failed CRC, continuity gap, incomplete section or invalid structure leaves those fields unknown. The SDT check excludes unrelated tables sharing PID 17.

## Reproduce the generated controls

After the [native build](BUILD.md), put FrameAlign, FFmpeg and FFprobe on PATH and run from this directory.

```sh
samples=$(mktemp -d)
python3 -IB prove_tracks.py --save "$samples/tracks"
python3 -IB prove_table_checks.py
node ../tests/file-evidence.mjs "$samples/tracks"
# Optional with Playwright and Chromium
node ../tests/ui/file-evidence.cjs "$samples/tracks"
```

* The [audio control](prove_tracks.py) retains 25 picture pairs across a PID remap and a two-second change of clock origin. It verifies 24 audio packet positions and timestamps across 48 kHz mono and 44.1 kHz stereo. The remaining offset is 10,800 ticks, or 120 ms. A silent candidate retains the same 25 pairs.
* The [section control](prove_table_checks.py) checks 17 expected observations including a split header, CRC failures, a changed PMT PID and an interrupted section. A separate two-program recording checks PMT selection against FFprobe for each program. This exercises the section reader independently of the single-program comparison.
