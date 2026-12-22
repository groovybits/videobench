# Check the two phone Report exports offline

This checks the **CSV evidence only** for the two comparisons in [the iPhone procedure](IPHONE.md). A physical Safari test still requires an operator and a recorded device, software version and candidate build.

Keep the original `expected-B.csv` and `expected-cut.csv` in the kit directory on the computer. Save each Report export separately. Use the original deck order, start times and four-second analysis length. Keep every attempt. Run with Python 3.9+ from the VideoBench source directory.

```sh
python3 -IB tests/ui/phone-exports.py "$HOME/Downloads/VideoBench-phone" sound-pairs.csv cut-pairs.csv
```

The first export is A against B. The second is A against the cut. No video, browser, network or extra package is needed. The script reads the four CSVs and prints JSON. It does not write to any of them.

* The checker verifies the reference files against the kit's 60000/1001 clock, zero-based source IDs 1109–1348 and programmed edit. The sound-shift comparison requires 240 pairs at a picture offset of +1,001,000 µs. The edit requires 228 pairs. The gap is exactly twelve positions on A. The next pair after A sample 120 and B sample 120 is A sample 133 and B sample 121.
* Both maps must match in order, including one-based sample numbers, both timestamps to the microsecond and their signed difference. A missing pair can mean a missed match or a missed capture. These columns alone cannot distinguish them. The checker reports missing, extra and duplicate entries separately. A swap can fail with no missing entries.
* Capture warnings, partial capture, seek preview or the identical-file shortcut prevent a clean result even if every pair lines up. Excerpt flags are expected on both decks in the sound test and on A alone in the cut test. The first affected pair is reported for each unexpected flag.
* Only the unedited Report CSV format is accepted. Keep the header and column order, UTF-8 and original metric formatting. Preview measurements get format and range checks only. They are not ground truth for picture identity or quality. Each input is limited to 128 KiB and 512 data rows.

Exit code 0 means both maps and flags agree. Exit code 1 means mismatched, missing or unreadable evidence. Exit code 2 means incorrect command usage. The JSON always says `"device_verified": false`. The command cannot authenticate files, identify the phone, prove the source pixels, count unreported presentations, assess audio or validate the unrelated case. Follow [the manual checks](IPHONE.md#on-the-phone) for those observations, including the +80 ms sound step, playback, orientation, cancellation and zero pairs for unrelated material.

Run the synthetic checks without a device.

```sh
python3 -IB tests/ui/test-phone-exports.py -v
```
