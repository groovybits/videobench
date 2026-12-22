# Published image upgrade and rollback

The [verified registry records](published-images.json) pin two public GHCR revisions by platform. The development build includes the instrument layout fix. It carries the Beta 6 suite label. The tagged Beta 6 image remains unchanged. This is a VideoBench installation check ahead of Beta 8.

Use Python 3.12 or newer, Podman, a checkout containing both revisions and a running engine for the requested platform. Each command pulls missing image digests, starts temporary loopback-only containers, and stops just those containers. The images stay cached. No ports are published beyond loopback. Each container has a read-only root, one CPU, 160 MiB memory, a 96-process limit, no added privileges and all capabilities dropped.

```sh
python3 -B tests/queue/published.py linux/arm64
python3 -B tests/queue/published.py linux/amd64
```

Each stage checks the page version and the 33 assets against the corresponding Git revision. One job beyond capacity must wait, move into a running slot after release, and leave the queue empty. The test uses a fresh, disposable instance at every step. It does not switch a running service or migrate any visitor data.

| Stage | Slots | Native ARM64 ready | ARM64 memory | Emulated AMD64 ready | AMD64 memory |
| --- | ---: | ---: | ---: | ---: | ---: |
| Beta 6, c2629de | 1 | 0.579 s | 20.69 MB | 4.286 s | 60.88 MB |
| Layout update, 04ee177 | 3 | 0.668 s | 20.78 MB | 3.229 s | 59.11 MB |
| Beta 6 restored | 1 | 0.562 s | 20.84 MB | 3.631 s | 58.26 MB |

All six stages passed on December 22, 2026. Times include container launch through the first successful player response, with the image already present. Podman memory readings were sampled after the queue checks. They exclude the browser, decoder and picture buffers. Each cell represents one observation. Emulation timings do not predict native AMD64 performance.

[CI for the same development revision](https://github.com/groovybits/videobench/actions/runs/51131662056) also passed its Ubuntu AMD64 and ARM64 jobs. The remaining suite work includes the coordinated five-project installation, native quality filters and checks against the exact candidate builds.
