# Broadcast input checks for bridge.17

We made one second of moving test video at 25 fps for each case, decoded it, removed its first three pictures and encoded the remainder again. Each candidate has 22 expected matches, from (3, 0) through (24, 21). We checked the complete ordered map and read the output pixel formats negotiated by FFmpeg.

| Source and re-encode | Cases | Standalone with bundled decoder | Rust-backed FFmpeg framealign |
|---|---:|---:|---:|
| AVC MP4, 320×180 | 6 | 132/132 | 132/132 |
| HEVC MP4, 320×180 | 6 | 132/132 | 132/132 |
| MPEG-2 4:2:2 8-bit MXF, 720×576 | 1 | 22/22 | 22/22 |
| AVC-Intra 100 4:2:2 10-bit MXF, 1280×720 | 1 | 22/22 | 22/22 |
| DNxHD 4:2:2 10-bit MXF, 1280×720 | 1 | Missing decoder | Missing decoder |
| ProRes 422 HQ 10-bit MOV, 320×180 | 1 | Missing decoder | Missing decoder |

For each MP4 codec we checked 4:2:2 and 4:4:4 at 8→8, 10→10 and 10→8 bits. Both paths returned 308 correct pairs with zero wrong pairs across the 14 decodable cases. The two unavailable decoders leave 44 more pairs outside that result.

## Where precision changes

- Standalone `--phash mean64 --sadd` produced the maps above using small, 8-bit analysis planes. Pointing `FRAMEALIGN_FFMPEG` at a full FFmpeg with DNxHD and ProRes decoders gave exact maps on all 16 cases (352/352).
- The Rust-backed `framealign=regional_recovery=1` filter accepted all 14 decodable cases through FFmpeg's automatic conversion. Both output pads were **8-bit yuv420p** in every case. Downstream quality measurements on those pads see the converted pictures.
- Standalone `--regional-recovery` needs fixed-size, limited-range 8-bit yuv420p. Direct high-chroma input failed on all 14 decodable cases. Making separate analysis copies with the full FFmpeg and `-vf scale=out_range=tv,format=yuv420p -c:v ffv1` gave both regional paths 352/352 on all 16 cases. Keep the original pictures for fidelity checks.
- The separate C filter `phalign=sadd=1` also returned all 308 pairs on the 14 decodable cases. Output format names matched the source for same-format pairs. For mixed-depth inputs both pads negotiated 10 bits. This check does not establish bit-exact output or restore lost precision.

These synthetic checks measure input handling and a known offset. They are separate from the fixed research score. They do not establish browser support, native high-depth regional processing, HDR accuracy, support for every MXF layout or operation on continuous feeds.

## Run it

Use Python 3, a matching Rust CLI and FFmpeg with both filters, and a full FFmpeg and ffprobe on PATH. The generator needs libx264 with AVC-Intra, libx265, FFV1, MPEG-2, DNxHD and ProRes encoders. The recorded run used FFmpeg 9.0.1. Run from a writable directory.

```sh
python3 broadcast.py /path/to/framealign /path/to/ffmpeg-phalign > local-broadcast.json
```

[Generator and checks](broadcast.py) · [Recorded results](broadcast.json)

Inspect `exact_map` for each path in the JSON. The script reports unsupported inputs separately so an improved build can show a newly supported decoder. A regional input error means that the CLI received no usable regional pictures. Check the baseline decoder result first.
