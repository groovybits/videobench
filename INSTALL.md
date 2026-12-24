# Install GroovyVideoBench

For a quick look, [open the player](https://ensomnia.net/lab/videobench/), choose **Run demo**, then **Play**. Local clips stay on your device.

For a local install, download the source from one [numbered suite release](https://github.com/groovybits/videobench/releases) and open a terminal in its top folder. Run the commands below from there. Each tool keeps its own version. This command lists the versions and revisions selected by [suite.json](suite.json) for that release.

```sh
python3 -IB tools/suite.py --list
```

The player and the Mac app use the same interface. TapeDeck keeps recordings and experiments. FrameAlign matches pictures and reports gaps. FFmpeg PHAlign sends corresponding pictures to filters. Use the [upgrade and restore steps](#upgrade-the-player-and-reopen-an-experiment) if you already have saved tapes.

## Run the player in a container

Start Docker with Compose or use Podman with a Compose provider. For Podman, substitute `podman compose` and see the [rootless volume options](HOME.md).

```sh
docker compose -f compose.registry.yaml up -d
```

Open [127.0.0.1:8080](http://127.0.0.1:8080/). The default runs the player on this computer with one active job. Stop it with `docker compose -f compose.registry.yaml down`.

### Capture a live sample

Run this separate job for a five-second recording. Enter an authorized, unencrypted SRT caller address at the hidden prompt. Use a trusted network. Use a fresh output name each time.

```sh
mkdir -p recordings
export GVB_UID=$(id -u) GVB_GID=$(id -g)
docker compose -f compose.live.yaml build
docker compose -f compose.live.yaml run --rm live srt --connect --seconds 5 --output /work/example.ts
```

Load `recordings/example.ts` on either deck. Use [UDP or RTP](tools/transport-iat/README.md) for arrival timing, or see the [SRT, HLS and RTSP inputs](tools/live-sample/README.md). Run VMAF on finished recordings only.

### Optional offline TapeDeck storage

To archive the sample, fetch the matching TapeDeck revision into a new sibling folder. The first build needs internet access. After that, MinIO runs privately for each job without a cloud account or exposed port.

```sh
(
set -e
rev=$(python3 -c 'import json; print(json.load(open("suite.json"))["components"]["gallery"]["revision"])')
git clone --filter=blob:none --no-checkout https://github.com/groovybits/hls-video-gallery.git ../tapedeck
git -C ../tapedeck checkout --detach "$rev"
mkdir -p recordings restored
export GVB_UID=$(id -u) GVB_GID=$(id -g)
export GVB_INPUT="$PWD/recordings" GVB_OUTPUT="$PWD/restored"
docker compose -f ../tapedeck/compose.minio.yaml build &&
  docker compose -f ../tapedeck/compose.minio.yaml run --rm tapes save /input/example.ts take-01 &&
  docker compose -f ../tapedeck/compose.minio.yaml run --rm tapes restore take-01 /output/review-01
)
```

Open `restored/review-01/example.ts`. See [TapeDeck storage](https://github.com/groovybits/hls-video-gallery/blob/suite-v0.2.0-beta.16/tools/tape-archive/STORAGE.md) for SELinux mounts and inventory verification. Keep your originals. The archive lives in a named volume, so use the same Compose project and user for future restores.

## Upgrade the player and reopen an experiment

Browser tapes belong to the browser profile and the exact address you used. Bookmark it. Switching from `127.0.0.1` to `localhost`, changing ports or using another profile opens a different shelf. Keep your original files and exported reports outside the browser. Clearing site data can erase tapes.

1. Finish any active work. For a [two-encode experiment](EXPERIMENTS.md#keep-both-encodes-in-tapedeck), choose **TapeDeck → Save both encodes**. Check the shelf shows both results. Note the selected B, start times and pair counts. Close the player.
2. In the same Compose folder, leave the current `compose.registry.yaml` and `.env` in place. Save the new release’s [registry file](compose.registry.yaml) as `compose.next.yaml`. Keep the current image locally. Pull the replacement before switching.

```sh
docker compose -f compose.next.yaml pull videobench &&
  docker compose -f compose.next.yaml up -d videobench
```

3. Reopen the bookmark in the same profile. Check the version on the player, choose **TapeDeck → Load** and switch between B1 and B2. The selected B, starts and saved pair counts should match your notes before you compare again.

To go back, close the player and run this command in the original folder. Repeat step 3 with the original tape.

```sh
docker compose -f compose.registry.yaml up -d videobench
```

This restores the player version. It cannot recover deleted browser data. If the shelf looks empty, check the address and profile before changing anything.

For a Mac folder tape, retain the entire folder outside the app bundle. Quit the app and keep your previous app or ZIP. Open the new build, choose **TapeDeck**, open the saved folder and verify both outputs and cues. To roll back, quit and launch the previous app. A browser shelf and a tape folder are separate stores.

### Reproduce the recovery check

The [upgrade test](tests/ui/upgrade.cjs) generates two silent clips and two encodes, saves both reports and swaps the player at the same local address. It verifies the selected encode, start times, report contents and media hashes through an upgrade and rollback. It uses a temporary browser profile and discards its own fixtures when finished.

Use Node, Playwright, a Chrome build with H.264 support, FFmpeg with libx264, Python 3 and unzip. Set `CHROME_PATH` if Chrome is outside Playwright. Download [the Beta 15 release ZIP](https://github.com/groovybits/videobench/releases/download/suite-v0.2.0-beta.15/VideoBench-0.2.0-beta.15.zip) into a separate directory. The test checks its SHA-256 before unpacking.

```sh
node tests/ui/upgrade.cjs /path/to/VideoBench-0.2.0-beta.15.zip
```

## Build the Mac app

On macOS 14 or later, install Apple Command Line Tools with Swift, Python 3.12+, CMake, pkg-config and Rust 1.74+. Download the two pinned source archives in the [Mac build instructions](desktop/macos/README.md#build-from-a-checkout-or-source-archive) before building.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
python3 desktop/macos/build.py
python3 desktop/macos/scripts/package-app.py
open desktop/macos/build/VideoBench.app
```

The locally signed universal app and `VideoBench-macOS.zip` are in `desktop/macos/build/`.

## Add command-line analysis

The [Homebrew tap](https://github.com/groovybits/homebrew-ensomnia) installs the macOS command-line pair.

```sh
brew tap groovybits/ensomnia
brew install groovybits/ensomnia/framealign groovybits/ensomnia/ffmpeg-phalign
framealign --help
ffmpeg-phalign -hide_banner -h filter=framealign
```

FrameAlign reports matched pictures and gaps using ordinary FFmpeg and FFprobe for input. The separate `ffmpeg-phalign` executable sends aligned pictures through FFmpeg filters and leaves stock FFmpeg in place.

For Rust projects, use the component versions printed by `tools/suite.py --list` with Cargo. [framealign](https://crates.io/crates/framealign) supplies the library and CLI. [ffmpeg-phalign](https://crates.io/crates/ffmpeg-phalign) builds filter graphs in Rust. Running those graphs requires the patched FFmpeg executable.
