# Local transport sample

From the project root, choose a feed you are authorized to receive. Use Python 3.10 or newer on macOS or Linux and a local FFprobe with the `fd` protocol. The helper opens a connection only with `--connect`. Enter the endpoint at the hidden prompt or send a single ASCII line on stdin. Leave endpoints out of command lines, files and logs. Authentication, query parameters and redirects are unsupported.

```sh
python3 -IB tools/live-sample/sample.py hls  --connect --seconds 6 --max-mib 16 --output excerpt.ts
python3 -IB tools/live-sample/sample.py rtsp --connect --seconds 8 --output camera.ts
python3 -IB tools/live-sample/sample.py srt  --connect --seconds 5 --output contribution.ts
```

| Input | Accepted scope |
|---|---|
| HLS | One HTTPS media playlist snapshot. HTTP is limited to IPv4 loopback. The newest whole segments fitting the requested duration are joined in order. Only simple unencrypted same-directory `.ts` basenames are allowed. Up to 64 KiB for the playlist and 16 selected segments. No master lists, keys, byte ranges, discontinuities or fMP4. |
| RTSP | One RTSP/1.0 session to a numeric IPv4 address. Requires one MPEG-TS video track using payload type 33 over interleaved TCP channels 0 and 1, with a simple track control. No separate camera tracks or UDP negotiation. |
| SRT | Numeric IPv4 with explicit port. The installed FFmpeg libavformat must include libsrt caller support. Direct AVIO reads only. No listener, authentication or arbitrary protocol options. |

Use trusted networks for these unauthenticated sources. RTSP and SRT here use no encryption. Plain TS packets are retained as received, including discontinuities in the media. There is no remux or re-encoding. The helper does no packet capture, VMAF or network interarrival measurement.

The duration range is 1–30 seconds and the byte limit is 1–32 MiB. Defaults are 6 seconds and 16 MiB. The receiver times out after the requested seconds plus five. Local FFprobe gets a separate four seconds. It reads only an already opened, seekable descriptor as MPEG-TS. Partial packets, missing streams and unavailable or excessive measured duration fail closed. A complete output is linked exclusively as a new private `.ts` file. Keep it on a filesystem that supports hard links.

A native UI can launch this helper after an explicit local action, pass the endpoint on stdin and read one JSON receipt on success. The receipt includes protocol, packet count, bytes, measured duration in seconds, preservation mode, remux status and null network IAT. Only after success should the UI open the chosen file in the existing transport monitor. No app integration is included here.

Run `python3 -IB tools/live-sample/test_sample.py -v` for generated loopback HLS and RTSP fixtures, byte identity, duration and size checks, destination protection and rejected inputs. These tests do not exercise an SRT peer.
