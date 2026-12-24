# Reopen an encoding run in TapeDeck

After all jobs in a [variant queue](VARIANT-QUEUE.md) have finished, export into a new local folder outside the queue. Use the Python 3.10+ tools from one checkout. Run the commands from its root.

```sh
python3 -IB tools/queue-tape.py export run take-01
python3 -IB tools/queue-tape.py verify take-01
```

Keep the printed `sha256` separately. It identifies the exact `Queue.json` from export and binds the original source, the saved sweep and all encodes. Supply this value as `--sha256 "$PIN"` when verifying or opening a restored copy. Without the pin you trust the folder's own index.

## Switch encodes in the browser

1. In VideoBench, choose **TapeDeck**. If you kept the export digest separately, expand **Check a worker export** and paste it before opening the folder. Without it, the browser checks consistency against the selected index only.
2. Choose **Open folder…** and select `take-01`. If your browser lacks a folder picker, choose **Select files…** and select all the files together. Use the complete export including `Queue.json`. The browser checks the recipe, cues, master and each encode before replacing the decks. The limit is 256 MiB per recording.
3. Select an encode on deck B and press **Compare clips**. Switch back to a measured slot to reopen its comparison and position in this session. **Report → TapeDeck** shows the selected variant, settings and worker attempts. Changing the source or analysis settings invalidates affected results.

Opening the export runs no new encodes and writes nothing to your library. Use the native importer below for an archived revision with a tape ID and review history.

## Open on Mac

Choose **File → Open Local Tape** and select `take-01`. The app verifies the complete export against its local index and opens a new window. Switch encodes on deck B. The old window keeps its current decks. Use the CLI with `--sha256 "$PIN"` before opening a restored folder if you have the separate export digest.

To create a folder with only the master and third encode, choose its ID from the list returned by verify and create a new pair.

```sh
python3 -IB tools/queue-tape.py open take-01 VB03 review-03 --sha256 "$PIN"
```

Open `review-03` using the same Mac menu. The existing `groovy-tape/1` reader opens a single A/B pair at a time. A starts at the recipe's original offset and B starts at zero. The stored length follows the recipe. Compare the decks to compute fresh measurements. The export carries no invented matches or quality scores.

## Resume a batch review

On the web or Mac, open the **complete** worker export and compare one or more encodes. Stop at a pair or an unpaired picture you want to inspect again.

1. Choose **TapeDeck → Save review**. Wait for **Review saved** before closing the window.
2. Reopen the same export on the same device, using the same app or browser profile and site. The player checks the recordings again. **Report → TapeDeck** shows saved counts and the last position for each measured encode. Deck B returns to the selected encode. The wipe, cue points and length come back too.
3. Choose **Compare clips** to decode the pictures again. The player returns to your place only if the cues, sample timestamps and pair indices still agree. A real gap remains unpaired. Check a different section by changing a cue. Save again to replace the local review with the current settings and applicable results.
4. **TapeDeck → Remove saved review** removes this batch’s saved notes. The export and your open comparison stay intact.

A review keeps numeric preview timestamps, matched indices, hash distances, mean squared errors, capture flags and the last 24 save entries. It uses the original scan and picture settings. A review contains no media, audio, model output or VMAF results. It lives in local browser storage or Mac Application Support, separate from the export. Clearing site data can remove browser reviews. Use the native library below to keep portable revisions.

## Keep a portable copy

The bundle stores the master as `A.mp4`, VB01 as `B.mp4`, then `VB02.mp4` and so on. It includes the original declarative `sweep.json`, Mac `Tape.json` and a `Queue.json` index with recording digests, worker manifest digests, attempts and encoder readbacks. It leaves out the queue database, worker names, commands and scratch files. Keep the original worker manifests separately if you need their full timing tables. A selected pair contains just the two clips, its Mac manifest and the one selected recipe.

## Open in native TapeDeck

Install [TapeDeck 0.2.3](../INSTALL.md#optional-offline-tapedeck-storage) and put it on PATH. Keep the SHA-256 printed by export as `PIN`. Give the whole export folder to the importer. The library must be outside the export.

```sh
tapedeck import-queue ./library "Evening color test" ./take-01 "$PIN"
tapedeck serve ./library
```

Open [the local viewer](http://127.0.0.1:8787/). Select the tape and switch variants. The master keeps its original start time. Each encode starts at the beginning of the excerpt. The library retains the sweep, recording hashes, available worker readbacks and cues. Keep the raw export and worker logs if you need additional detail. Press Control-C to stop the viewer.

## Reopen a verified comparison

Set `TAPE_ID` to the `id` printed by `import-queue`. Choose a variant from the tape, for example `VB02` for the second encode. Use a fresh output directory each time.

```sh
tapedeck verify ./library "$TAPE_ID"
tapedeck open ./library "$TAPE_ID" VB02 ./pair-02
```

In browser VideoBench choose **TapeDeck → Open folder…** and select `pair-02`. Alternatively use **Select files…** for both recordings, `Tape.json` and `Review.json` together. The browser checks the files and restores the cues. Open **Report → TapeDeck** for the recipe and available measurements. The pair reader accepts MP4, MOV and WebM up to 256 MiB per file. Keep the tape ID separately so you can identify the intended revision.

To add a measurement, open the pair on the Mac, run a comparison and use **TapeDeck → Save local tape…** to save the measured A/B folder as `measured-02`. Record it against the same variant.

```sh
tapedeck record ./library "$TAPE_ID" VB02 ./measured-02
```

Keep the new ID. Repeat `open` with that ID and a new destination to include the latest numeric preview and history. The previous tape remains available. See [what survives a review](https://github.com/groovybits/tapedeck/blob/suite-v0.2.3/docs/reviews.md) and [private MinIO or S3 backups](https://github.com/groovybits/tapedeck/blob/suite-v0.2.3/docs/native-storage.md).

## Reproduce the check

With FFmpeg, FFprobe and libx264 installed, run `python3 -IB tests/queue/tape.py`. On a Mac with Swift installed, add `--native` to check both folders with the app's actual tape reader. This uses temporary generated clips.
