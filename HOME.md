# VideoBench at home

Start one copy on the computer where you want to use it. Open [VideoBench on this computer](http://127.0.0.1:8080/) and check that the example finds **23 pairs**. Pick two videos or try the same recording twice. Comparisons run in your browser. Local clips, filenames and numeric results stay in the tab.

## Choose one way to start

### Docker or Podman

The development image is [ghcr.io/groovybits/videobench](https://github.com/groovybits/videobench/pkgs/container/videobench). It targets Linux on AMD64 and ARM64. Start your container engine, then use one command.

```sh
docker run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:edge
```

```sh
podman run --rm -p 127.0.0.1:8080:8080 ghcr.io/groovybits/videobench:edge
```

Leave the terminal running. Press Ctrl+C to stop. Pull the image again to update. The moving `edge` tag tracks development. For repeatability, use `sha-` followed by the full Git commit published by the [container workflow](.github/workflows/container.yml). Formal releases follow the [suite policy](RELEASE.md#release-policy-and-roadmap).

### Compose without building

Save [compose.registry.yaml](https://raw.githubusercontent.com/groovybits/videobench/main/compose.registry.yaml) into an empty folder and open a terminal there. Use either pair of commands. Podman Compose needs a Compose provider.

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

Download the [source ZIP](https://github.com/groovybits/videobench/archive/refs/heads/main.zip) and extract it, or clone the repository. Open the folder containing `compose.yaml`. Choose one of the following.

```sh
python3 tools/serve.py --open
docker compose up --build
podman compose up --build
```

The first option needs only Python 3.11 or newer. Windows users can run `py -3 tools/serve.py --open`. No system-wide installation is needed. The web app includes the Rust WebAssembly matcher. Native FFmpeg quality commands are optional, separate local tools.

## Set the queue size

**Player setup** generates a launch command. The operator applies it at startup. A viewer cannot change the running server's capacity. The default is **one** active comparison across all browsers using that server. Up to 32 more wait in arrival order. The monitor shows position. Select **Cancel** to leave. A disconnected ticket expires after 30 seconds. Keep the tab visible while reading video.

* Use `--jobs 2` with Python or add `-e VIDEOBENCH_JOBS=2` before the image name in a container command.
* For Compose, save `VIDEOBENCH_JOBS=2` in a file named `.env` next to the YAML file and run the start command again. Allowed values are 1 through 4. To change the port add a separate line such as `VIDEOBENCH_PORT=8090`, then open http://127.0.0.1:8090/.
* With a single container, match the external port and setting, for example `-p 127.0.0.1:8090:8080 -e VIDEOBENCH_PORT=8090`. With Python use `--port 8090`.

Each slot covers preview capture and matching. Watching a completed result frees the slot. The limit controls concurrent comparisons. The browser chooses its own decoder threads. Use one server process and one replica. Each extra server would have an independent queue. The public static site uses Web Locks for same-origin tabs in the same browser profile where supported, falling back to a single job per tab. It runs no server-side comparisons.

## Boundaries and checks

Keep the loopback binding. This server is for one trusted computer. It has no accounts, TLS termination, upload handler or remote command execution. The optional URL loader contacts the selected source. Queue requests carry no request body and use temporary tickets. Browser compute is cooperative. The queue cannot control other applications or separately launched terminal commands.

Run `python3 -B tests/queue/server.py` for the scheduler and HTTP checks. To check an **idle test instance**, run `python3 -B tests/queue/container.py --port 8080 --jobs 1` from the matching source revision. It verifies the assets and briefly fills the queue. [Browser checks](tests/queue/browser.cjs) exercise contention and cancellation with the real player.
