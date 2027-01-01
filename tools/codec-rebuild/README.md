# VideoBench software encoder and reader rebuild

This directory supplies the three reactor adapters, libaom 3.12.1 and Kvazaar 2.3.2 source archives, Kvazaar version header, build commands and expected SHA-256 values. Upstream archives retain their original notices, license and patent files. The SDK and compiler are separate build tools. The AV1 reader here serves software playback. The analysis decoder has its own source kit.

On Apple silicon use the [WASI SDK 27 release](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-27) for macOS arm64, including the original symbolic links. Install CMake, Ninja, Python 3, Perl and macOS command line tools. From this directory run the following with a fresh destination.

```sh
export WASI_SDK_PATH=/path/to/wasi-sdk-27.0-arm64-macos
BUILD_JOBS=4 sh build.sh ../software-output
```

The build is offline. It checks the upstream archives, makes a temporary SDK copy, verifies the bin, lib and share tree and builds the HEVC encoder, AV1 encoder and AV1 reader. The last step checks the results against modules.sha256. Replacement builds with your own edits remain in the destination if the final hashes differ. For a modified build, review the differences, test the resulting modules separately and use new identities throughout your local build. Do not change the recorded original hashes to report a match.

For MPEG-2 and the full analysis decoder use the separate build instructions and supplied sources in the [web codec source archive](https://ensomnia.net/lab/videobench/codec-source-0ed52da2.zip). The hosted archive includes the original adapter files. The MPEG-TS writer has a separate transport source archive.
