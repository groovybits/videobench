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
