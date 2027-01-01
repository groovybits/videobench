# Sample one MPEG transport stream

## Send a test stream

The two built-in signals are five seconds long. SPTS carries program 101. MPTS carries 101 and 202. Each datagram carries up to seven original 188-byte packets, paced evenly. RTP uses payload type 33. The test measures arrivals at the receiver. Its pace does not reproduce a broadcast network.

* **Mac** · Open **File → Live Tuner…** (⌘L). Choose UDP or RTP, select SPTS or MPTS and press **Send & capture**. Leave the address at `127.0.0.1:5000` to stay on this Mac. For multicast, enter a group such as `239.255.41.17:5000` and an interface. The loopback interface uses TTL 0. A LAN test asks for confirmation and uses TTL 1.
* **Local container** · Open **Test Tapes**, choose SPTS or MPTS, expand **Send a test stream**, choose a transport and press **Send & capture**. The server starts the receiver first and sends only inside the container. The player opens the actual recording in A with the timing graph and leaves B in place. The pairing uses the SHA-256 of the captured bytes. With a source checkout, build the receiver below and run `python3 tools/serve.py --transport-iat /absolute/path/to/transport-iat` from the repository root.
* **Hosted page** · A browser tab cannot send raw UDP. The same panel offers **Save Python sender** with the selected example included. Start a receiver on the indicated address, then run the displayed command in the download folder using Python 3.8 or later. Unicast stays on loopback. For a permitted LAN multicast test, supply your local IPv4 address with `--interface`, an optional administratively scoped `--group` and `--port`. The destination must be in 239.0.0.0/8. Use only a network and group you control.

A full SPTS run receives 323 datagrams containing 2,261 packets. MPTS receives 608 containing 4,254 packets. The first arrival has no previous interval. Compare the counts and inspect the timing graph. A local test does not establish what arrived at another device.

Build the standalone Rust receiver from this directory. It listens on a single IPv4 UDP destination you specify. It uses ordinary sockets with no interface scanning, forwarding, capture drivers or elevated privileges. Use only a stream and network you are authorized to receive.

```sh
tmp=$(mktemp -d)
rustc --edition=2021 -O main.rs -o "$tmp/transport-iat"
"$tmp/transport-iat" --listen 127.0.0.1:5000 --mode udp --seconds 5
"$tmp/transport-iat" --listen 127.0.0.1:5000 --mode udp --seconds 5 --progress yes
"$tmp/transport-iat" --listen 127.0.0.1:5000 --mode rtp --pid 256 --sample example.ts > example.iat.json
```

The examples expect an existing sender on the local machine. Use a specific local IPv4 address and port 1024–65535. For multicast, use the group address in `--listen GROUP:PORT` and select the local address with `--interface LOCAL_IPV4`. Wildcard binds and hostnames are rejected. Pin the sender with `--source IPv4:PORT` or the first valid sender wins. RTP also locks to its first valid SSRC. Use RTP v2 with static MPEG-TS payload type 33.

The timed receiver stops at 5 seconds by default (`--seconds 1` through `--seconds 30`), 100,000 datagrams or the 128 MiB input budget, whichever comes first. The receive timeout allows up to 100 ms for an idle socket to return. By default only a JSON summary is emitted. With `--sample new.ts`, it also buffers up to 32 MiB and stops before splitting a datagram. After reception it creates a new local file if any TS data was accepted. Existing files are never replaced.

Open the saved file with **Choose file** in VideoBench and inspect **MPEG-TS**. The receiver preserves accepted 188-byte packets in arrival order, removing RTP headers and padding only. It checks framing, header and adaptation field lengths. It cannot guarantee that a short recording contains a program table, keyframe or playable codec. The original transport data may contain private metadata.

## Monitor continuously

```sh
"$tmp/transport-iat" --listen 127.0.0.1:5000 --mode udp --monitor yes --progress yes --sample latest.ts
```

Press Return or close stdin to stop. Each session uses one socket and keeps the same sender, RTP SSRC and continuity baselines. Continuous mode requires progress and excludes `--seconds`. It has no elapsed-time, cumulative byte or packet stop. A rolling sample keeps the most recent whole datagrams fitting in 32 MiB. The sample file appears only at Stop. Omit `--sample` to monitor without a rolling buffer.

### Record the whole received take

Choose new names on a local volume with hard-link support. Check free space before starting. This example records every accepted TS payload to disk in arrival order while keeping the latest 32 MiB separately.

```sh
"$tmp/transport-iat" --listen 127.0.0.1:5000 --mode rtp --monitor yes --progress yes --record take.ts --sample latest.ts
```

Press Return or close stdin to stop. While recording, `take.ts.partial` grows and each snapshot shows `recording.complete_bytes` and `recording.datagrams`. The final `recording.state` is `saved` only after the file is closed and the new name is created. No accepted data gives `empty`. If writing fails, the monitor can continue. A `partial` result means the recording is incomplete. Keep any partial file separately. Only complete datagrams count, even if part of the last write reached disk. Recording holds back 72 MiB on the selected volume, including room for the sample. The helper checks the chosen directory with `/bin/df -Pk .` before recording and about once per second, accounting for whole datagrams between readings. Concurrent writers and filesystem allocation can still cause I/O errors. If space runs low or becomes unmeasurable, recording finishes early while the monitor continues. Check `recording.early_finish` for `reserve` or `capacity_unknown`. A `saved` result with either reason contains only the recorded prefix. Press Return to finish monitoring. The monitor totals and latest sample can include later data. A slow disk can affect arrivals. Check error and gap counters separately. The receiver cannot observe kernel drops.

In **MPEG-TS**, choose **Scan B** and open `take.ts` after a successful Stop. Choose the desired program and check its sound before encoding. Use the sample only for the recent interval. Do not pair the rolling timing graph with the full file.

Each `transport-monitor/1` JSON line contains session totals and histogram plus up to 120 recent 250 ms bins. `timeline.start_ms` gives the first bin’s offset from the session start. Idle periods scroll through the graph. `sample_bytes` counts only retained bytes. The last line reports `stop: "stopped"`. Consume the progress output as it arrives. Redirecting every update to a file will grow that file. A monitor report cannot verify a rolling clip against session-wide totals. For an importable IAT sidecar use a timed recording.

## Follow one PID

Add `--pid 256` to a UDP or RTP command to measure PID 256. Choose any one decimal PID from 0 through 8191. This works during timed captures and continuous monitoring. The receiver keeps the full multiplex in any recording.

`timeline.pid` identifies the selection. Each complete 250 ms bin has a `rates` object in bits per second.

| Field | Bytes counted |
| --- | --- |
| `mux_bps` | Every accepted 188-byte packet, including tables and null packets |
| `pid_bps` | Full packets on the selected PID |
| `payload_bps` | Bytes on that PID after the TS header and any adaptation field, including any PES headers |

These rates describe traffic received at the socket. They exclude RTP framing and count repeated and error-flagged packets as received. An adaptation-only packet contributes 188 packet bytes and zero payload bytes. If no selected packets arrive during a complete window, both PID rates are zero. A partial window has `"rates":null`. Without `--pid` the receiver omits both the selection and the rates. Leave missing readings blank.

## Read the timed report

Exit 0 means at least one accepted datagram, 2 means none, and 1 signals a configuration or I/O error. The JSON summary excludes endpoints, file paths and payload bytes.

- `received` counts accepted, invalid, filtered and sample-limit drops. `socket_drops` is null because this portable socket API does not expose a kernel drop counter.
- `rtp.gap_slots` counts positions skipped by forward 16-bit sequence steps. A late arrival can fill such a gap, so this is not confirmed loss. `late_or_duplicate` counts repeated or backward steps. Plain UDP provides no sequence numbers.
- `continuity_errors` counts unexpected TS counters per non-null PID. Payload increments the counter, adaptation-only packets retain it, and one identical payload repeat counts separately. A transport error or explicit discontinuity resets that PID’s baseline.
- `iat` measures elapsed time between accepted datagrams using a monotonic clock immediately after socket reads. Nanoseconds are the unit. Socket buffering and scheduling affect the observed spacing. This is neither hardware arrival timing nor RTP jitter. Missing intervals have null statistics.
- `iat.histogram` describes the whole capture so far. Each entry in `counts` covers intervals above the preceding limit through the corresponding inclusive `upper_ns` value. The first count is exactly zero spacing. The final count covers intervals longer than 100 ms. The counts sum to `iat.intervals`. Reports without this field have no distribution. Never estimate it from timeline averages.

## Inspect the arrival timeline

In **MPEG-TS → Network timing · IAT** in VideoBench, choose **Open IAT report**. Use a receiver summary or the last snapshot of a JSON Lines progress file. The final JSON report adds `timeline.window_ms` (250) and `timeline.bins`. Read rows in order from the start of the capture. For example, row 0 covers the first quarter second. Row 1 starts at 250 ms. A 30-second run needs at most 120 rows. The last row may be partial when an input limit stops the run.

For a timed report with `--pid`, move the slider or use the arrow keys. A window starts on the monotonic socket clock relative to capture start. The packet at 250 ms belongs to the second window only. Multiply the packet count by 188 bytes, 8 bits and 4 windows per second for the packet rate. For payload, multiply just the payload bytes by 32. The readout gives the total multiplex rate, the full packet rate for that PID and the payload rate for that PID in bits per second. A complete quiet window reads zero. A partial window shows **Rates unavailable**. Reports saved without a PID keep the timing display. Continuous monitor snapshots use a separate format.

To link timing to packets, save the sample and the final report from the same run. The last command above writes `example.ts` and `example.iat.json`. On the Mac app use **Save TS** and **Save IAT…** after a UDP or RTP capture. Scan the unmodified recording in **MPEG-TS** and open its IAT report.

With `--sample`, the receiver can add `sample_sha256` to the final report by hashing exactly the accepted TS bytes. This uses `/usr/bin/shasum` on macOS or `/usr/bin/sha256sum` elsewhere. If the utility is unavailable, timing remains usable independently. VideoBench shows **Recording verified** only when the fingerprint and packet count match a complete recording of 188-byte packets. Select a packet section or follow a finding to see which 250 ms receiver window contains the packet. The chart shows the peak interval in that window. A specific packet's arrival time cannot be inferred from the peak.

Each row counts accepted `datagrams` and `ts_packets`. Each interval belongs to the row of its second datagram, including the first arrival after a pause. When `intervals` is zero, `min_ns`, `mean_ns` and `max_ns` are null. Leave that part of the graph blank. An observed interval of zero is a real value. The first datagram contributes to traffic counts even though it has no preceding interval.

Inspect `transport_errors`, `continuity_errors` and `rtp_gap_slots` separately. Raw UDP has no RTP sequence numbers, so `rtp_gap_slots` is null. To locate a window in the saved sample, sum the packet counts of all earlier windows and multiply by 188 for the byte offset. A pause alone cannot establish whether packets were lost.

By default the CLI emits one report when sampling ends. Add `--progress yes` to read one JSON object per line as the capture runs. Each intermediate line has `"stop":"progress"` and replaces the previous graph. All counts are cumulative, and the latest row may still be filling. Updates are at least 250 ms apart. They include quiet windows even if no valid packets arrive. A slow reader can miss intermediate snapshots, with at most one queued for writing. Read stdout continuously until EOF.

The final line gives the stop reason (`deadline`, `input-limit` or `sample-limit`). For a saved recording, wait for that line and a successful exit before opening the file. During monitoring, `sample_bytes` only describes what is buffered. Configuration and I/O failures can interrupt the stream without a final line.

## Reuse the offline counter

The standalone library accepts timestamps only and does not open any sockets.

Keep one `DatagramIat` per flow and clock source. Call `observe(Some(ns))` once per datagram in capture order. An equal timestamp yields a measured zero. An initial timestamp, a missing timestamp (`observe(None)`) or a clock rollback yields no interval. Call `discontinuity()` after a known capture break. A long observed interval alone does not prove packet loss.

Use `window()` for the current totals and `take_window()` to start a fresh reporting period. The interval spanning that boundary belongs to the second period. A plain TS recording lacks datagram arrival times. Leave IAT unavailable when only PCR, PTS or file read times exist.

## Adapter boundary

In [rsprobe's pcap loop](https://github.com/groovybits/rscap/blob/67ea2eb2826b3ad0585148c8466a62562f551fe4/src/bin/probe.rs#L866-L883), preserve the original capture time before the conversion to milliseconds. [BoxCodec](https://github.com/groovybits/rscap/blob/67ea2eb2826b3ad0585148c8466a62562f551fe4/src/bin/probe.rs#L201-L211) interprets the fractional timestamp as microseconds. Keep that precision label even after converting the units to nanoseconds. Select the flow and count its arrival before [splitting a datagram into TS packets](https://github.com/groovybits/rscap/blob/67ea2eb2826b3ad0585148c8466a62562f551fe4/src/stream_data.rs#L1755-L1805). The current CLI uses socket receive times independently of rsprobe.

## Checks

The Rust tests use generated bytes and timestamps offline. The optional Python check requires FFmpeg with libx264 and sends a generated stream over IPv4 loopback only.

```sh
tmp=$(mktemp -d)
rustc --edition=2021 --test -D warnings main.rs -o "$tmp/iat-test"
"$tmp/iat-test"
rustc --edition=2021 -O main.rs -o "$tmp/transport-iat"
python3 -IB loopback.py "$tmp/transport-iat"
# On systems with IPv4 multicast on loopback
python3 -IB multicast.py "$tmp/transport-iat"
```
