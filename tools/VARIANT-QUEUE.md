# Encode variants on two workers

Start one sweep with a trusted, self-contained MP4 or MOV and a [VideoBench recipe](framealign-lab.example.json). Each of its one to six variants becomes a separate job. Workers use the existing [encoder](encode-variants.py) and FFprobe to check the result. Starting a worker explicitly authorizes encoding. The queue performs no network fetches and no live scoring.

Run on one host with Python 3.10+, SQLite, FFmpeg and FFprobe. Use the same tool versions on every worker. A fresh private local folder holds the master copy, settings, job database, partial outputs and finished renditions. Reserve enough space for a full copy of the master plus all variants and work in progress. Use a filesystem supporting SQLite locking and atomic directory rename. Keep active queues off NFS, object storage and cloud-synced folders. Archive finished runs with [TapeDeck](QUEUE-TAPE.md).

## Check available formats

Run this in the same environment as the worker. It needs no recording or queue.

```sh
python3 -IB tools/variant-queue.py capabilities
```

The `videobench.encoders.v1` inventory separates recipe limits under `encoders` from the local build’s compatible output formats under `video`. For example, `yuv420p` means 8-bit 4:2:0 and `yuv422p10le` means 10-bit 4:2:2. An empty list means no shared formats. A `null` encoder or a `false` check means the probe could not confirm support. Check `aac` before requesting audio and `ffprobe` before any run. The `muxers` section reports installed output formats. Batch jobs always write MP4. Use the delivery editor for other containers.

Check `encoders` → your encoder → `format_tests` for the requested format. The older `test` field covers only 8-bit 4:2:0. A separate test runs for 10-bit 4:2:0 where available. **passed** means FFmpeg encoded eight generated 640×360 pictures at 30 fps and 1,200 kb/s, and FFprobe decoded all eight from the MP4 with the expected codec, format and dimensions. **failed** means that check failed. **listed** means the build reports a compatible format without an encode test. This includes 4:2:2 and 4:4:4 formats. **unavailable** means no compatible format was found. The job checks the real file separately. Test the recipe and source with `tools/framealign-lab --config tools/framealign-lab.example.json --out run-01 --dry-run master.mp4`.

| Encoder in a sweep | Accepted controls |
| --- | --- |
| `libx264`, `libx265` | Software H.264 and HEVC. Choose CRF or target bitrate, a speed preset and optional B-frame limit. |
| `libsvtav1` | AV1 with CRF or target bitrate and 8- or 10-bit 4:2:0. The presets `veryfast`, `fast`, `medium` and `slow` request SVT presets 12, 10, 8 and 6. Omit `max_b_frames`. |
| `h264_videotoolbox`, `h264_nvenc`, `h264_qsv` | Hardware H.264 with 8-bit 4:2:0. Set `preset` to `default` and specify `bitrate_kbps`. Omit CRF and B-frame limits. |
| `hevc_videotoolbox`, `hevc_nvenc`, `hevc_qsv` | Same hardware controls with HEVC. Keep the 8-bit default or select `"pixel_format": "yuv420p10le"` for Main 10. |

For example, a 10-bit Apple hardware variant uses `{"codec":"hevc_videotoolbox","preset":"default","bitrate_kbps":6000,"pixel_format":"yuv420p10le"}`. Check `encoders.hevc_videotoolbox.format_tests.yuv420p10le` in the capability report. The worker uses P010 surfaces and requires a decoded Main 10 profile and 10-bit 4:2:0 for both the test and the actual output. Encoding an 8-bit master this way cannot recover additional picture detail or produce HDR by itself.

AV1 and hardware profiles require even dimensions of at least 64 pixels per side. The worker tests the requested hardware before it reads the source for encoding. A failed test stops that path. Choose the listed software alternative explicitly and use a fresh queue. A driver, available session count or a source format can still affect the real encode. Confirm device playback independently. The HLS packager below requires H.264.

To compare two software encoders at the same requested video bitrate, save this recipe and run the commands below with it.

```json
{
  "schema": "videobench.sweep.v1",
  "seconds": 8,
  "variants": [
    {"codec": "libx264", "preset": "fast", "bitrate_kbps": 2000},
    {"codec": "libsvtav1", "preset": "fast", "bitrate_kbps": 2000}
  ]
}
```

Only typed settings are accepted. Recipes containing command lines, raw arguments, output paths or other unknown fields are rejected before encoding.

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
docker compose -f compose.workers.yaml run --rm control jobs capabilities
docker compose -f compose.workers.yaml run --rm control jobs init "/jobs/$RUN_ID" /input/master.mp4 /input/sweep.json
docker compose -f compose.workers.yaml up --scale worker=2 worker
docker compose -f compose.workers.yaml run --rm control jobs status "/jobs/$RUN_ID" --verify
docker compose -f compose.workers.yaml run --rm control tape export "/jobs/$RUN_ID" "/output/$RUN_ID"
```

Wait for both workers to exit or check progress from a second terminal. Keep the named volume across restarts. Choose a fresh `RUN_ID` each time you initialize another sweep.

After export, open **VideoBench → TapeDeck → Open folder…** and select `restored/run01` (or your output directory and run ID). [Switch encodes on deck B](QUEUE-TAPE.md#switch-encodes-in-the-browser) without building separate review folders.

## Make adaptive HLS and transport streams together

Use one set of encodes for a streaming player and a transport analyzer. Each rendition gets a continuous single-program MPEG transport stream and a segmented HLS playlist. The packager copies the encoded video and audio into both formats without another quality loss. The MP4s stay available for comparison on deck B.

**Check the required services first.** The continuous TS and HLS outputs carry the first video track and optional AAC audio. This workflow does not deliver separate subtitle tracks, teletext or SCTE-35 splice cues. Keep the original transport stream and verify embedded captions on each rendition. The delivery receipt covers files and packet timing. It cannot confirm caption or cue preservation.

Start with a 16:9 SDR movie with sound. This example uses 24 frames per second and a maximum group of 48 frames, so the encoder can supply a keyframe roughly every two seconds.

```sh
python3 -IB tools/encode-variants.py master.mp4 ladder --seconds end \
  --variant 21:fast:48:0:libx264:yuv420p:1280x720:24:128 \
  --variant 24:fast:48:0:libx264:yuv420p:640x360:24:128
python3 -IB tools/package-variants.py --sweep ladder --output delivery --segment-seconds 2
```

For a silent source omit the final `:128` on both lines. For an existing completed queue, use one of the following commands instead. Wait for all workers to exit. Choose an unused folder outside the job directory.

```sh
python3 -IB tools/package-variants.py --queue run01 --output delivery
docker compose -f compose.workers.yaml run --rm control package --queue /jobs/run01 --output /output/delivery
```

Open `delivery/master.m3u8` in a local HLS player. For the container example look under `restored/delivery/`. Pick `VB01.ts` or `VB02.ts` to inspect one rendition in VideoBench. The master lists measured peak and average segment rates, including transport overhead. Keep `receipt.json` with the files to check presentation counts, file sizes and SHA-256 hashes. Everything stays on disk.

### Compare two delivery copies

1. Open **TapeDeck → My tapes → Open delivery**. Choose the delivery folder in a browser that supports folder selection, or select `receipt.json` and the continuous `VB01.ts`, `VB02.ts` or other transport files together. Each selected recording must fit within 256 MiB.
2. Choose a rendition and press **Load A**. Open TapeDeck again to choose a different rendition and press **Load B**. If A already contains your master, just load B.
3. With **Analyze on load** and transport analysis enabled, the bench compares the two recordings automatically. **Close set** releases the selection from the shelf. The loaded tapes stay in place.

The player compares the selected TS hashes with the supplied receipt. Only open packages from a trusted source. The list shows the TS file average in bits per second, calculated from the full recording size and the video duration. The HLS average and peak below it come from the segment sizes and durations in the package. The audio and transport overhead count toward these rates. Opening the continuous recording does not play the HLS playlist or measure adaptive switches.

To recover a particular rendition from its own segments, run this in the generated directory. Use only playlists you just created.

```sh
ffmpeg -nostdin -n -protocol_whitelist file -copyts -i VB01/index.m3u8 \
  -map 0:v:0 -map '0:a:0?' -c copy -muxdelay 0 -mpegts_copyts 1 recovered.ts
```

### Check language and captions

With AAC enabled, VideoBench keeps the first audio track’s three-letter language code in the MP4, continuous TS and each HLS segment. If the language is unknown, it stays unspecified. The packager checks that all renditions carry the same audio language. File titles and custom handler names stay out of the output.

For embedded captions, leave the frame rate at **Source** when possible. Selecting a rate that already matches every picture and the end of the clip also keeps the original timing. Changing the frame rate can move captions. Check the words, start times and clear times with the [service comparison tool](../transport/CAPTION-DELIVERY.md). Separate subtitle tracks are omitted. Keep the broadcast recording for teletext and cue checks.

### If switching is unavailable

- Keep one source window and the same fixed frame rate, keyframe spacing, B-frame settings and sound layout across the set. A two-second target waits for a keyframe. If there is just one segment, shorten the GOP or use a longer clip.
- The packager checks video and audio packet times against each input and compares the real cut points across renditions. A matching playlist duration alone can hide an audio gap. Both outputs add the same two seconds to the timestamps to allow for picture reordering and AAC priming.
- Use one to six progressive H.264 SDR variants, 8-bit 4:2:0, up to 3840 × 2160 pixels or the portrait equivalent. Sound can be omitted or AAC-LC mono or stereo at 44.1 or 48 kHz. Each variant can span up to ten minutes, 512 MiB and 100,000 combined packets. The segment target accepts 1–10 seconds.
- This offline workflow packages one program at several qualities. It does not recreate a multiplex, generate timed text or preserve separate caption, cue and metadata tracks from the original broadcast. Keep the original recording for those checks.

## Watch the workers in VideoBench

To follow a local sweep from the browser, start the monitor **after** `init`. Pick one of these two routes.

```sh
# Queue in a local directory named run
python3 -B tools/serve.py --variant-queue run --open

# Container queue on the named volume, in the same Compose project as the workers
export RUN_ID=run01
docker compose -f compose.workers.yaml up -d studio
```

Open **[VideoBench](http://127.0.0.1:8080/videobench/) → Workers**. On smaller screens use **Analyzers → Open encoder workers**. The [worker panel](http://127.0.0.1:8080/variants/) displays the recipe settings, frame count, progress, worker, attempt and stage for each variant. It flags expired leases and distinguishes a failed job from an interrupted connection. Closing the panel leaves workers running.

Open **Encoder formats on this server** for the monitor’s startup check. Restart the monitor after changing FFmpeg. If workers use different installations, run `capabilities` in each one. Each job shows its requested bit depth, chroma sampling, audio setting and any explicit GOP or B-frame limits. The finished manifest records measured output.

* **Cancel** stops a queued or active variant. Once a worker has committed to saving a checked output, cancellation is disabled.
* **Retry** puts a failed or cancelled variant back in the same queue. After the automatic limit, each manual retry grants one more attempt. A finished variant stays finished.
* A retry needs a worker. If both workers have exited, run the same worker command again without reinitializing. To allow two minutes for interactive retries, add `--idle-seconds 120` to the local worker command or set `WORKER_IDLE_SECONDS=120` before starting the Compose workers.

Only run this monitor on a trusted machine. Anyone who can reach this loopback service can change job states. Keep the published port on 127.0.0.1. The operator chooses one trusted queue on startup. No browser request can supply a path, transfer a recording or start a worker. The player’s separate browser comparison queue remains independent. The hosted site and the default home server have no worker endpoint.

## Inspect and recover

- `status run` prints JSON with the recipe, master SHA-256 and a job list. Check `state`, `stage`, `worker`, `frame`, `progress` (0–100), `attempts`, `lease_expires_at` (Unix seconds) and `error`. Worker stdout emits a JSON line at claim and completion of each attempt. A slot such as `VB02` keeps its identity even if it finishes first.
- `status run --verify` returns success and `"verified":true` only for a complete sweep with matching master, rendition and manifest digests. Each finished job contains a relative path such as `VB02/VB02.mp4`. Its sibling `manifest.json` records the encoder, clocks, settings and readback. Keep the queue private.
- `cancel run --variant VB02` cancels one queued or active job. Omit the variant to cancel all unfinished work. The worker discards a cancelled encode at its next progress update or final check. A variant already committed for publication finishes. Use `retry run --variant VB02` to explicitly requeue a cancelled or failed job.
- Workers take one lease at a time and renew it during long reads, encoding and verification. They wait for other active jobs until the queue drains. Use `worker run --once` for one available attempt. Restart a worker on the same folder after interruption. It reclaims expired jobs, so an interrupted job may be re-encoded. Defaults are `init ... --lease-seconds 30 --attempts 3`, counting the initial attempt. Repeated failure leaves the job marked `failed`. Retry after transient issues such as low disk space. To change the input or settings, initialize a new folder.
- Only the current unexpired owner can prepare a result. The worker records checksums in SQLite before publishing the whole output directory by rename. After an interrupted publication another worker can check the prepared or renamed files and finish that same transaction without creating a second rendition. Conflicting files stop publication.

Run `python3 -IB tests/queue/variants.py` to exercise worker loss during a four-variant sweep, lease renewal, progress, cancellation, bounded retries, publication recovery and tamper detection. The tests use generated video and temporary directories.

## Reproduce a worker interruption

Build the current worker image once. Use either Docker or Podman. These commands need a running local container engine, FFmpeg with libx264 in the image and Python 3.10+ on the host.

```sh
podman build -t localhost/ensomnia-videobench:local .
python3 -IB tests/queue/restart.py --engine podman --tapedeck tapedeck
```

The test generates a six-second 640×360 master at 24 fps. Two workers encode a five-second excerpt at four quality settings. The test interrupts one container during encoding, restarts it, verifies that only the interrupted variant was retried and checks all output hashes and the portable export. With the [native TapeDeck CLI](https://github.com/groovybits/tapedeck) on PATH, the last step imports the bundle and reopens each pair in a fresh process to check the recipe, both videos and the one-second start offset. Omit `--tapedeck tapedeck` to stop at export verification. Use `--output NEW_DIRECTORY` to keep generated samples and a receipt for local review. The test uses its own volume, no host mounts and no network access inside the containers.

For a browser check with Playwright available, run `node tests/queue/worker-panel.cjs chromium webkit`. Set `CHROME_PATH` to use an installed Chrome binary. This checks the local controls with generated media, a real worker, request validation and narrow-screen layout.
