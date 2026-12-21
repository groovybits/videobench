# Does a stationary hash mean a stationary picture?

In one H.264 clip, a small light moved on every one of 65 transitions. A full-frame perceptual hash stayed unchanged on 43 of those transitions. A second measurement using nine regions revealed activity on 37 of the 43. During the two holds both measurements remained at zero.

This is an offline experiment for the [Beta 2 graph](../../RELEASE.md#perceptual-frame-activity). It reuses generated pictures from the [Beta 1 study](https://github.com/groovybits/ffmpeg-phalign/blob/ff44b10ac50e455a1063efc868adc112aa92d015/crate-test/BETA-AV.md). It measures sensitivity to a known change within one source. It cannot establish whether two streams align.

## First run

Counts are transitions where at least one bit changed. “Either” counts a transition once even if both traces changed.

| Passage | Steps | Source whole | Source grid | Source either | H.264 whole | H.264 grid | H.264 either |
|---|---:|---:|---:|---:|---:|---:|---:|
| Two holds | 60 | 0 | 0 | 0 | 0 | 0 | 0 |
| Moving light | 65 | 22 | 57 | 60 | 22 | 59 | 59 |
| Cut | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| Scrolling textures | 49 | 49 | 49 | 49 | 49 | 49 | 49 |

The cut changed 34 of 64 whole-frame bits in the encode (53.125%). The median for the light was zero bits for the whole frame and two for the busiest region. A direct sum of absolute luma differences on the source thumbnail was nonzero on all 65 moving steps. Check the pixel differences before calling a freeze.

## Method

* Generate 176 pictures at 30 fps from the frozen Beacon and Traffic fixtures. Hold Beacon picture 12 for 30 extra frames, play pictures 12–77, cut to Traffic pictures 0–49, then hold the last picture for 30 extra frames. The cut lands at frame 96, or 3.2 seconds. Encode the sequence once with single-threaded x264, CRF 33, veryfast.
* For each version independently, area-scale to 32×32 gray for the whole frame. Separately scale to 96×96 and split into nine 32×32 tiles. For each location compare its own consecutive valid mean64 hashes with `popcount(previous XOR current)`. Keep the maximum of nine distances for the regional trace. The two percentages each use a denominator of 64. Taking a maximum over more locations can also amplify noise.
* The Rust probe consumes a single uninterrupted stream of Gray8 thumbnails and emits a CSV row for each picture. The first and invalid comparisons are blank. A partial record fails. Start a new probe at each discontinuity. The generated comparison CSV omits frame zero and uses the known fixed clock. Real clips will need original timestamps and discontinuity flags.
* The current test has no noisy holds, animated logos or overlapping fades. Different codecs and scaling implementations can affect these counts. Test new sources before choosing a threshold. Keep alignment results independent.

## Run the experiment

From the VideoBench root use Rust, Git, Python 3.10+, NumPy and FFmpeg with libx264. The initial run used FFmpeg 9.0.1. Work in a fresh scratch folder. The HTML report works offline.

```sh
set -eu
scratch=$(mktemp -d)
git clone https://github.com/groovybits/ffmpeg-phalign.git "$scratch/filters"
git -C "$scratch/filters" switch --detach ff44b10ac50e455a1063efc868adc112aa92d015
export PYTHONPATH="$scratch/filters/crate-test"
rustc --edition 2021 --test tests/matcher/activity.rs -o "$scratch/probe-test"
"$scratch/probe-test"
rustc --edition 2021 -O tests/matcher/activity.rs -o "$scratch/probe"
python3 -B tests/matcher/activity.py "$scratch/probe" --report "$scratch/activity.html" > "$scratch/activity.csv"
printf 'Open %s/activity.html or inspect %s/activity.csv\n' "$scratch" "$scratch"
```

Choose **Detail** to see the smallest changes. The readout keeps the true value even when the curve is clipped at ten bits. Switch between the original and the encode to see how compression affects the same edit.
