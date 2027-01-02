# Imported AVC packet jump

Use these two generated, silent, one-second MPEG-TS files with the web player checkout containing the 2.3 imported AVC packet map. Copy or download the two files as-is to a folder available to the system file picker. On iPhone or iPad, save them to Files.

| File in the ignored local output folder | Deck | Program | Video PID |
| --- | --- | --- | --- |
| `.test-imported-avc/reference.ts` | A | 101 | 256, selected automatically |
| `.test-imported-avc/packet-event.ts` | B | 202 | 512, select manually. PID 256 is the control. |

## Try it in the web player

1. Open **Settings for appearance and analyzers**. Under **Analyzers**, enable **Transport stream** and turn off **Analyze on load**, **Audio and A/V drift**, **TS error patterns** and **VMAF after analysis**. Click **Done**.
2. In the deck setup, use **Choose files** on A for `reference.ts` and on B for `packet-event.ts`. On B, choose **Video B → Program 202 · PID 512**. Leave both clips at their default full range.
3. Click **Compare clips** on the deck or in **Report**. When it finishes, open **MPEG-TS**. Under **Selected TS pictures**, check for **24/24 samples located** on each deck. Set the **Seek matched TS pictures** slider to its far left (Pair 1).
4. Open **Report** and click the **B · TS** row containing **0 CC · 0 TEI · 0 CRC · 1 malformed**. Check that it opens **MPEG-TS** at Pair 9. The finding should show **PID 512**, **packet 178**, **byte 33464**, and **nearest mapped sample 9**. The selected B picture should show **packet 177**, **byte 33276**, **PTS 163500** and B time **0.333 s**. Packets count from zero and samples from one.
5. Click **Edit decks** if the setup is collapsed. Choose **Video B → Program 202 · PID 256**, compare again, and return the slider to Pair 1. Click the same B report row. Check for **Outside the selected video PID** and confirm the slider stays at Pair 1.

## Reproduce and verify

From the checkout root, with Node.js 24 and FFmpeg/ffprobe with libx264 on PATH, run:

```sh
node tests/imported-avc/generate.cjs
```

The generator uses the A/B recipe from `tests/ui/imported-mux-event.cjs`. Both files have one program. B carries PCR on the alternate AVC PID 256 and inserts one adaptation-only packet with invalid PCR reserved bits on PID 512. The inserted packet preserves the PES bytes and continuity counter. Test pictures come from FFmpeg's `testsrc2` filter. The generator checks both programs, decoder clocks, original packet offsets and finding behavior with known one-to-one pairs before writing the two files. It prints freshly measured coordinates if the encoder build changes the packet layout.

Measured on macOS arm64 with Node.js 24.18.0 and FFmpeg/ffprobe 8.1.1. A had 195 packets and zero errors. B had 374 packets and one malformed packet. The checkout's WASM decoder and imported AVC map verified 24 samples per selection across A and both B PIDs. With known pairs, the finding returned Pair 9 on PID 512 and no pair on PID 256. Both files matched the existing recipe byte for byte and repeated generation produced the same SHA-256 digests.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `reference.ts` | 36,660 | `69650fb54d6ecddc34a2754c226865de35f484ada05dc2582ac8ad8c24115b89` |
| `packet-event.ts` | 70,312 | `c2b9ca606161f932f7d0e870bfc44bab703ed21980e81b71e448cdb40ed4dafa` |

Browser file picking, matching and navigation remain for the lead to verify on the 2.3 candidate. Run the steps above on the candidate, or start the local web player with `python3 -B tools/serve.py --port 0` and open the printed URL.
