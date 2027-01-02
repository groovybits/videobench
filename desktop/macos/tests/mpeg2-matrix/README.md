# Native MPEG-2 importer matrix

Run from `desktop/macos` in the combined checkout on each Mac. Use its native architecture, Python 3.9 or later, the macOS SDK, and the Homebrew FFmpeg installation that the importer resolves. Keep the verified `reference.json` and its 24 generated TS files together on a local volume.

```sh
python3 tests/mpeg2-matrix/check.py ../../.scratch/mpeg2-playback-21-verified/reference.json \
  --report "../../.scratch/mac-mpeg2-matrix-$(uname -m).json"
```

The probe builds against the checkout's Swift sources. It exercises program and audio selection, the staged original TS download, and MovieReader's pixel and presentation-time output. The moving stripe identifies every picture and the temporal order of the two fields. The review MP4 provides a second clock check and the audio packet and PCM measurements. Audio offsets are relative to the first video picture and include source encoder delay. MP2 conversion adds one AAC priming packet. Silent fixtures require zero audio tracks. The MPEG-1 case must fail at the importer's unsupported-track check.

The JSON report is updated after every case. A `product` finding records a returned importer error or an observed mismatch. Fixture integrity, runner failures and environment problems have their own finding kinds. Exit status is 0 for a pass, 1 for product failures, and 2 when any fixture, environment, or harness failure prevents validation. Temporary downloads and playback copies are removed after each case.

For an input-only smoke check with no native processes, append `--smoke` and use a separate report path. This checks the inventory and every input digest.
