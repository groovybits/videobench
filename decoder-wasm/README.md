# VideoBench offline video decoder

This LGPL-2.1-or-later WebAssembly reactor reads a local video and returns
presentation timestamps and planar 8-bit I420. It has no network, filesystem,
audio decoder, playback or scoring service. The player pairs and scores
pictures separately. Use one decoder instance per file in a worker
that the caller can terminate for cancellation or time limits.

## Build or relink the player decoder

Unzip `decoder-source.zip` into a fresh, empty directory and run the commands
from the extraction root. The kit contains the adapter, complete upstream
FFmpeg and libaom source archives, the AV1 build scripts and license notices.
The player module this kit corresponds to has SHA-256
`c01493cd974bb067b42c420a2e5c9fc5ab0ce8ae87b6959a7e8ba0d3ea39705a`.

* FFmpeg 9.0.1, SHA-256
  `cf38e0e28c7e5605942c4a77755349b0145804a397af37eb1fb4c77cb237f635`.
* libaom 3.12.1, SHA-256
  `9e9775180dec7dfd61a79e00bda3809d43891aee6b2e331ff7f26986207ea22e`.
* [WASI SDK 27.0](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-27),
  full host distribution. The arm64 macOS SDK tarball used for the base
  decoder has SHA-256
  `055c3dc2766772c38e71a05d353e35c322c7b2c6458a36a26a836f9808a550f8`.
* POSIX shell, Python 3.9+, tar with gzip and xz support, CMake, Ninja,
  pkg-config, make, a host C compiler and Node.js 18+.

~~~sh
export WASI_SDK_PATH=/path/to/wasi-sdk-27.0
export PATH="$WASI_SDK_PATH/bin:$PATH"
sh build-aom.sh aom.tar.gz
python3 build-decoder.py
~~~

The scripts check both archive hashes, configure libaom for 8-bit decoding
and set `allow_lowbitdepth` in FFmpeg's `libavcodec/libaomdec.c` in the
extracted build tree. The build writes `decoder.wasm` in the extraction
root and checks its imports. An optional local decoder test is
`node decoder-wasm/check.cjs decoder.wasm`. It generates test videos
with native FFmpeg and FFprobe including libx264 and libx265.

To modify and relink, edit the adapter or the library sources and rebuild.
If you replace an input archive, update its pin in the corresponding build
script. Copy the resulting module into your local player's engine directory
and update `decoderHash` in its quality worker. Distribute the matching
source kit and notice alongside any redistributed module.

`decoder-wasm/build.py` supplies the FFmpeg flags and pin used by the AV1
and transport build scripts. Its standalone command produces the base
decoder. Use the AV1 commands above for the player module.

## Regenerate the source kit

Run `python3 -B decoder-wasm/make-source-kit.py hosted.zip` from the checkout
root with the supplied, pinned local archive. The script needs no SDK or
network. The complete kit is about 16.8 MiB. The two unchanged upstream
archives alone total 17,533,787 bytes.

## Interface

* Instantiate with only env.read_at(offset, destination, length). Copy that
  slice of the selected file to linear memory and return its length. Reject
  out-of-bounds requests, lengths over 128 KiB and short reads. Recreate typed
  array views after memory grows. Call _initialize() once.
* video_open(fileSize, assume709) returns zero on success. Pass 1 only when
  the caller explicitly declares missing SDR tags as limited BT.709.
  video_width() and video_height() are upright sample dimensions.
  video_rotation() gives the applied clockwise angle in degrees.
  video_count_hint() is the stream frame count or zero if unknown.
  Before reading any pictures, video_output_scale(divisor) accepts 1
  (default), 2, 3 or 6 when both edges divide to even integer sizes.
  Divide the reported width and height by the divisor for the I420 grid.
  For example, a 3840×2160 movie rotated 90° returns 2160×3840 and
  divisor 6 gives upright 360×640 output.
* video_open_ts_preview(fileSize) is for the local TS monitor only.
  It keeps the monitor's BT.709 fallback for ordinary square pixels.
  When video_sd43() returns 1, the decoder requires upright 720×480
  MPEG-2 in TS, explicit 8:9 sample aspect ratio and limited SMPTE 170M.
  It checks every decoded picture. Use the 170M matrix and display the
  full sample grid at 4:3. Keep encoding and scoring on video_open().
* video_next() returns a byte offset valid until the next call, zero at
  end, or a negative error. At output width W and height H, read W×H luma
  bytes and W×H/4 bytes each of Cb and Cr. Copy any data needed later.
  video_time_us() preserves the stream time origin. video_codec() points
  to a NUL-terminated name. Read video_chroma(), video_depth(), video_hlg()
  and video_assumed() after decoding. video_close() frees state.
  Discard partial results on any failure, including a worker trap.
* Errors are −1 size/state, −2 container, −3 video track, −4 codec or pixel
  format, −5 geometry or scale, −6 fields/repeated picture, −7 color,
  −8 missing declaration, −9 timestamp, −10 decode, −11 resource limit,
  −12 file read, −13 unsupported or changing display matrix, −14 non-square
  pixel aspect ratio.

## Scope

MOV/MP4, Matroska/WebM, MPEG-TS, MXF and AVI demuxers are built in.
The kit enables 8-bit AV1 via libaom in addition to the decoders in build.py.
Container, codec, timestamps, geometry
and color must all qualify. Only one non-cover video track is allowed.
Frames must be progressive and even in both dimensions. Only the TS
monitor supports the specific non-square signal described above.
The short side must be 180–2160 pixels and the long side 320–3840, at
most 4:1 in either direction. Native portrait and landscape work. A fixed
display matrix may specify 0°, 90°, 180° or 270° with no translation or
the exact offset that moves the rotated picture into its visible bounds.
Mirrors, scaling, shear, arbitrary translations and conflicting packet or
frame matrices are rejected. The decoder limits each source
to 256 MiB, 4,096 pictures and approximately 120 fps with strictly increasing
timestamps. Memory grows on demand up to 384 MiB per instance. Large
reference buffers can still exceed this cap. The player may apply additional
limits.

Supported input planes are equal-depth 8–16-bit planar YUV 4:2:0, 4:2:2 or
4:4:4. Conversion uses an integer box average over each output sample's
footprint with one nearest rounding and saturation to 8 bits. Limited BT.709
SDR is accepted. Conflicting tags, full range, PQ and incomplete HLG are
rejected even with an SDR declaration. Limited BT.2020 non-constant luminance
with BT.2020 primaries and ARIB STD-B67 transfer is identified separately.
HLG code values are preserved through scaling and depth reduction. Compare
only like transfers and label such results as code-domain comparisons.
There is no tone mapping or HDR-specific calibration.
