# Try a codec in your own build

This local prototype runs on generated video. You can test an encoder before a decoder exists, decode with a different build, or generate a separate H.264 copy for VideoBench. Keep the original bitstream for engineering work. No plug-in or binary is downloaded by these commands.

Use Python 3.11 or newer and a trusted FFmpeg executable with lavfi and testsrc2. Work from this folder. Choose a new output folder for each experiment.

## Run the first test

```sh
python3 -B bench.py list
python3 -B bench.py video --encoder libsvtav1 --decoder libdav1d --container webm --preview --out av1
```

Open **VideoBench → A → Choose** and select **encoded.webm**. Press **Play A**. If your browser cannot play the file, try **preview.mp4** instead. That file is H.264 made from the decoded video, so its quality and timing can differ. Keep it separate from direct playback and score the original only with a compatible reader.

Each report lists encoder and decoder names, executable digests, codec settings, input and output hashes, pipeline stage and elapsed time. The measured file rate includes container overhead. Timings include process startup. No perceptual scores are computed. A pass verifies this generated path only. Exit 0 means the requested steps ran, 1 indicates a failure, and 2 indicates an unavailable selection or invalid arguments. Check the report for the last stage reached.

## Register a new codec in FFmpeg

Build the implementation into your version of FFmpeg. Confirm the exact name appears under the appropriate role. You can point to two different trusted executables. No changes to the preset list are required.

```sh
python3 -B bench.py --ffmpeg "$WRITER" --reader "$READER" list
python3 -B bench.py --ffmpeg "$WRITER" --reader "$READER" video \
  --encoder "$ENCODER" --decoder "$DECODER" --container matroska --out trial
```

- Omit **--decoder** for an encode-only trial. Use **--experimental** only for an encoder that needs FFmpeg's experimental flag.
- Change **--kbps** to request a target rate. **--pixel-format** selects an encoder input format. Source material is one second of 320×192, 24 fps, 8-bit 4:2:0 video without audio. Requesting 10-bit tests the path with an upconverted source. The returned check normalizes to 8-bit 4:2:0. It cannot establish native 10-bit fidelity or HDR accuracy.
- FFmpeg selects an implementation by its exact registered name. The selected container must support that bitstream. Only fixed single-file outputs are allowed. No arbitrary shell arguments, URL input or user recordings are accepted.
- The CLI requires real local binaries. Executables are trusted code. A build may lack the required generators, formats, software decoders or hardware even when a name is registered.

## Check the libraries an application will link

```sh
sh build-inventory.sh ./inventory
./inventory > inventory.json
```

Use the same compiler, loader and pkg-config setup as the target. Alternatively set **FFMPEG_PREFIX** to an absolute prefix containing shared libraries under **lib/** and matching headers. This reads libavcodec, libavformat, libavutil and optional libavfilter directly. It lists registration, version, directions and experimental flags. The executable selected above can differ from these libraries. Confirm the versions for each.

## Try AV2 before your FFmpeg supports it

Use trusted **avmenc** and **avmdec** from [AVM v1.0.0](https://github.com/AOMediaCodec/avm/tree/v1.0.0), the [AOMedia reference implementation](https://av2.aomedia.org/). Set **AVM_BIN** to the folder containing those tools. Nothing needs to be installed globally.

```sh
python3 -B bench.py av2 --avm "$AVM_BIN" --out av2-test --qp 120 --preview
```

The AVM adapter encodes six 64×64 pictures and checks the AV02 IVF header. AVM decodes the file to Y4M. The decoded length is checked independently. The optional 384×384 preview is enlarged to fit the player and uses H.264. This experiment measures neither real-time operation nor native browser support. A display picture count can differ from the number of IVF payload records.

## Test a protocol independently

```sh
python3 -B bench.py loopback udp
python3 -B bench.py loopback rtp
```

These explicit commands send generated H.264 MPEG-TS over IPv4 loopback. They require libx264 and an H.264 decoder. Python handles local datagrams, including the fixed RTP header for MPEG-TS. The checks verify received bytes and decode the received file. They do not test external networks, RTCP, loss recovery or interoperability with independent receivers.

For a new local transport, add an adapter to **loopback.py** and register it in **PROTOCOLS**. Give it generated TS bytes and return the bytes received with a dictionary of non-sensitive counters. Keep a fixed loopback destination, timeout, size limit and error handling. An available protocol in the FFmpeg inventory alone does not enable a test or a network connection.

## Checks

The default checks use FFmpeg and generated media. To include the optional AV2 round trip, set `AVM_BIN` in the environment to the trusted AVM build directory before running the tests. Without those tools, the suite marks that test as skipped.

```sh
python3 -IB test_bench.py
```

Run the player test from the repository root with the project's Playwright environment, FFV1, SVT-AV1, dav1d and x264 available.

```sh
node tests/ui/developer-codec.cjs
VIDEOBENCH_WEBKIT=1 node tests/ui/developer-codec.cjs
```

The player test uses a fresh local session. It confirms that playback advances, pauses and retains an image. Direct AV1 is attempted only where advertised. The preview is tested separately. All automatic analysis is off.
