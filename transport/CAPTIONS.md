# Compare closed captions on two recordings

Beta 11 supports CEA-608 services CC1 through CC4 in recorded AVC and HEVC transport streams. A picture can match even when the words change or arrive late. Use this view to check both. The same flag also enables [supported CEA-708 services](DIGITAL.md).

## Try it

[Build the native reader](BUILD.md) and put FrameAlign, FFmpeg, FFprobe and Python 3 on PATH. From the transport directory, run the following on two short, trusted, single-program recordings.

```sh
./run.sh
python3 -IB examples/compare.py --json --captions reference.ts candidate.ts > captions.json
```

**The report contains readable caption text.** Keep it with the original recordings. Leave out `--captions` to retain only the [SEI message information](SEI.md) for captions. Neither mode exports raw message bytes or video. The [transport limits](COMPARE.md) apply, including 4,096 pictures per recording and 2 MiB per report.

1. Choose **Streams → Open transport report → Open report** and select the JSON.
2. Open **Closed captions**. Choose a service. Counts show changes in the displayed screen, including erases. Step to the next or previous change on either deck. An unpaired picture stays on its own deck.
3. For an optional local overlay, use **Check original recordings** to verify both original files against the report. Choose **Show pictures** in the caption panel. Closing the view stops preview decoding. Returning to report-only mode releases both files.

Each change replaces one service's visible screen. The comparison looks at the characters, positions and foreground styles on the selected pictures. For matching text, Δ compares the ages of the last changes on the two original 90 kHz presentation clocks. Positive means the change on B is more recent. For example, if both pictures show the same word and it appeared two frames later on B at 30 fps, Δ is +6,000 ticks, or +66.667 ms. The measurement is relative to the selected pair. Repeated wording alone cannot establish a common cue. Unpaired pictures and missing timing give no delta.

## What the reader measures

The [SEI reader](sei.rs) recognizes ATSC A/53 data in registered user data. Only valid field 1 and field 2 triplets with unique PES packet and picture time anchors enter [the track](caption_track.rs). It restores display order before the [decoder](cea608.rs) interprets controls. One display picture can carry several commands. Pop-on edits stay hidden until the swap. Paint-on and roll-up edits affect the displayed screen. Duplicate controls, erasure, positioning, foreground color, white italics, underlining and extended characters have focused controls. Caption evidence never creates or removes a picture match.

The optional `decks[i].captions` object has format `cea608/1`. Each entry in `changes` is `[picture, service, runs]`. A run is `[row, column, style, text]`. Pictures and coordinates start at zero. Services run from 1 to 4. The grid has 15 rows and 32 columns. Styles 0–7 are white, green, blue, cyan, red, yellow, magenta and white italics. Add 8 for underline. An empty run list clears the screen. An absent object means the deck was unmeasured.

* `unresolved` counts skipped pairs with no unique picture anchor. `parity_errors` counts bytes with bad odd parity among anchored pairs. A corrupt byte discards its entire pair. One missing command can affect later screens. Blank output alone cannot prove captions were absent.
* Start each recording with an empty decoder. Segments with a changed video selection are rejected. A timestamp can apply to more than one picture in a PES. Use one access unit per timestamp for picture-level attribution.
* XDS, text services, background effects and flashing are outside this CEA-608 decoder. See the [digital caption and signaling guide](DIGITAL.md) for teletext and OP-47 limits.
* The overlay is a placement preview. It uses WebCodecs on progressive square-pixel 8-bit 4:2:0 AVC up to 1080p with complete packet anchors, an access unit delimiter, one slice per picture and parameter sets at the IDR. A seek reads back at most 120 pictures and 16 MiB. Color can vary on untagged material. Unsupported inputs, including HEVC, retain the independent text view. No video leaves the device.

## Try a known half-second delay

From the transport directory, run the following with FFmpeg, FFprobe, libx264 and the lavfi input with caption support. Choose a new output directory.

```sh
python3 -IB caption_samples.py flash-test
```

The two eight-second H.264 transport streams contain the same moving pattern, three white flashes and short tones. The generator checks decoded pictures and sound against the original. It verifies every caption packet and time with FFprobe and checks CC1 text and cue times with FFmpeg. The captions travel inside the video. They are visible only with a caption decoder.

| CC1 and 708 service 1 | A | B |
| --- | --- | --- |
| FIRST FLASH | 1.0 s | 1.5 s |
| NEXT FLASH | 4.0 s | 4.5 s |
| LAST FLASH | 6.0 s | 6.5 s |

Each cue lasts 1.2 seconds. With the [native reader](BUILD.md) built, compare the two files and open the result under **Streams → Open transport report**.

```sh
python3 -IB examples/compare.py --json --captions flash-test/flash-a.ts flash-test/flash-b.ts > flash-test/flash.json
```

Use **Closed captions** to inspect changes. From the repository root, run `node tests/ui/caption-delay.cjs transport/flash-test` with the [browser test setup](../RELEASE.md#repeat-the-tests) to verify all three cues on CC1 and 708 service 1. The delayed words on B are intentional. The picture and audio clocks should stay aligned. For additional generated recordings with multiple services and a damaged packet sequence, follow the [digital caption checks](DIGITAL.md).

## Reproduce the checks

Use a new output directory. The browser check requires Playwright and Chromium with AVC support. Set `CHROME_PATH` if needed.

```sh
python3 -IB prove_captions.py --save build/cc-check
cd ..
node tests/transport.mjs
node tests/transport-picture.mjs transport/build/cc-check
node tests/ui/captions.cjs transport/build/cc-check
```

The [generator](prove_captions.py) creates 30 reordered pictures per deck for each codec. Both comparisons preserve the 30 known pairs. Expected changes total 10 on A and 8 on B per codec. CC1 appears late, CC2 rolls, CC3 changes text and CC4 loses a pair to bad parity. Withholding both transmission times of the CC1 and CC3 swap leaves four pairs unresolved and both captions hidden. The browser check compares selected AVC canvases with all 30 FFmpeg pictures to check the displayed IDs and verifies that HEVC still shows text. These are synthetic controls for the stated cases.
