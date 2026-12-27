# Does a caption survive an HLS round trip?

Run from the repository root with Python 3.11 or later, Node with a global File constructor and FFmpeg with ffprobe, libx264, AAC, lavfi, the `setts` bitstream filter and the EIA-608 decoder. This offline check generates all media in a temporary directory. It writes a JSON report to standard output and exits with a failure if an assertion fails.

```sh
python3 -IB tests/transport/captioned_hls.py > delivery.json
```

## What to measure

The three-second input has 90 pictures at 30 fps. A white band appears on pictures 30 through 35, counting from zero. A tone starts one second into the picture timeline. A CEA-608 CC1 caption reads FIRST FLASH from 1.000 to 2.200 seconds. Its pop-on commands begin before the second segment and the caption clears in the third.

1. Copy H.264 and mono 48 kHz AAC from the MP4 to MPEG-TS. For a second run, re-encode video with libx264 at CRF 31 and copy the audio. Require the new video bitstream and its decoded pictures to differ from the source. The copy control must decode to the original pictures.
2. Package each transport stream twice, using three one-second TS segments or three fragmented MP4 segments. Read the complete local playlist back to a continuous transport stream without another encode. Set the program number, service name, provider and packet IDs explicitly when writing TS.
3. Use the VideoBench packet meter, program selector and AAC reader in Node. Check program 101, PMT 4096, video and PCR 256, audio 257 and zero continuity errors. FFmpeg reads the captions independently in the input, both intermediate and returned TS files, and the video-only selections.
4. Subtract each file’s first picture timestamp from the decoded caption times. For the tone, subtract the measured audio lead from the first sample over the amplitude threshold. Allow less than one millisecond of tone error. Compare decoded PCM across the audio-bearing files. Compare decoded picture hashes within each route after the initial copy or encode.
5. Read AAC packets with ffprobe in the MP4, intermediate TS, complete local playlist and returned TS. Convert each adjacent presentation timestamp difference using the stream time base. This fixture requires exactly 1,024 samples per step at 48 kHz and the same duration for every packet with a successor. Report the first timestamp and final packet duration separately. Initial encoder priming and end padding are outside this spacing check.

## Observed with FFmpeg 9.0.1 and Node 24.24.0

| Initial video step | HLS segments | Returned pictures | AAC packets | Tone start | CC1 start and clear |
| --- | --- | ---: | ---: | ---: | --- |
| Copy | TS | 90 | 142 | 1.000083 s | 1.000–2.200 s |
| Copy | Fragmented MP4 | 90 | 142 | 1.000083 s | 1.000–2.200 s |
| libx264 | TS | 90 | 142 | 1.000083 s | 1.000–2.200 s |
| libx264 | Fragmented MP4 | 90 | 142 | 1.000083 s | 1.000–2.200 s |

All 141 intervals in each clean run measured exactly 1,024 samples, including across both playlist cuts. The gap control copied the audio to a separate TS and delayed packets from zero-based index 71 onward by 1/3 ms. The decoded PCM hash stayed identical. The clock check found exactly one 1,040-sample step at index 71, reported as a +16 sample offset. This checks the timestamps ffprobe demuxes, including any it derives between explicit transport timestamps.

The initial encode put sound 3,000 ticks ahead of picture on a 90 kHz clock. Passing through frame times alone left that offset unchanged. Using the input time base for the encoder as well restored the source lead of 1,920 ticks, or 1,024 samples at 48 kHz. The 12 ms difference matters even though both outputs contain 90 pictures.

The fragmented MP4 writer rejected the transport stream’s ADTS-framed AAC on the first run. Explicitly applying `aac_adtstoasc` during that packaging step worked here. The audio hashes confirm that the decoded samples survived. This result covers one AAC configuration.

These are generated, single-program file checks with an external FFmpeg build. They do not verify a browser encoder, phone playback, a live receiver, caption rendering in the UI, a second language or switching between renditions. The analyzer’s video-only selection is intentionally silent. The full program and the AAC reader are the audio evidence.
