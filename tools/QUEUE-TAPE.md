# Reopen an encoding run in TapeDeck

After all jobs in a [variant queue](VARIANT-QUEUE.md) have finished, export into a new local folder outside the queue. Use the Python 3.10+ tools from one checkout. Run the commands from its root.

```sh
python3 -IB tools/queue-tape.py export run take-01
python3 -IB tools/queue-tape.py verify take-01
```

Keep the printed `sha256` separately. It identifies the exact `Queue.json` from export and binds the original source, the saved sweep and all encodes. Supply this value as `--sha256 "$PIN"` when verifying or opening a restored copy. Without the pin you trust the folder's own index.

**On Mac**, choose **File → Open Local Tape** and select `take-01` for the master and first variant. To open the third encode instead, choose its ID from the list returned by verify and create a new pair.

```sh
python3 -IB tools/queue-tape.py open take-01 VB03 review-03 --sha256 "$PIN"
```

Open `review-03` using the same Mac menu. The existing `groovy-tape/1` reader opens a single A/B pair at a time. A starts at the recipe's original offset and B starts at zero. The stored length follows the recipe. Compare the decks to compute fresh measurements. The export carries no invented matches or quality scores.

**In a browser**, select `A.mp4` and `B.mp4` from the pair folder and set Start A and the analysis length from `sweep.json`. Start B at zero. Keep that settings file to run another experiment. Only an explicit new job runs an encoder.

## Keep a portable copy

The bundle stores the master as `A.mp4`, VB01 as `B.mp4`, then `VB02.mp4` and so on. It includes the original declarative `sweep.json`, Mac `Tape.json` and a `Queue.json` index with recording digests, worker manifest digests, attempts and encoder readbacks. It leaves out the queue database, worker names, commands and scratch files. Keep the original worker manifests separately if you need their full timing tables. A selected pair contains just the two clips, its Mac manifest and the one selected recipe.

## Open in native TapeDeck

Build the [Rust CLI](https://github.com/groovybits/tapedeck) and put it on PATH. Keep the SHA-256 printed by export as `PIN`. Give the whole export folder to the importer. The library must be outside the export.

```sh
tapedeck import-queue ./library "Evening color test" ./take-01 "$PIN"
tapedeck serve ./library
```

Open **http://127.0.0.1:8787/**. Select the tape and switch variants. The master keeps its original start time. Each encode starts at the beginning of the excerpt. Keep the source export for the full recipe and worker metadata. The library keeps both receipt digests, the cue, duration and verified recordings. Use the [storage guide](https://github.com/groovybits/tapedeck/blob/main/docs/native-storage.md) for private MinIO and S3 transfers.

## Reproduce the check

With FFmpeg, FFprobe and libx264 installed, run `python3 -IB tests/queue/tape.py`. On a Mac with Swift installed, add `--native` to check both folders with the app's actual tape reader. This uses temporary generated clips.
