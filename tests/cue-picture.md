# 2.3 cue report jump

Generate the fixture and run the local report-handler proof with Node.js. Use a new output directory.

```sh
VIDEOBENCH_CUE_FIXTURES=/tmp/videobench-cue-2.3 node --test tests/cue-picture.mjs
```

The command writes two generated six-packet TS files and three JSON reports. Run without `VIDEOBENCH_CUE_FIXTURES` for the same assertions with in-memory files.

1. In the 2.3 web player open **Streams → Open transport report**, then **Open report… → cue.json**. Under **Audio clocks, packets, tables and bitrate → Recorded SCTE-35 cues**, event 8002 shows **Cue and picture program evidence unavailable** while the report is unverified.
2. Open **Check original recordings** and choose `reference.ts` for **Reference A** and `candidate.ts` for **Candidate B**. Wait for **Both recordings match the report digests.** At **Pair 1 of 2**, activate **Go to picture 2 · Program 7 · Exact PTS 7200**. Expect **Pair 2 of 2**, **B · Picture 2**, packet **4** and byte **752**. Picture and packet numbers start at zero.
3. Open `wrong-program.json` and select the same recordings again. Keep **Pair 1 of 2** selected. This report changes B’s program from 7 to 9 and keeps the exact PTS 7200. The cue control is disabled and Pair 1 stays selected.
4. Open `wrong-time.json` and select the same recordings again. Select **Pair 2 of 2**. This report keeps program 7 but claims PTS 0, which belongs to B picture 0 in Pair 1. The cue control is disabled and Pair 2 stays selected.

The files exercise report navigation and evidence checks. The fixture does not validate video playback or decoder output. The Node test uses an in-memory DOM. Browser and device checks require the player.
