# VideoBench at home

[Install the suite](INSTALL.md) · [Update a container and check saved work](INSTALL.md#upgrade-the-player-and-reopen-an-experiment)

**Suite 1.8.30.** The [manifest](suite.json) pins FrameAlign 1.1.0, FFmpeg PHAlign 1.1.0 and [native TapeDeck 1.1.0](https://github.com/groovybits/tapedeck/tree/b595cff11278b29c318427f9d753b1d0e817e211). The [coordinated release](https://github.com/groovybits/videobench/releases/tag/suite-v1.8.30) and the [hosted player](https://ensomnia.net/lab/videobench/) can carry different player versions. Keep the previous working image and Compose file for rollback.

Start one copy on the computer where you want to use it. Open [VideoBench on this computer](http://127.0.0.1:8080/) and choose **Test Tapes → Quick test card → Run reel** and check that the moving test card yields **23 pairs**. Load one or two videos and set the start in seconds on each local deck. For shared footage, let the automatic analysis start. Use **Inspect separately** for unrelated videos. See [the playback guide](PLAYER.md#choose-a-start-for-each-deck). Comparisons run in your browser. Local media stays on the device. If you save tapes or results, the browser keeps them in this profile for this address.

## Choose one way to start

### Mac app

[Install the Mac app](INSTALL.md#install-videobench-on-a-mac), open **File → Live Tuner…** and keep the default UDP and SPTS settings on both decks. Choose **Test A and B** to send two five-second signals on this Mac. When both tuners show **READY**, choose **Compare captures** to [analyze the two recordings](desktop/macos/README.md#compare-two-captures). Playing these captures requires Homebrew FFmpeg and FFprobe.

Use the deck file picker to [open a local AV1 MP4](desktop/macos/README.md#open-an-av1-mp4). If the Mac needs an H.264 playback copy, preview measurements describe that copy. Native VMAF scoring and encoding use the original AV1 file.

### Docker or Podman

Use the [1.8.30 image](https://github.com/groovybits/videobench/pkgs/container/videobench) on Linux AMD64 or ARM64. To try later development changes, substitute the moving tag `edge` for `1.8.30` and pull that image first. You can also [build from source](#from-source). Start your container engine, then use one command.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:1.8.30
```

```sh
podman run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:1.8.30
```

Leave the terminal running. Press Ctrl+C to stop. Pull the image again to update. The image is prepared when the suite manifest changes. For repeatability, use `sha-` followed by the full Git commit published by the [container workflow](.github/workflows/container.yml). Formal releases follow the [suite policy](RELEASE.md#release-policy-and-roadmap).

### Compose without building

Save [compose.registry.yaml](https://raw.githubusercontent.com/groovybits/videobench/suite-v1.8.30/compose.registry.yaml) into an empty folder and open a terminal there. Use either pair of commands. Podman Compose needs a Compose provider.

```sh
docker compose -f compose.registry.yaml up -d
docker compose -f compose.registry.yaml down
```

```sh
podman compose -f compose.registry.yaml up -d
podman compose -f compose.registry.yaml down
```

The first command starts the player. Use the second when you want to stop it. To update, run the same command with `pull` instead of `up -d`, then start again.

### From source

Download the [source ZIP](https://github.com/groovybits/videobench/releases/download/suite-v1.8.30/VideoBench-1.8.30.zip) and extract it, or clone the repository. Open the folder containing `compose.yaml`. Choose one of the following.

```sh
python3 tools/serve.py --open
docker compose up --build
podman compose up --build
```

The first option needs only Python 3.11 or newer. Windows users can run `py -3 tools/serve.py --open`. No system-wide installation is needed. The web app includes the Rust WebAssembly matcher. Native FFmpeg quality commands are optional, separate local tools.

For [optional OpenAI review](ANALYZERS.md#optional-openai-review), start the Python server from a terminal with `OPENAI_API_KEY` already set. Keep the key out of Compose files and browser settings. Container users can download the report for manual review.

## Capture a feed

The same image starts the player by default and accepts one recording job when you select a receiver. From the source directory, build once and check the receivers on loopback. Substitute `podman` for `docker` if preferred.

```sh
image=localhost/ensomnia-videobench:local
docker build -t "$image" .
docker run --rm --network none --read-only --no-healthcheck --tmpfs /tmp "$image" self-test
mkdir -p recordings
export GVB_UID=$(id -u) GVB_GID=$(id -g)
docker compose -f compose.live.yaml run --rm live srt --connect --seconds 5 --output /work/sample.ts
```

Enter the address at the hidden prompt. Use [SRT caller, an HLS media playlist or RTSP carrying MPEG-TS](tools/live-sample/README.md) on a trusted network. For rootless Podman, use the invoking user's identity with `podman run --rm -it --userns=keep-id --no-healthcheck -v "$PWD/recordings:/work" "$image" srt --connect --seconds 5 --output /work/sample.ts`. Pick a new name each time. Open the saved file on either deck. With `--retry-once`, the receiver starts a fresh session after a supported interruption. Check the saved attempt and recording length. A retry never appends to an earlier recording.

For UDP or RTP, bind a specific address inside the container network. On a trusted Linux host the example below receives loopback traffic from a local sender using the host network for this one job. On a desktop VM loopback belongs to the VM. See [interface and multicast options](tools/transport-iat/README.md).

```sh
docker run --rm --network host --read-only --no-healthcheck --cap-drop ALL "$image" udp --listen 127.0.0.1:5000 --seconds 5 --progress yes > arrivals.jsonl
docker run --rm --network none --no-healthcheck "$image" viewer > arrivals.html
```

Open `arrivals.html` and drop the JSONL file onto it. Raw arrival spacing is available only for UDP and RTP. Keep recordings and reports private. To link a report to the recording, [capture the TS and the final report together](tools/transport-iat/README.md#inspect-the-arrival-timeline).

## Store recordings in MinIO

[Install TapeDeck](INSTALL.md#optional-offline-tapedeck-storage) to copy a recording into a private library. The native CLI can also [import finished worker runs](tools/QUEUE-TAPE.md#open-in-native-tapedeck). Local storage needs no cloud account.

For an optional backup, follow the [MinIO and S3 guide](https://github.com/groovybits/tapedeck/blob/suite-v1.1.0/docs/native-storage.md). The development MinIO service listens on loopback and keeps its own named volume. Create a private bucket, configure dedicated credentials and use `tapedeck save` for each tape ID. An interrupted save can resume with the same ID and prefix. Use `tapedeck restore` in a separate library and verify it before relying on the copy. Stop the service explicitly when finished.

## Set the queue size

[Tools & setup](lab/videobench/tools.html#setup) generates a launch command. The operator applies it at startup. A viewer cannot change the running server's capacity. The default is **one** active comparison across all browsers using that server. Up to 32 more wait in arrival order. The monitor shows position. Select **Cancel** to leave. A disconnected ticket expires after 30 seconds. Keep the tab visible while reading video.

* Use `--jobs 2` with Python or add `-e VIDEOBENCH_JOBS=2` before the image name in a container command.
* For Compose, save `VIDEOBENCH_JOBS=2` in a file named `.env` next to the YAML file and run the start command again. Allowed values are 1 through 4. To change the port add a separate line such as `VIDEOBENCH_PORT=8090`, then open http://127.0.0.1:8090/.
* With a single container, match the external port and setting, for example `-p 127.0.0.1:8090:8080 -e VIDEOBENCH_PORT=8090`. With Python use `--port 8090`.

Each slot covers preview capture and matching. Watching a completed result frees the slot. The limit controls concurrent comparisons. The browser chooses its own decoder threads. Use one server process and one replica. Each extra server would have an independent queue. The public static site uses Web Locks for same-origin tabs in the same browser profile where supported, falling back to a single job per tab. It runs no server-side comparisons.

## Monitor encoder workers

The comparison queue above controls browser previews. To encode several variants, [start the separate encoder queue](tools/VARIANT-QUEUE.md#watch-the-workers-in-videobench) on the same computer as the workers. Open **Workers** or **Analyzers → Open encoder workers** in that local player to check progress, cancel a job or retry a failed variant. Keep its port on loopback. The default home server has no worker controls.

## Boundaries and checks

Keep the loopback binding. This server is for one trusted computer. It has no accounts, TLS termination or remote command execution. Queue requests carry no request body and use temporary tickets. The optional URL loader contacts the selected source. The standalone Python server can forward a confirmed report and optional stills to OpenAI when configured. It never forwards the source video. Browser compute is cooperative. The queue cannot control other applications or separately launched terminal commands.

Run `python3 -B tests/queue/server.py` for the scheduler and HTTP checks. To check an **idle test instance**, run `python3 -B tests/queue/container.py --port 8080 --jobs 1` from the matching source revision. It verifies the assets and briefly fills the queue. [Browser checks](tests/queue/browser.cjs) exercise contention and cancellation with the real player.

## Offline analysis

The public player image includes the browser matcher and queue. Build the optional [analysis image](tools/native/Dockerfile) from this repository for full-resolution scores and signal measurements. The first build needs internet access and can take several minutes. It compiles the Rust core and FFmpeg integration pinned in [suite.json](suite.json) with [libvmaf v3.2.1](https://github.com/Netflix/vmaf/releases/tag/v3.2.1). The upstream build still writes 3.2.0 in its JSON version field. The Dockerfile checks the source archive and SDR model hashes. It also includes stock FFmpeg for the signal filters. No footage is needed to build it.

The [file recovery option](RELEASE.md#recover-pairs-in-completed-files) is available in the native build. The browser and the supplied quality commands retain their previous matching settings.

### Quick start on macOS or Linux

In the VideoBench source folder, run the following once. Substitute `podman` for `docker` if preferred. Use a trusted **local** engine. A remote engine would receive the samples.

```sh
docker build -f tools/native/Dockerfile -t localhost/ensomnia-analysis:local .
mkdir -p samples
```

If the Mac Podman client stalls while copying the build context, run `podman machine list`, then `sh tools/native/build-machine.sh MACHINE_NAME` with the name shown. It builds inside that machine using only the required public files.

Place two trusted, self-contained clips in `samples` as **reference.mp4** and **encode.mp4**. Scoring requires equal dimensions, progressive SDR at up to 30 fps, tagged BT.709 primaries, transfer and matrix, limited range and 8-bit YUV420P. At 1920×1080 the helper scores three VMAF models and CAMBI alongside PSNR and SSIM. Try two seconds at 1080p30, at most 64 frames per side. Smaller clips such as 256×144 receive PSNR and SSIM only. Beta 6 uses file recovery with regional checks. Each input must have even dimensions of at least 32 × 32, at most 2,048 frames and at most 134,217,728 pixels. For other formats, missing tags, HDR, unrelated footage or longer clips, choose signals only. Metadata alone cannot verify the underlying code values. Browser start times apply only to previews.

```sh
sh tools/native/analyze.sh docker
```

```sh
sh tools/native/analyze.sh podman signals
```

Either engine accepts either mode. The helper streams two files to temporary storage with networking disabled. No shared folder is required. Each run writes a fresh `samples/reports.*` directory. Open [Tools & setup → Quality reports](https://ensomnia.net/lab/videobench/tools.html#quality-panel) in the public or local player.

* [Open quality.json](lab/videobench/tools.html#quality-panel) shows matched VMAF, PSNR, SSIM and CAMBI. The offline wrapper uses **NEG** (`vmaf_v0.6.1neg`) as its primary `vmaf` value to limit enhancement gain. The browser plots `neg`, `v1` (standard `vmaf_v1.0.16_3d0h` with CAMBI encoding dimensions 1920×1080 and depth 8) and `legacy` (`vmaf_v0.6.1` for historical comparisons) separately for the same pairs. Compare like models across runs. Older single-score reports keep their VMAF trace. See `alignment.log` for the original A and B frame numbers.
* [Open signals.json](lab/videobench/tools.html#measurements-panel) shows each original timeline. Check for black frames, freezes, blocking, color shifts, bit depth and irregular frame intervals. If scoring fails after signal analysis succeeds, this report is still available. See the [instrument guide](SIGNALS.md) for limits and interpretation.

### Run the copied command outside Docker

For the VMAF option use Python 3, ffprobe and a patched FFmpeg with libvmaf 3.2.1. Save [the Netflix v1 model](https://raw.githubusercontent.com/Netflix/vmaf/v3.2.1/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json) as `vmaf_v1.0.16_3d0h.json` beside the two MP4s. The copied command checks its SHA-256 and the SDR metadata before scoring. The 1080p profile assumes a viewing distance of three picture heights. For smaller SDR footage turn VMAF off and select PSNR and SSIM. The Docker image includes the model.

The offline tests and example generator find the model in standard Homebrew, Linux and container locations. Set `VMAF_MODEL_FILE` to the absolute JSON path for other installations.

### Compose with a shared folder

With a local Docker engine that can mount the project folder, use the same two inputs in a clean `samples` folder. Run the following from the project root on macOS or Linux.

```sh
docker compose -f compose.analysis.yaml build
docker compose -f compose.analysis.yaml run --rm --user "$(id -u):$(id -g)" analysis
```

Append `signals` to the second command to skip scoring. The job refuses to overwrite previous reports. Move the three output files before repeating. For rootless Podman or machines without host mounts, use the streaming helper above. These offline commands are separate from the browser queue. They do not expose an upload endpoint.

### Test without personal footage

With the local analysis image, Python 3 and FFmpeg with 8-bit and 10-bit libx264, run `sh tests/quality/native.sh docker` or `sh tests/quality/native.sh podman`. The [test](tests/quality/native.sh) generates a missing frame, verifies 47 pairs and the three model traces, then checks mixed depth, small previews, PQ transfer, unknown transfer and signals-only handling.
