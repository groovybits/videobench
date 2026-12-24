# What the RC1 frame checks found

A missing match tells you where to look. It does not establish that the encoder dropped a picture. In five independent comparisons with eligible frames the matcher returned no pairs at all. All five involved Hall Monitor, with a frame rate conversion, interpolation or an intentionally incorrect field order.

| Native picture test | Cases | Exact / eligible pairs | Coverage | Missed | Wrong time | Extra | Empty with targets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed development | 176 | 9,737 / 15,365 | 63.37% | 5,628 | 0 | 0 | 23 of 144 |
| Fixed evaluation | 210 | 10,675 / 18,354 | 58.16% | 7,679 | 0 | 0 | 35 of 172 |
| Independent review | 68 | 3,625 / 5,978 | 60.64% | 2,353 | 0 | 0 | 5 of 56 |

**Coverage** measures how many uniquely identifiable original pairs were found. Each comparison counts once. We checked it in both directions, using the FrameAlign command and the Rust-backed FFmpeg `framealign` filter. The two paths share matching code. An edit list created before compression supplies the expected frame positions. A wrong time pairs an eligible picture with the wrong original. An extra is an answer where there is no unique target. Cases without targets still test whether the matcher can abstain.

**Regression.** The fixed suite kept every previously accepted pair and reproduced all 386 saved traces. Checks included indices, timestamps, distances, steps, gap hints and the decoded pixels on both output streams. Coverage stayed level. Timing and executable hashes can vary between builds.

**Independent review.** We froze the [four source components](../../suite.json), settings, models, report formats, inputs and scoring rules before opening Coastguard and Hall Monitor. We used the same 34 release transformations on each source. Reversing the inputs changed no accepted coordinate after restoring A/B order. The two clips are now known examples. Future work must identify them as such.

These are short, normalized 256 × 144 pictures from a specific test set. The percentages do not estimate performance on an arbitrary broadcast, a browser preview or live feeds. These runs use no audio or VMAF. VMAF is an optional quality measurement for finished files.

## Repeat the checks

Use the [installation guide](../../INSTALL.md) for both matching tools. The tested build used Python 3.14.7, NumPy 2.5.2 and stock FFmpeg and FFprobe 9.0.1 to assemble the tests. The patched executable runs only the comparison graph. Keep the stock tools on PATH. From this repository, create separate directories for the two reviews.

```sh
set -eu
run=$(mktemp -d)
git clone --filter=blob:none --no-checkout https://github.com/groovybits/ffmpeg-phalign.git "$run/filters"
git -C "$run/filters" checkout --detach 3f764a4aed13a41b841a1dddabbb3a1a16b7c39d
bench="$run/filters/benchmark"
mkdir "$run/build" "$run/independent-cache"
ln -s "$(command -v framealign)" "$run/build/framealign"
ln -s "$(command -v ffmpeg-phalign)" "$run/build/ffmpeg"
```

For the independent check, put [Hall Monitor](https://media.xiph.org/video/derf/y4m/hall_monitor_cif.y4m) and [Coastguard](https://media.xiph.org/video/derf/y4m/coastguard_cif.y4m) in `$run/independent-cache` with the original filenames. The [offline runner](../../tools/rc1_review.py) verifies lengths and SHA-256 against the [source manifest](https://github.com/groovybits/ffmpeg-phalign/blob/3f764a4aed13a41b841a1dddabbb3a1a16b7c39d/benchmark/sources.json) before decoding. The working directory must have free space above the 16 GiB default floor.

```sh
python3 -IB tools/rc1_review.py --benchmark "$bench" --build "$run/build" \
  --cache "$run/independent-cache" --out "$run/review"
```

For the fixed regression, set `CACHE` to the directory containing the 13 permitted inputs listed in the [cache guide](https://github.com/groovybits/ffmpeg-phalign/blob/3f764a4aed13a41b841a1dddabbb3a1a16b7c39d/benchmark/RUNS.md). The released tests include no footage. You can audit the checked-in trace ledger without footage by running the last command without `--run "$run/fixed"`.

```sh
for split in development evaluation
do
  python3 -IB "$bench/experiments/beta3/release_replay.py" --build "$run/build" \
    --cache "${CACHE:?set CACHE to the 13-source directory}" --out "$run/fixed" --split "$split"
done
python3 -IB "$bench/experiments/beta6/picture.py" --run "$run/fixed"
```

The fixed [case manifest](https://github.com/groovybits/ffmpeg-phalign/blob/3f764a4aed13a41b841a1dddabbb3a1a16b7c39d/benchmark/experiments/beta3/release-scope.json) has SHA-256 `9e8416512500aeca1afc578e7d40e3f1a84d8ed33d222ad64ec352eeddde6ba0`. Use a fresh output folder if any input, tool or assembly setting changes.
