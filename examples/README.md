# How to compare an encode and test a standby feed

Start with [VideoBench](https://ensomnia.net/lab/videobench/). Select **Test Signals → Quick test card → Run reel**, **Loop**, **Play** and then **Cadence → Gap ›**. The missing reference picture matters even if the pictures that did survive look excellent. Review coverage and the unmatched pictures with each quality report.

[![Quick test card in VideoBench showing both tape counters and the waveform and vectorscope in Scopes.](../docs/quick-card.png)](https://ensomnia.net/lab/videobench/)

## One alignment feeding two FFmpeg jobs

Use the [paired tools](https://github.com/groovybits/homebrew-ensomnia) and two short, equal-size recordings. This command uses the separate FFmpeg build containing the Rust-backed `framealign` filter and libvmaf. On the lab sample both files are progressive 640×360 YUV420P at 24 fps. Run in a fresh output directory. The two input paths are relative to that directory.

```sh
ffmpeg-phalign -nostdin -hide_banner -n -i reference.mkv -i edited.mp4 \
  -filter_complex '[0:v][1:v]framealign=file_recovery=1:scenes=1[ref][enc];[ref]split[rv][rq];[enc]split[ev][eq];[rv][ev]hstack=inputs=2[view];[eq][rq]libvmaf=log_fmt=json:log_path=pairs-vmaf.json:n_threads=2[score]' \
  -map '[view]' -an -c:v ffv1 pairs-view.mkv -map '[score]' -f null - 2>alignment.log
```

The two video outputs carry accepted picture pairs on a common analysis clock. The log retains original indices and presentation timestamps. `split` gives each branch a copy. `hstack` puts reference and encode side by side, while `libvmaf` expects the encode first. The same arrangement can feed `psnr` or `ssim`. Use suitable resolution, range, transfer function and model settings for any real quality decision. The example runs the default model to demonstrate the plumbing. The [Tools page](https://ensomnia.net/lab/videobench/tools.html) has separate commands for the controlled quality reports.

On two 120-picture lab clips with a missing and an inserted picture, the FFmpeg run produced **119 side-by-side pictures and 119 VMAF rows**. An omitted picture cannot get a quality score. The output is for review. For a handoff, use the original clocks and media.

## A switch at two seconds

[recorded-handoff.py](recorded-handoff.py) generates lossless clips and synthetic sound. It needs Python 3, `framealign`, `ffmpeg-phalign`, stock `ffmpeg` and `ffprobe` on PATH. Run from the repository root with a new output directory.

```sh
python3 examples/recorded-handoff.py feed-check
```

| Test | Video B minus A | Sound B minus A | Relative sound change | Decision |
|---|---:|---:|---:|---|
| Delayed spare | +300 ms | +300 ms | 0 ms | Join recordings |
| Spare with delayed sound | +300 ms | +400 ms | +100 ms | Hold |

At 30 fps, nine frames take 300 ms. At 48 kHz that is 14,400 samples. The standalone CLI and FFmpeg `avalign` must agree on the entire frame map, delay and shared audio interval. A mismatched or incomplete control stops the example.

The first two seconds come from A. The second half starts at B frame 69 and sample 110,400 using zero-based positions. The script trims each original track and joins video and audio separately. A combined concat added 16 silent samples to the first segment in an earlier check. The separate joins preserve all **120 decoded pictures, their timestamps and 192,000 mono PCM samples** exactly. The second control stays out of the join. The thresholds and constant-clock arithmetic apply only to this generated experiment.

## What a live system would add

Buffer both paths against a common playout clock. In the first example the earlier A path needs 300 ms more delay than B, plus headroom for timing variation. Keep checking the inactive path against the active program. Permit a switch only while both paths agree on the content, clock and audio around the intended join. Hold through unrelated local breaks, frozen pictures, repeated material or a timing jump. Recheck after the programs converge. Encoded switching also requires appropriate decoder access points, timestamp continuity and audio handling.

This test uses completed recordings. The Rust analysis filters wait for bounded inputs to end. The separate `phalign` filter uses limited look-ahead. Continuous tracking, live buffering and automated failover remain [research goals](https://ensomnia.net/lab/roadmap/#feed-sync).
