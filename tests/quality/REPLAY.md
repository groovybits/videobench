# Recheck VMAF by rereading the two local originals

Run [the replay test](replay-vmaf.py) from the GroovyVideoBench checkout. Use a POSIX host with Python 3, stock FFmpeg with libx264, FFprobe, a paired FFmpeg binary with libvmaf, FrameAlign, and the local 3H model. Only use the trusted FrameAlign checkout and its generated control. The script loads the checkout's Python helper to reproduce the model settings.

Supply explicit tool and model paths. Replace the four example paths below. The optional generation commands assume the original FrameAlign CLI is available, with stock FFmpeg and FFprobe on PATH.

```sh
export FRAMEALIGN_PATCHED=/absolute/path/to/ffmpeg-phalign
export FRAMEALIGN_BIN=/absolute/path/to/framealign
export FRAMEALIGN_VMAF_MODEL=/absolute/path/to/vmaf_v1.0.16_3d0h.json
export FRAMEALIGN_SOURCE=/absolute/path/to/framealign-checkout
export CONTROL="$(mktemp -d)"
python3 -IB - <<'PY'
import os, runpy
from pathlib import Path
sample = runpy.run_path('tests/quality/cli-vmaf.py')['samples']
sample(Path(os.environ['CONTROL']))
PY
"$FRAMEALIGN_BIN" --vmaf -o "$CONTROL/quality.json" "$CONTROL/reference.mp4" "$CONTROL/encode.mp4"
```

If you already have this generated fixture, set `CONTROL` to its directory and skip generation. The report file can have any name. Pass either the root of the FrameAlign source checkout or its `vmaf_cli.py` file for `--framealign`.

```sh
python3 -IB tests/quality/replay-vmaf.py \
  --ffmpeg "$FRAMEALIGN_PATCHED" --framealign "$FRAMEALIGN_SOURCE" \
  --model "$FRAMEALIGN_VMAF_MODEL" "$CONTROL/quality.json" \
  "$CONTROL/reference.mp4" "$CONTROL/encode.mp4" > "$CONTROL/replay.json"
```

The script checks both file hashes before and after replay, the 16/15 frame counts, the missing reference picture at zero-based index 7, all 15 mapped IDs, all non-alias frame metrics and pooled values. It writes one JSON object to stdout on success. The I420 hashes are in reference and candidate arrays, each ordered by the 15 accepted pairs. Each read is sequential. Both decoders still process prediction dependencies. No decoded video is saved.

With the Beta 10 paired build, 735 metric values matched exactly at JSON precision and all pooled values agreed. The two Python application buffers total 6,220,800 bytes. Decoder surfaces, pipe buffers, FFmpeg queues and VMAF state use additional memory. This checks scoring with a known match map. It does not measure matcher accuracy, browser compatibility or total process memory.

## Check browser decoding with the same picture IDs

Use Node.js 20 or later with Playwright and a Chrome installation that supports AVC via WebCodecs. Set `CHROME_PATH` to override the installed Chrome channel. Use only the two generated MP4s above.

```sh
node tests/quality/decode-i420.cjs "$CONTROL/replay.json" "$CONTROL/reference.mp4" "$CONTROL/encode.mp4"
```

An offline Chrome context reads the generated files through the existing AVC sample reader. It requests software decoding, checks all 31 presentation timestamps and copies the 30 selected pictures directly into planar I420. Each visible plane is packed without stride padding. The test checks size, limited range and BT.709 tags before comparing the SHA-256 of each picture with its native counterpart.

On the generated control, 30 of 30 picture hashes agreed. This demonstrates byte-for-byte decoder agreement on these files using an already known pair list. The test runs no browser VMAF model. A production reader would also need to bound pending frame copies on longer recordings and validate input identities, color metadata and pair IDs before publishing a result.
