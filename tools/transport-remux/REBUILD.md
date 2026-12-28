# Rebuild the local MP4 to MPEG-TS preview

This source kit targets the standalone transport module for local evaluation. It contains the in-memory adapter, build scripts, FFmpeg 9.0.1 source archive and one generated-media check. The FFmpeg developers and contributors provide the upstream libraries. See the included source archive for their notices, license texts and individual source headers. The kit preserves existing terms. The original writer files marked LGPL-2.1-or-later are covered by that license. See the accompanying component notice for the file list and upstream terms.

Use Python 3.11 or later, Make, a host C compiler, tar, Node.js and WASI SDK 27.0. Set `WASI_SDK_PATH` to the absolute SDK directory. The test additionally requires local FFmpeg with libx264, libx265 and AAC, and ffprobe. Run from the extracted directory.

```sh
shasum -a 256 -c SHA256SUMS
python3 -IB tools/transport-remux/build_wasm.py -j 3 \
  --archive decoder-wasm/ffmpeg-9.0.1.tar.xz --out transport.wasm
shasum -a 256 transport.wasm
node tests/ui/transport-reactor.cjs transport.wasm
# Optional generated 48-second CBR sample. Allow 150 MiB of temporary disk space.
VIDEOBENCH_LARGE_TS=1 node tests/ui/transport-reactor.cjs transport.wasm
```

The preview expects 759,010 bytes with SHA-256 `e178b0dede3fe35baa5c10a2b05c4d326dc9f5c669106c27379b4de46100ee0b`. The build checks the pinned source before extracting it into a temporary directory. It links libavformat, libavcodec and libavutil into a WebAssembly module with no host imports. It copies H.264 or HEVC video with optional AAC packets from indexed MP4 into a single MPEG-TS program. Keep the original MP4 for its edit list and exact audio endpoint.

For local experimentation, edit the adapter or build configuration and repeat the build and test with a different output path. A modified module needs separate review and new integrity pins before the preview server and worker will accept it. This kit contains no player, media, SDK, credentials or compiled module.
