# Broadcast input checks

## Beta 12 input checks

The [native comparison command](../../tools/framealign-lab) recovered **54 of 54 expected picture pairs** in nine generated file pairs with a known two-picture cut. Each run compared eight pictures in A with a re-encode of its last six in B. We checked the complete ordered map, from (2, 0) through (7, 5), and the two unmatched pictures at the head of A. These short controls test decoding, preparation and a known offset. They provide no estimate of field accuracy.

### Choose a path

| Task | Supported path | Limits |
| --- | --- | --- |
| Measure original precision and compare prepared pictures | `tools/framealign-lab --compare --picture reference` with full FFmpeg and FFprobe. Use a local MP4, MOV, NUT, MXF or 188-byte TS with one video stream. | Planar 8- or 10-bit 4:2:0, 4:2:2 or 4:4:4. Choose the program first for a multiplex. MXF needs a header partition at byte zero and a decoder for its picture codec. |
| View clips and inspect transport | The browser can preview compatible MP4, MOV and WebM files. The browser and Mac can scan TS packets. The Mac can prepare a compatible H.264 or HEVC service for playback. | Playback depends on local decoders. The MXF results below apply to the CLI. Browser previews cannot verify source precision. |
| Score completed clips with VMAF | The browser uses H.264 MP4, the Mac can also use HEVC MP4. Fit B to the reference display size. | Progressive 8-bit 4:2:0 SDR, limited BT.709 working pictures, up to 30 fps. The Mac can map declared full range. See [size, frame and pixel limits](../../NATIVE-VMAF.md#which-clips-work) and the separate 1080p standalone scoring profile. |

For a trusted, self-contained MXF pair, run this command from the repository root. Use a new output directory. If range tags are absent, provide `--range-a` and `--range-b` using the known levels of each source.

```sh
tools/framealign-lab --compare --picture reference --out run-01 master.mxf delivery.mxf
```

Read `alignment.pairs`, `scan.a.working`, `scan.b.working` and `picture_metrics` in `run-01/results.json`. Matching uses small signatures. The lab replays the accepted pairs at working resolution for per-plane PSNR. Keep the original files and review the declared range, color tags and warnings. [Picture preparation and scoring](../../PICTURE-QUALITY.md)

### Generated input matrix

The recorded run used FrameAlign 0.3.0-beta.10, stock FFmpeg and FFprobe 9.0.1 and the Beta 12 development lab. All nine pairs of files were progressive. SAR is sample aspect ratio. The SD examples exercise NTSC and PAL raster sizes and timing with synthetic SDR patterns. They do not establish color conversion for historical broadcasts.

| Input | Coded size | Frames/s | SAR | Chroma and depth | Working size | Expected pairs found |
| --- | --- | ---: | --- | --- | --- | ---: |
| FFV1 NUT | 720×480 | 30000/1001 | 8:9 | 4:2:0 8-bit | 640×480 | 6/6 |
| FFV1 NUT | 720×576 | 25 | 16:15 | 4:2:2 8-bit | 768×576 | 6/6 |
| FFV1 NUT | 704×480 | 30000/1001 | 10:11 | 4:4:4 8-bit | 640×480 | 6/6 |
| FFV1 NUT | 704×576 | 25 | 12:11 | 4:4:4 10-bit | 768×576 | 6/6 |
| FFV1 NUT | 1280×720 | 50 | 1:1 | 4:2:2 10-bit | 1280×720 | 6/6 |
| FFV1 NUT | 1920×1080 | 30000/1001 | 1:1 | 4:2:0 10-bit | 1920×1080 | 6/6 |
| MPEG-2 MXF | 720×576 | 25 | 1:1 | 4:2:2 8-bit | 720×576 | 6/6 |
| AVC-Intra 100 MXF | 1280×720 | 25 | 1:1 | 4:2:2 10-bit | 1280×720 | 6/6 |
| DNxHD 90 Mb/s MXF | 1280×720 | 25 | 1:1 | 4:2:2 10-bit | 1280×720 | 6/6 |

All six lossless cases had zero error on Y, Cb and Cr between corresponding working pictures. Both decks used the same display conversion. This checks agreement after resizing. The three lossy MXF re-encodes showed sample differences even though the picture indices were correct.

**Decoder choice matters.** We also ran the Rust command directly on the same three MXFs with `--sadd --phash mean64`. Stock FFmpeg delivered all 18 expected pairs. Using `ffmpeg-phalign` 9.0.1-framealign-0.3.0-beta.10 as the decoder gave 6/6 on MPEG-2, 6/6 on AVC-Intra and no decoded DNxHD frames. This check uses the executable as a decoder. It does not exercise either filter. MXF timecode, multiple tracks, external media and files with run-in bytes remain outside the check.

### Range, interlace and unsupported inputs

* The [range ramps](picture_pixels.py) checked all Y codes before and after preparation without resizing. All 12 combinations passed across the three chroma layouts, two bit depths and limited or full range. Limited codes survived unchanged. Full range mapped once to the nearest nominal luma code.
* The [moving-edge test](field_cli.py) weaves 96×64 pictures at 25 and 30000/1001 interlaced frames/s, in both field orders with correct and deliberately reversed tags. It counts a tooth when a Y sample differs by more than 40 codes from both vertical neighbors. All 80 woven input pictures showed teeth. All 240 outputs across frame-rate and field-rate BWDIF had zero teeth, the expected retained lines and correct timestamps. The test supplies the true order. It cannot establish automatic order detection, general comb detection or recovery of baked-in artifacts.
* The lab rejected a NUT renamed to `.mxf`, an odd 321×181 source, tagged PQ, tagged HLG and the SMPTE 170M matrix. Picture preparation requires even dimensions and declines known non-BT.709 color tags. Unknown tags carry warnings. A range mapping alone cannot prepare HDR or convert an SD color matrix. Repeated fields need separate telecine review.

### Reproduce

Use Python 3, FrameAlign and a full FFmpeg and FFprobe on PATH. The generator needs FFV1, MPEG-2, 8- and 10-bit libx264 with AVC-Intra, DNxHD and BWDIF. Each temporary case is removed before the next. Omit `--bundled-decoder ffmpeg-phalign` to skip the optional decoder comparison.

```sh
python3 -IB tests/broadcast/input_matrix.py --bundled-decoder ffmpeg-phalign
python3 -IB tests/broadcast/picture_pixels.py -v
python3 -IB tests/broadcast/field_cli.py Fields.test_retained_rows -v
```

[Matrix generator](input_matrix.py) · [Native field and picture guide](../../PICTURE-QUALITY.md) · [Mac playback limits](../../desktop/macos/README.md)

## Earlier bridge.17 results

The [original generator](broadcast.py) and [recorded JSON](broadcast.json) cover a different build and offset. Those 16 cases used a three-picture cut at 25 fps. The standalone CLI with the bundled decoder and the Rust-backed FFmpeg filter each returned 308/308 expected pairs on 14 decodable cases. DNxHD MXF and ProRes MOV needed an external decoder. The standalone CLI with full FFmpeg gave 352/352 across all 16 cases.

The Rust-backed filter negotiated 8-bit 4:2:0 output even on high-depth inputs. The separate C filter kept the format names on same-format pairs. Those names alone cannot establish sample fidelity. The Beta 12 matrix above measures a different path through the standalone lab.
