# Local transport sample

From the project root, choose a feed you are authorized to receive. Use Python 3.10 or newer on macOS or Linux and a local FFprobe with the `fd` protocol. The helper opens a connection only with `--connect`. Enter the endpoint at the hidden prompt or send a single ASCII line on stdin. Leave endpoints out of command lines, files and logs. Authentication, query parameters and redirects are unsupported.

```sh
python3 -IB tools/live-sample/sample.py hls  --connect --seconds 6 --max-mib 16 --output excerpt.ts
python3 -IB tools/live-sample/sample.py hls  --connect --retry-once --seconds 6 --output retry.ts
python3 -IB tools/live-sample/sample.py rtsp --connect --seconds 8 --output camera.ts
python3 -IB tools/live-sample/sample.py srt  --connect --seconds 5 --output contribution.ts
```

| Input | Accepted scope |
|---|---|
| HLS | One HTTPS media playlist snapshot. HTTP is limited to IPv4 loopback. The newest whole segments fitting the requested duration are joined in order. Only simple unencrypted same-directory `.ts` basenames are allowed. Up to 64 KiB for the playlist and 16 selected segments. No master lists, keys, byte ranges, discontinuities or fMP4. |
| RTSP | One RTSP/1.0 session to a numeric IPv4 address. Requires one MPEG-TS video track using payload type 33 over interleaved TCP channels 0 and 1, with a simple track control. No separate camera tracks or UDP negotiation. |
| SRT | Numeric IPv4 with explicit port. The installed FFmpeg libavformat must include libsrt caller support. Direct AVIO reads only. No listener, authentication or arbitrary protocol options. |

If a segment in a rolling HLS playlist returns HTTP 404 or 410, it may have aged out. With retry enabled, the helper discards the first attempt and fetches the playlist again. A missing playlist, an ended, event or VOD playlist with a missing segment, or a response asking the client to wait does not trigger this retry.

The signed Mac app loads its own SRT library. The player image ships the Linux SRT library. For a standalone CLI run on macOS, the helper checks Homebrew's `ffmpeg-full` first and then `ffmpeg` under `/opt/homebrew` on Apple silicon or `/usr/local` on Intel. The two builds can sit side by side. The helper uses the first loadable libavformat with SRT support from those formulae. Linux uses the system library lookup. If neither a compatible library nor its dependencies can load, the receipt reports `srt-unavailable` (exit 3). The helper never installs or links packages.

Use trusted networks for these unauthenticated sources. RTSP and SRT here use no encryption. Plain TS packets are retained as received, including discontinuities in the media. There is no remux or re-encoding. The helper does no packet capture, VMAF or network interarrival measurement.

The duration range is 1–30 seconds and the byte limit is 1–32 MiB. Defaults are 6 seconds and 16 MiB. The receiver times out after the requested seconds plus five. Local FFprobe gets a separate four seconds. It reads only an already opened, seekable descriptor as MPEG-TS. Partial packets, missing streams and unavailable or excessive measured duration fail closed. A complete output is linked exclusively as a new private `.ts` file. Keep it on a filesystem that supports hard links.

## Recovery and result

By default the helper makes one attempt. Add `--retry-once` to allow one fresh session after a transient connection failure or timeout. A successful replacement supplies the entire recording and may cover a different point in the feed. The receiver never joins two sessions. Both attempts share the receive deadline and the byte budget for TS payload passed to the supervisor. The budget excludes protocol headers, playlists and incomplete network reads. The helper waits 250 ms before reconnecting and skips the retry if the remaining time cannot fit the requested duration. It does not retry an unsupported stream, an explicit busy response, a byte limit or failed local verification.

SRT can report a peer closing a live connection as an input/output error. After the receiver sees three consecutive TS sync bytes at the expected packet boundaries, an early read error of this kind or an early EOF counts as a disconnect. An error opening the connection or reading an unrecognized payload does not qualify. If an SRT read times out after delivering data, the receiver can keep the first recording. It checks the original TS packets, stream and duration before saving. With **Retry once**, the receiver prefers a valid replacement. If the second connection fails, times out or delivers unusable media, it checks the first recording instead. It skips the retry if fewer than three TS packets would fit. Both checks share four seconds of verification time. Cancellation, a hard deadline or exceeding the byte limit still stops the job.

The capture window is a time limit. A quiet or interrupted source can deliver a shorter playable clip before the receiver detects a timeout. Check the measured media duration in the receipt. SRT reports include `requested_seconds` and `shorter_than_window` on success. A short sample alone cannot distinguish quiet input from a disconnect. For a two-second sample the read timeout may fall after the capture ends. In that case VideoBench keeps the verified clip and shows its measured length. Choose a longer window to allow more time to detect an interruption.

On RTSP, a connection that closes early between complete RTP packets counts as a disconnect if the session explicitly advertises a live range (`npt=now-`). A finite or unspecified range may end normally after delivering media. An idle socket reaching the capture deadline is distinct from an early close. The receiver accepts 32-bit RTP timestamp wrap and refuses timestamps that jump behind the first packet.

HLS selects whole segments using playlist durations. The measured recording can run longer when an audio track starts before the first video picture. If verification reports a duration error, allow a little more time for the complete recording.

A native UI can launch this helper after an explicit local action and pass the endpoint on stdin. Once arguments are accepted, read one `live-sample/1` JSON receipt on stdout. The receipt omits endpoints, paths and raw errors. Check both the process exit code and `status` for zero and require `stop` to be `saved` before opening the file. An interrupted command may leave no receipt.

- `attempts` lists receiver outcomes in order. For example, `["disconnected","received"]` means the second session supplied all the data sent to verification. `retries` counts additional attempts. A successful SRT receipt with `retained_attempt: 1` means the first recording survived a timeout. For example, `["timeout","transport-data"]` with this field means the retry delivered invalid packets and only the verified first recording was saved.
- `timeouts` counts timeouts including recovered ones. A final `stop` of `timeout` identifies a transport timeout, `deadline` means the whole receive budget expired and `probe-timeout` identifies a local verification timeout.
- `overload` marks `server-busy` or `byte-limit`. Neither measures packet loss. `network_iat` is always null because the helper receives media through a protocol client.
- A successful receipt also records protocol, packet count, bytes, measured duration in seconds, preservation mode and remux status.

Run `python3 -IB tools/live-sample/test_sample.py -v` for generated loopback HLS and RTSP fixtures, byte identity, reconnects, timeouts, overload, duration and size checks, destination protection and rejected inputs. These tests do not exercise an SRT peer.
