# Offline browser MP4 check

This development test asks whether Chrome can encode and package a short synchronized H.264 and AAC movie using generated pictures and audio. It exercises one fixed case. It does not enable encoding in the player.

## Run

Install Node.js 20 or later, the Playwright package, a Chrome build with WebCodecs support for H.264 and AAC-LC, Python 3, FFmpeg and FFprobe. The native tools need H.264 and AAC decoding. Python uses only its standard library.

From the repository root, run

    node tests/browser-encode/make.cjs

The script uses the installed Chrome channel. Set CHROME_PATH to a browser executable if needed. Set NODE_PATH to the directory containing the Playwright package if Node cannot find it. PYTHON overrides the default python3 command. FFmpeg and FFprobe must be on PATH.

The test uses an offline Playwright context with a locally fulfilled page. It downloads nothing and opens no user media. Chrome support depends on the build and platform. Unsupported codec configurations fail explicitly. Two PASS lines indicate that both the browser and the independent native checks completed. The MP4 is written to a new temporary directory for verification and removed afterward.

## What it measures

1. JavaScript generates 24 pictures at 320 × 180 and 48,000 stereo samples per channel. Bright flashes on zero-based frames 2, 11 and 20 coincide with three distinct chirps.
2. WebCodecs encodes the video as AVC and the audio as AAC-LC. The page decodes the audio packets and independently locates all three chirps by correlation. Each must indicate the same delay.
3. A fixture-specific JavaScript writer uses the encoder configuration records, an audio edit list and the final sample duration to produce a one-second MP4. HTML video seeks to each frame center. Web Audio decodes that same file. The flashes and chirps must occur at the expected positions.
4. After the browser closes, FFprobe checks track lengths and packet timestamps. FFmpeg independently decodes the original MP4. The verifier checks frame count, sample count and all three marker positions using the first audio channel. No native program creates or repairs the MP4.

The writer assumes fixed-rate AVC without frame reordering, one constant configuration per track, 1,024 samples per AAC packet and a tiny in-memory fixture. Priming is measured using known markers. Arbitrary recordings need reliable delay metadata and a general-purpose muxer. The test makes no claims about long clips, other browsers, device coverage, visual quality or VMAF.
