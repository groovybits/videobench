# Perceptual Studio engineering drawings

[Editable draw.io file](../site/Perceptual-Studio-Engineering.drawio) · [Vector PDF](../site/Perceptual-Studio-Engineering.pdf) · [Published manuals](https://ensomnia.net/lab/manuals/) · [Architecture and roadmap](../architecture.md)

For individual calls, see the [function maps](../calls/) and [function index](../calls/index.md).
Start on PS-01. To follow a quality result back to its inputs, find G2 and trace the incoming arrows through libvmaf at F2 and the scoring map at E2. Compare this with the preview path on row 1. The preview can use a different set of samples. Use PS-05 for the actual scoring paths and PS-14 for the native filter interface.

A grid coordinate identifies one block within a sheet. Select the block to open the tagged implementation or design document. Green arrows carry data, blue arrows show control, orange arrows denote optional paths, purple arrows carry results or restored state and red arrows show rejection or hold conditions. Follow the arrowheads. Crossings without a terminal do not join. The diagrams show logical flows, including operator choices, alternative builds and shared code. They do not imply a separate running process or a direct function call for every block.

| Sheet | Engineering scope |
| --- | --- |
| PS-01 | Complete system and signal flow |
| PS-02 | VideoBench browser events and workers |
| PS-03 | JavaScript and Rust WebAssembly memory interface |
| PS-04 | Rust matcher and native entry points |
| PS-05 | Picture quality, audio and timing measurements |
| PS-06 | macOS host, Swift and WebKit bridge |
| PS-07 | Transport stream reception, PID analysis and timing |
| PS-08 | Encoding jobs, leases and replay |
| PS-09 | TapeDeck catalog, media storage and recovery |
| PS-10 | Evidence, human review and optional models |
| PS-11 | Build tools, artifacts and deployment |
| PS-12 | 0.8.0 design target for capture and delivery |
| PS-13 | 0.9.0–1.0.0 design target for station operations |
| PS-14 | FFmpeg filter pads and C-to-Rust interface |

The baseline is suite 0.7.0. PS-12 and PS-13 express design intent. Their interfaces can change before implementation.

## Rebuild and check

Use Python 3 with ReportLab 4.4.9 in this directory. Edit [sheets.txt](sheets.txt) for persistent changes. Exported draw.io edits must be carried back into the sheet definitions before rebuilding.

```sh
python3 draw.py
mv Perceptual-Studio-Engineering.drawio Perceptual-Studio-Engineering.pdf ../site/
python3 verify.py
```

Each sheet starts with a header. Rows list blocks in physical order. The arrow after the double colon gives the traversal direction for the connection labels. A dash skips a link. Lines starting with a plus add explicit coordinate pairs. The renderer also writes the [connection list](connections.json) and [source inventory](sources.txt).

To check every source path, pass verify.py the parent directory containing local clones of videobench, framealign, ffmpeg-phalign and tapedeck with the suite-v0.7.0 tag. Follow the [publication procedure](../README.md) after review.
