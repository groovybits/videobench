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
| HLS | Direct HTTPS media playlist. HTTP is limited to IPv4 loopback. A timed sample takes one snapshot and joins the newest whole segments fitting the requested duration. Only simple unencrypted same-directory `.ts` basenames are allowed. Up to 64 KiB for the playlist and 16 selected segments per request. No master lists, keys, byte ranges, discontinuities or fMP4. |
| RTSP | One RTSP/1.0 session to a numeric IPv4 address. Requires one MPEG-TS video track using payload type 33 over interleaved TCP channels 0 and 1, with a simple track control. No separate camera tracks or UDP negotiation. |
| SRT | Numeric IPv4 with explicit port. The installed FFmpeg libavformat must include libsrt caller support. Direct AVIO reads only. No listener, authentication or arbitrary protocol options. |

If a segment in a rolling HLS playlist returns HTTP 404 or 410, it may have aged out. With retry enabled, the helper discards the first attempt and fetches the playlist again. A missing playlist, an ended, event or VOD playlist with a missing segment, or a response asking the client to wait does not trigger this retry.

The signed Mac app loads its own SRT library. The player image ships the Linux SRT library. For a standalone CLI run on macOS, the helper checks Homebrew's `ffmpeg-full` first and then `ffmpeg` under `/opt/homebrew` on Apple silicon or `/usr/local` on Intel. The two builds can sit side by side. The helper uses the first loadable libavformat with SRT support from those formulae. Linux uses the system library lookup. If neither a compatible library nor its dependencies can load, the receipt reports `srt-unavailable` (exit 3). The helper never installs or links packages.

Use trusted networks for these unauthenticated sources. RTSP and SRT here use no encryption. Plain TS packets are retained as received, including discontinuities in the media. There is no remux or re-encoding. The helper does no packet capture, VMAF or network interarrival measurement.

The clip duration range is 1–30 seconds and the byte limit is 1–32 MiB. Defaults are 6 seconds and 16 MiB. Timed capture has a receive budget of the requested duration plus five seconds. An SRT retry that fits this budget gets up to two extra seconds for a blocking read to return. The total receive limit then becomes the requested duration plus seven seconds, measured from the first attempt. The capture window stays the same. Local FFprobe gets a separate four seconds. It reads only an already opened, seekable descriptor as MPEG-TS. Partial packets, missing streams and unavailable or excessive measured duration fail closed. A complete output is linked exclusively as a new private `.ts` file. Keep it on a filesystem that supports hard links.

## Monitor continuously

Add `--monitor` to watch a live HLS, RTSP or SRT feed without a session time limit. Press **Ctrl-C** once to stop and save the latest clip. The container accepts the same arguments after the protocol name. For UDP and RTP, see the [transport receiver](../transport-iat/README.md).

```sh
python3 -IB tools/live-sample/sample.py rtsp --connect --monitor --seconds 15 --max-mib 32 --output latest.ts
```

- `--seconds` and `--max-mib` now control the rolling clip. The helper drops older packets as new ones arrive and writes one verified file on stop. It keeps the latest quarter-second arrival buckets that fit the window. Bursts can carry more media than the selected duration. The helper can trim whole packets from the beginning and check again. A window with too little playable media can still fail verification.
- Each `live-monitor/1` JSON line reports elapsed time in milliseconds, total TS packets, distinct non-null PIDs, continuity and transport errors, retained bytes and the latest TS delivery rate in bits per second. Expect a line about once a second, plus a start and stop update. HLS often arrives in bursts. A zero reading between segments is normal. `network_iat` stays null. Read stdout continuously and replace the previous update to keep memory bounded.
- RTSP and SRT keep a single connection. HLS starts with the newest segment and polls the playlist, following media sequence numbers without replaying overlaps. Each segment must fit the byte limit. Gaps and sequence rollbacks stop monitoring. An HLS end marker or normal end of finite RTSP finishes the clip.
- Monitor mode keeps protocol read timeouts and stops a stuck worker after 8 seconds without payload, or 65 seconds for HLS. `--retry-once` permits a fresh connection only before the first payload. An interrupted feed can end the session without a saved clip. The first SRT session's timeout can still yield a verified tail.

A supervising app can use `--monitor --stop-on-eof`. Write the endpoint and a newline, keep stdin open while monitoring and close it to request a save. SIGTERM also requests a save. Wait for the final `live-sample/1` line and a successful exit before opening the clip. Its counts describe the saved clip. The progress counters cover the full session.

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

Run `python3 -IB tools/live-sample/test_sample.py -v` for generated loopback HLS and RTSP fixtures, live statistics, rolling retention, graceful stops, byte identity, reconnects, timeouts, overload, duration and size checks, destination protection and rejected inputs. These tests do not exercise an SRT peer.

## HLS worker segment evidence for a local integrator

The opt-in interface is the internal `receive()` worker, not the clip-saving CLI. Start the same isolated Python worker used by `worker()` in `sample.py`, with arguments `hls`, seconds, byte cap, optional `--monitor`, and `--segment-fd N` (in that order). In Swift, use `posix_spawn` file actions to map a private anonymous pipe's write end to descriptor N (N >= 3); map stdout to a separate private pipe. Send the validated endpoint on stdin exactly as `worker()` does, without a newline, then close stdin. Never put the endpoint in arguments or a receipt. Drain both output pipes concurrently and close the unused ends. This interface makes no additional requests. It accepts TS only; fMP4, including `EXT-X-MAP`, fails with worker status 4 before fetching its media.

Each newline-delimited ASCII JSON `hls-segment/1` record contains `offset` and `length` in bytes relative to this worker's stdout, `duration` as the exact decimal EXTINF string, `sequence` as the HLS media sequence number, `discontinuity` as a boolean marking a tag immediately before this segment, and `discontinuity_sequence` as the playlist's discontinuity sequence plus preceding discontinuities including this segment's tag. An absent sequence base is zero. No URL, segment name or credential is included. A record is emitted only after all its bytes have been written to stdout. The reader must wait for both the record and its full byte range before using it. These are worker output offsets, not offsets in a saved or trimmed monitor clip; they do not imply TS validation or FFprobe success.

The worker keeps no receipt history: each record is at most 512 bytes and is written atomically to the bounded pipe. If the receipt pipe is full or closed, the worker stops with status 8; output may have an unrecorded final segment. A stalled output pipe stops the worker with status 13 after at most three seconds per segment; an incomplete final output segment has no record. Retain only complete recorded ranges; treat a nonzero exit or missing record as an incomplete session. The integrator must bound its own receipt and media retention, evicting whole records and corresponding bytes together, and must continuously drain both pipes. Never silently bridge worker restarts. Ordinary CLI behavior remains unchanged; discontinuity tags are accepted only with this opt-in worker interface.

Run `python3 -IB tools/live-sample/test_segment_receipts.py -v` for generated, in-process changing-playlist, fMP4 refusal and backpressure checks.
