# Recovering pictures next to a real edit

Beta 7 experiment, December 22, 2026. This runs inside an isolated player test. It changes no shipped matcher, desktop build or browser download.

The player divides long comparisons into windows. A delay near or beyond the 32-picture overlap on one side can leave an artificial gap. If an edit is nearby, there may be too little confirmed material between the two gaps to retry them independently. The test asks whether the matcher can recover the missing pictures without filling the real edit.

## Results

Each row has 4,811 eligible picture pairs across ten comparisons. The two directions reuse the same material. Six runs across three engines also reuse it. Never add them to the fixed native evaluation.

| Generated set | Order | Current player | Equal gaps only | Group nearby gaps | Added over current | Still missing |
|---|---|---:|---:|---:|---:|---:|
| Standard | A to B | 4,509 | 4,735 | 4,810 | 301 | 1 |
| Standard | B to A | 4,469 | 4,695 | 4,810 | 341 | 1 |
| Stress | A to B | 4,435 | 4,549 | 4,752 | 317 | 59 |
| Stress | B to A | 4,455 | 4,512 | 4,767 | 312 | 44 |

No wrong pair, ambiguous copy or lost previous match in any row. The unrelated sequence returned no pairs. In the standard case the missed picture is A index 8 versus B index 40 with a 32-picture lead. On the stress set the deletion accounts for the 15-picture difference between directions. Settings, motion and edit position change together, so this test cannot isolate compression as the cause.

[Per-case counts and holes](boundary-results.json) include each set once. We checked equality of the reported per-case data across engines. This measures the same Rust WebAssembly build on the same externally decoded RGB. Browser capture, installed native decoders, the Rust CLI, the FFmpeg filter and actual phone playback require separate tests.

## Test design

[The generator](boundary.cjs) moves two shapes over a scrolling background. No numbers, timecodes or identifiers are painted on the frames. Only the test runner knows each source index. Each 540-frame master uses 96 × 54 pixels at 24 fps with AVC CRF 14 and GOP 48. A second encode uses CRF 24 and GOP 60. Stress uses a different motion phase and speed, CRF 29 and GOP 30 on the second encode, and moves the edit from source index 244 to 229.

We test 31, 32, 33 and 60 leading pictures, then a 60-picture lead with twelve pictures deleted, inserted, replaced, repeated or replaced at the end. The tenth case uses different content. A source index is eligible only if it occurs exactly once on each deck. Each repeated copy and its original are ambiguous. A different index counts as wrong even inside an edit. FFprobe checks every timestamp against its expected 24 fps time before the player sees any frames.

The first retry uses [this pinned equal-gap check](https://github.com/groovybits/ffmpeg-phalign/blob/bb73d5516e9288893340f9218b80f77234375d50/benchmark/experiments/beta7/bridge.mjs). The [second retry](window-retry.mjs) looks for consecutive matches around adjacent holes, using 16 before and 16 after. At the start of a deck it can move unused context to the far side. It caps each local comparison at 300 pictures per input, rejects interrupted or uneven clocks, and reruns the matcher in both orders. A proposal must preserve all earlier coordinates and distances. All proposed pairs must agree in reverse, including their distances. Previously accepted rows stay intact. A steady offset alone can never create a pair. The test fixture holds the full sequence in memory.

## Reproduce

Run from the repository root with Node, Playwright, FFmpeg with libx264, and FFprobe. Use the shared player from this commit. The measured environment used Node 24.24.0, Playwright 1.62.1, FFmpeg 9.0.1 and WebAssembly SHA-256 `b938323401887b262203a7873c5b95426d20e5434db830d8a1988fdc98535271`. Encoder and pixel conversion versions may change the input pictures. The runner checks the SHA-256 of the external test module before use.

```sh
node --test tests/ui/window-retry.test.mjs
tmp=$(mktemp -d)
git -C ../ffmpeg-phalign show bb73d5516e9288893340f9218b80f77234375d50:benchmark/experiments/beta7/bridge.mjs > "$tmp/bridge.mjs"
export VIDEOBENCH_FIXTURE_BRIDGE="$tmp/bridge.mjs"
for setting in standard stress; do
    flag=""
    if [ "$setting" = stress ]; then flag=--stress; fi
    node tests/ui/boundary.cjs $flag > "$tmp/$setting-chromium.json"
    VIDEOBENCH_FIREFOX=1 node tests/ui/boundary.cjs $flag > "$tmp/$setting-firefox.json"
    VIDEOBENCH_WEBKIT=1 node tests/ui/boundary.cjs $flag > "$tmp/$setting-webkit.json"
done
node tests/ui/boundary-check.cjs "$tmp"
```

Use a sibling checkout of ffmpeg-phalign containing the cited commit. Set CHROME_PATH to a Chrome executable to use it in place of bundled Chromium. The WebKit runner uses a narrow touch viewport on a Mac. Device testing remains open.

## Moving part of the context past the edit

A separate pilot compared two additional calls on the same grouped output. The control repeated the grouped retry unchanged. The alternative allowed 8 to 16 consecutive earlier matches next to an internal edit and required the rest of the 32 matches on the far side. Both alternatives keep the same 300-picture cap and the same forward and reverse agreement checks. Use the setup above, then run the following.

```sh
node tests/ui/boundary.cjs --stress --context > "$tmp/context-stress.json"
VIDEOBENCH_WEBKIT=1 node tests/ui/boundary.cjs --context > "$tmp/context-standard.json"
```

In Chrome 159 on the stress case, the deleted original pictures cover A indices 229 through 240. Only eleven matches separate the deletion and a second gap, so the original 16-picture check reaches back across the cut. The control recovered nothing. Checking 11 earlier and 21 later pictures recovered A 252–267 paired to B 300–315. The real deletion remained unpaired. The forward deletion score rose from 508 to 524 of 528, taking the stress total to 4,768 of 4,811. The reverse score stayed at 523 of 528 and 4,767 overall. WebKit 26.5 on the standard case stayed at 4,810 in both directions with either retry. No wrong or ambiguous additions and no lost pairs in these two runs.

Each output includes `repeated`, `shifted` and the added index pairs under `added` for each case and direction. This follow-up used a single engine for each set. It still needs independent sources and other engines. The one-picture difference between directions remains open. The three-engine results above describe the earlier grouped retry only.

## Checking the picture at the edit

The shifted 32-anchor trial above reproduced case by case on Firefox 153
and WebKit 26.5. Both retained the 16 extra forward matches. In a separate
Chrome pilot, 24 and 32 anchors per side after the shift made no further
gains on deletion, insertion or repeat. The remaining asymmetry occurred
where one deck had a single unanswered picture and the other had thirteen.

[The endpoint experiment](edge-retry.mjs) considers only a one-to-many
hole between two runs of 16 accepted pairs. Both sample clocks must be
regular and uninterrupted. Including the anchors, each input may contain
at most 300 samples. Check the two ends of the hole. The proposed match
must have less than half the RGB squared error of **every** alternative
in the opposite window, in both directions. Reject ties. Run the actual
Rust matcher again on that picture and its adjoining 16 pairs, swapping
the inputs for the second pass. Both passes must agree on all 17 pairs
and distances, including every old distance. The original rows stay in
place. The matcher never sees the authored edit map.

| Set | Order | Shifted context | After endpoint check | Unanswered |
|---|---|---:|---:|---:|
| Stress | A → B | 4,768 | 4,769 / 4,811 | 42 |
| Stress | B → A | 4,767 | 4,769 / 4,811 | 42 |
| Standard | A → B | 4,810 | 4,810 / 4,811 | 1 |
| Standard | B → A | 4,810 | 4,810 / 4,811 | 1 |

On December 22 Chrome 159, Firefox 153 and WebKit 26.5 agreed on every
reported stress case. The additional reverse deletion pair was (288, 228)
at distance 4. The insertion yielded (228, 288) and (288, 228) at distance
6. Indices start at zero. The twelve actually removed pictures remained
unpaired. There were no wrong or ambiguous accepts and no lost matches.
Chrome also checked the standard set. These figures measure repeated runs
on two generated sets with supplied RGB. The endpoint rule still needs
independent motion, low-detail and repeat material. It remains test-only
and contributes no new cases to the native release benchmark.

Use the environment and pinned bridge above. [The checker](check-edges.cjs)
compares each report with the previous case ledger and the precise additions.

```sh
node --test tests/ui/window-retry.test.mjs tests/ui/edge-retry.test.mjs
node tests/ui/boundary.cjs --edge > "$tmp/chrome-standard-edge.json"
node tests/ui/boundary.cjs --stress --edge > "$tmp/chrome-stress-edge.json"
VIDEOBENCH_FIREFOX=1 node tests/ui/boundary.cjs --stress --edge > "$tmp/firefox-stress-edge.json"
VIDEOBENCH_WEBKIT=1 node tests/ui/boundary.cjs --stress --edge > "$tmp/webkit-stress-edge.json"
node tests/ui/check-edges.cjs "$tmp"
```
