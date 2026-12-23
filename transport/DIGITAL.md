# Digital captions on a matched pair

A matching picture can carry a different caption, a delayed caption or no comparable service. This Beta 11 development reader checks a subset of CEA-708 in AVC and HEVC recordings. It also reports selected program map table (PMT) descriptors for teletext and ancillary streams.

## Check a service

[Build the transport example](BUILD.md). Use two trusted, short, single-program recordings and keep the report private. The optional flag includes readable text from both caption standards.

```sh
python3 -IB examples/compare.py --json --captions reference.ts candidate.ts > captions.json
```

1. Open **Streams → Open transport report** and choose the report. Expand **Closed captions**.
2. Choose a digital service such as **708 S1**. A number on the right of each deck letter counts visible screen changes. **Next change** and **Previous change** step through the combined picture map. The transcript below each window helps when the letters in the overlay are small.
3. Compare text, location, style and timing. The playback example uses the selected original picture from each deck. To show pictures behind the captions, verify both files under **Check original recordings** and choose **Show pictures**. The local overlay supports the [AVC subset](CAPTIONS.md) and approximates the display within a 42-column safe area. The comparison uses the exported coordinates. HEVC retains the text view.
4. If a service appears on just one deck, check the packet count and warnings. A missing service block, loss of packet continuity, an unsupported command and an unmeasured track have different meanings. An unavailable screen has no timing comparison.

In the generated example, service 1 first shows LABS at picture 3 on A and 5 on B. At picture 5 both decks show the same text. B is 6,000 ticks later, or 66.667 ms at 90 kHz. At picture 6, service 9 shows EAST and WEST in different positions. Since the text differs, the player leaves the timing delta unavailable. Service 2 appears on A alone.

## Timing and limits

The [packet assembler](dtvcc.rs) consumes digital words in picture order, independently of [CC1–CC4](CAPTIONS.md). It retains both ends of a packet that spans pictures and validates all block lengths before updating the services. The screen snapshot uses the picture where the complete packet became available. This is a reproducible measurement convention. A real receiver can schedule or render its output differently. For another implementation of the packet and service headers, see [AndroidX Media's CEA-708 reader](https://github.com/androidx/media/blob/release/libraries/extractor/src/main/java/androidx/media3/extractor/text/cea/Cea708Decoder.java).

* The [window decoder](cea708.rs) handles up to eight windows per service. It supports a subset of left-justified, left-to-right text, explicit line breaks, upward scrolling, pen position, foreground RGB, italics, underlining, show, hide, toggle, clear, delete and reset. It covers G0 and most G1 characters.
* Delay commands, extended characters, unsupported layouts, automatic wrapping beyond the row and unsupported effects invalidate the affected service. Font, border, edge and background styling are outside the comparison. A new definition or reset can start a fresh state. A lost packet invalidates prior screens because its service IDs are unknown.
* A digital word without a unique presentation anchor could join the wrong fragments. The reader withholds digital decoding for that recording and counts the unresolved words. Independently timed CEA-608 controls remain available. A digital error cannot add or remove picture pairs.

The `--captions` option adds a `digital` object of format `cea708/1` to each deck. All picture IDs are zero-based. An older report without this object has no digital measurements.

| Field | Recorded values |
| --- | --- |
| packets | First picture, completion picture, sequence number and a list of service number and byte count pairs |
| errors | Picture, reason and service number. Service 0 marks a packet-level problem. Reasons include sequence, truncated, orphan, block and unsupported. |
| changes | Picture, service number and visible windows. An empty list means a known blank screen. A null value marks unavailable state. |
| unresolved | Number of digital words without a reliable picture anchor |

Each window gives its ID, priority, relative flag, vertical and horizontal anchor coordinates, anchor point, row count, column count and runs. A run holds zero-based row, column, style and text. The lower six bits of the style hold RGB with two bits per component. Bits 6 and 7 indicate italics and underline. Reports exclude raw caption bytes. The [combined report limit](COMPARE.md) remains 2 MiB.

## Teletext and ancillary signaling

Open **Packet counts, bitrate and clocks** in a transport report. When descriptors are present, select a private stream on either side to see the advertised PID, language, type and page. The selection follows the program map at the selected picture's packet. The optional `transport.carriage` rows store snapshot packet, elementary PID, kind, language, type, magazine and two-digit page number. Magazine 8 and page 88 display as 888. The last four fields are null for non-page indications.

The [table reader](programs.rs) inspects private data streams for DVB and VBI teletext, VANC registration and SMPTE 2038 descriptors. It keeps an empty ancillary descriptor separate and flags invalid teletext entries. An advertised PID can have zero recorded payload packets. **These descriptors cannot confirm that OP-47 captions were carried.** The reader does not decode teletext pages or OP-47 payloads. Results are limited to snapshots returned by the pinned library. A descriptor edit with an unchanged PMT version can go unnoticed.

## Reproduce the controls

Use fresh output directories, FFprobe with the lavfi movie source and caption side data, and Playwright with AVC-capable Chromium.

```sh
python3 -IB prove_digital.py --save build/digital-check
python3 -IB prove_carriage.py --save build/carriage-check
cd ..
node tests/digital.mjs transport/build/digital-check
node tests/carriage.mjs transport/build/carriage-check
node tests/ui/digital.cjs transport/build/digital-check transport/build/carriage-check
```

The [digital controls](prove_digital.py) cover AVC, HEVC, reordered packet fragments, mixed 608 and 708, extended service 9, sequence wrap, loss and recovery. Three comparisons reuse some recordings and check 90 pair positions, 38 complete packet observations and 40 screen changes, including one unavailable screen. The [descriptor controls](prove_carriage.py) retain 25 picture pairs with different announced pages on the two decks. A separate recording changes and then removes its descriptor set. These counts describe generated cases only.
