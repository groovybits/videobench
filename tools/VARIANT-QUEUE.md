# Encode variants on two workers

Start one sweep with a trusted, self-contained MP4 or MOV and a [VideoBench recipe](framealign-lab.example.json). Each of its one to six variants becomes a separate job. Workers use the existing [encoder](encode-variants.py) and FFprobe to check the result. Starting a worker explicitly authorizes encoding. The queue performs no network fetches and no live scoring.

Run on one host with Python 3.10+, SQLite, FFmpeg and FFprobe. Use the same tool versions on every worker. A fresh private local folder holds the master copy, settings, job database, partial outputs and finished renditions. Reserve enough space for a full copy of the master plus all variants and work in progress. Use a filesystem supporting SQLite locking and atomic directory rename. Keep active queues off NFS, object storage and cloud-synced folders. Archive finished runs with [TapeDeck](QUEUE-TAPE.md).

## Run locally

From the repository root, initialize once. Choose a new folder for each experiment. This example uses eight seconds from the beginning of the master.

```sh
python3 -IB tools/variant-queue.py init run master.mp4 tools/framealign-lab.example.json
python3 -IB tools/variant-queue.py worker run --name first &
python3 -IB tools/variant-queue.py worker run --name second &
wait
python3 -IB tools/variant-queue.py status run --verify
```

Change the recipe to try four variants. Save the following as `sweep.json` and pass its path to `init` instead of the example. See [recipe settings](../EXPERIMENTS.md) for resize, frame rate and audio options.

```json
{
  "schema": "videobench.sweep.v1",
  "seconds": 8,
  "variants": [
    {"crf": 18, "preset": "fast"},
    {"crf": 22, "preset": "fast"},
    {"crf": 26, "preset": "fast"},
    {"crf": 30, "preset": "fast"}
  ]
}
```

## Run in containers

Use [the worker compose file](../compose.workers.yaml) with Docker Compose or a Podman Compose provider. Place `master.mp4` and `sweep.json` in `recordings/`. Create `restored/` for exports. Ensure the container user (UID 65532) can read the inputs and write to the export folder. The two workers need only the named volume. Use `podman compose` in place of `docker compose` with Podman.

```sh
export RUN_ID=run01
docker compose -f compose.workers.yaml build worker
docker compose -f compose.workers.yaml run --rm control jobs init "/jobs/$RUN_ID" /input/master.mp4 /input/sweep.json
docker compose -f compose.workers.yaml up --scale worker=2 worker
docker compose -f compose.workers.yaml run --rm control jobs status "/jobs/$RUN_ID" --verify
docker compose -f compose.workers.yaml run --rm control tape export "/jobs/$RUN_ID" "/output/$RUN_ID"
```

Wait for both workers to exit or check progress from a second terminal. Keep the named volume across restarts. Choose a fresh `RUN_ID` each time you initialize another sweep.

## Inspect and recover

- `status run` prints JSON with the recipe, master SHA-256 and a job list. Check `state`, `stage`, `worker`, `frame`, `progress` (0–100), `attempts`, `lease_expires_at` (Unix seconds) and `error`. Worker stdout emits a JSON line at claim and completion of each attempt. A slot such as `VB02` keeps its identity even if it finishes first.
- `status run --verify` returns success and `"verified":true` only for a complete sweep with matching master, rendition and manifest digests. Each finished job contains a relative path such as `VB02/VB02.mp4`. Its sibling `manifest.json` records the encoder, clocks, settings and readback. Keep the queue private.
- `cancel run --variant VB02` cancels one queued or active job. Omit the variant to cancel all unfinished work. The worker discards a cancelled encode at its next progress update or final check. A variant already committed for publication finishes. Cancelled slots stay cancelled, so the complete sweep cannot verify.
- Workers take one lease at a time and renew it during long reads, encoding and verification. They wait for other active jobs until the queue drains. Use `worker run --once` for one available attempt. Restart a worker on the same folder after interruption. It reclaims expired jobs, so an interrupted job may be re-encoded. Defaults are `init ... --lease-seconds 30 --attempts 3`, counting the initial attempt. Repeated failure leaves the job marked `failed`. Fix the input or settings and initialize a new folder.
- Only the current unexpired owner can prepare a result. The worker records checksums in SQLite before publishing the whole output directory by rename. After an interrupted publication another worker can check the prepared or renamed files and finish that same transaction without creating a second rendition. Conflicting files stop publication.

Run `python3 -IB tests/queue/variants.py` to exercise worker loss during a four-variant sweep, lease renewal, progress, cancellation, bounded retries, publication recovery and tamper detection. The tests use generated video and temporary directories.
