// SPDX-License-Identifier: LGPL-2.1-or-later
//! One bounded socket, one TS flow. No packet capture, discovery or forwarding.
#![forbid(unsafe_code)]
#[path = "lib.rs"]
pub mod iat;
mod take;
use iat::{DatagramIat, IatWindow};
use std::collections::VecDeque;
use std::fs::OpenOptions;
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender, TrySendError};
use std::sync::Arc;
use std::time::{Duration, Instant};

const HELP: &str = "transport-iat --listen IPv4:PORT --mode udp|rtp [--interface IPv4] [--source IPv4:PORT] [--pid 0..8191] [--seconds 1..30 | --monitor yes] [--sample new.ts] [--record take.ts] [--progress yes]\nUse a specific local address or a multicast group with a specific local interface. RTP expects MPEG-TS payload type 33. Use --pid for 250 ms mux, PID packet and TS payload rates. Default 5 seconds. Monitoring requires --progress yes. Use --record with monitoring to write all accepted TS payloads to a new file. --sample keeps the latest 32 MiB separately. Press Return or close stdin to stop.";
const TS: usize = 188;
const MAX_SECONDS: u64 = 30;
const WINDOW_MS: u64 = 250;
const WINDOW_NS: u64 = WINDOW_MS * 1_000_000;
const MAX_SAMPLE: usize = 32 * 1024 * 1024;
const MAX_INPUT: usize = 128 * 1024 * 1024;
const MAX_DATAGRAMS: u64 = 100_000;
type Result<T> = std::result::Result<T, &'static str>;

struct Config {
    listen: SocketAddrV4,
    interface: Option<Ipv4Addr>,
    source: Option<SocketAddrV4>,
    pid: Option<usize>,
    rtp: bool,
    duration: Duration,
    sample: Option<PathBuf>,
    record: Option<PathBuf>,
    progress: bool,
    monitor: bool,
}

fn host(ip: &Ipv4Addr) -> bool {
    !ip.is_unspecified() && !ip.is_multicast() && !ip.is_broadcast()
}

fn parse(args: &[String]) -> Result<Config> {
    let mut opts = std::collections::BTreeMap::new();
    for pair in args.chunks(2) {
        if pair.len() != 2 || opts.insert(pair[0].as_str(), pair[1].as_str()).is_some() {
            return Err(HELP);
        }
    }
    let listen: SocketAddrV4 = opts
        .remove("--listen")
        .ok_or(HELP)?
        .parse()
        .map_err(|_| HELP)?;
    let rtp = match opts.remove("--mode") {
        Some("udp") => false,
        Some("rtp") => true,
        _ => return Err(HELP),
    };
    let interface: Option<Ipv4Addr> = opts
        .remove("--interface")
        .map(str::parse)
        .transpose()
        .map_err(|_| HELP)?;
    let source: Option<SocketAddrV4> = opts
        .remove("--source")
        .map(str::parse)
        .transpose()
        .map_err(|_| HELP)?;
    let pid = opts
        .remove("--pid")
        .map(str::parse::<usize>)
        .transpose()
        .map_err(|_| HELP)?;
    let monitor = match opts.remove("--monitor") {
        None => false,
        Some("yes") if !opts.contains_key("--seconds") => true,
        _ => return Err(HELP),
    };
    let seconds = opts
        .remove("--seconds")
        .unwrap_or("5")
        .parse()
        .map_err(|_| HELP)?;
    let sample = opts.remove("--sample").map(PathBuf::from);
    let record = opts.remove("--record").map(PathBuf::from);
    let progress = match opts.remove("--progress") {
        None => false,
        Some("yes") => true,
        _ => return Err(HELP),
    };
    if !opts.is_empty()
        || pid.is_some_and(|id| id > 8191)
        || (monitor && !progress)
        || (record.is_some() && !monitor)
        || !(1..=MAX_SECONDS).contains(&seconds)
        || listen.port() < 1024
        || (!host(listen.ip()) && !listen.ip().is_multicast())
        || listen.ip().is_multicast() != interface.is_some()
        || interface.is_some_and(|v| !host(&v))
        || source.is_some_and(|v| !host(v.ip()) || v.port() == 0)
    {
        return Err(HELP);
    }
    for p in sample.iter().chain(record.iter()) {
        if p.extension().and_then(|s| s.to_str()) != Some("ts")
            || !matches!(p.symlink_metadata(), Err(e) if e.kind()==ErrorKind::NotFound)
        {
            return Err("Choose an unused .ts filename.");
        }
    }
    if let (Some(sample), Some(record)) = (&sample, &record) {
        let resolve = |p: &Path| -> Result<PathBuf> {
            let folder = p.parent().filter(|x| !x.as_os_str().is_empty()).unwrap_or(Path::new("."));
            Ok(folder.canonicalize().map_err(|_| "Choose an existing local folder.")?
                .join(p.file_name().ok_or(HELP)?))
        };
        if resolve(sample)? == resolve(record)? {
            return Err("Choose separate names for the sample and recording.");
        }
    }
    Ok(Config {
        listen,
        interface,
        source,
        pid,
        rtp,
        duration: Duration::from_secs(if monitor { MAX_SECONDS } else { seconds }),
        sample,
        record,
        progress,
        monitor,
    })
}

// Check fixed packet boundaries, header and adaptation-field lengths before
// counting or saving any part of a datagram. This is not a decoder or PSI check.
fn valid_ts(data: &[u8]) -> bool {
    !data.is_empty()
        && data.len() % TS == 0
        && data.chunks_exact(TS).all(|p| {
            if p[0] != 0x47 {
                return false;
            }
            let n = p[4] as usize;
            match (p[3] >> 4) & 3 {
                1 => return true,
                2 if n == 183 => (),
                3 if n <= 182 => (),
                _ => return false,
            }
            if n == 0 {
                return true;
            }
            let mut pos = 6;
            let end = 5 + n;
            for (mask, size) in [(16, 6), (8, 6), (4, 1), (2, 0), (1, 0)] {
                if p[5] & mask != 0 {
                    if pos >= end {
                        return false;
                    }
                    pos += if size == 0 { 1 + p[pos] as usize } else { size };
                    if pos > end {
                        return false;
                    }
                }
            }
            true
        })
}

fn rtp_payload(data: &[u8]) -> Option<(u32, u16, &[u8])> {
    if data.len() < 12 || data[0] >> 6 != 2 || data[1] & 127 != 33 {
        return None;
    }
    let seq = u16::from_be_bytes([data[2], data[3]]);
    let ssrc = u32::from_be_bytes(data[8..12].try_into().ok()?);
    let mut start = 12 + 4 * (data[0] & 15) as usize;
    if data[0] & 16 != 0 {
        let ext = data.get(start..start + 4)?;
        start += 4 + 4 * usize::from(u16::from_be_bytes([ext[2], ext[3]]));
    }
    let mut end = data.len();
    if data[0] & 32 != 0 {
        let n = *data.last()? as usize;
        if n == 0 {
            return None;
        }
        end = end.checked_sub(n)?;
    }
    Some((ssrc, seq, data.get(start..end)?))
}

// Inclusive upper edges, with one extra counter for the unbounded tail.
// Zero is a measured tie. A missing interval never enters the distribution.
const IAT_UPPER_NS: [u64; 11] = [
    0,
    100_000,
    250_000,
    500_000,
    1_000_000,
    2_000_000,
    5_000_000,
    10_000_000,
    20_000_000,
    50_000_000,
    100_000_000,
];

#[derive(Default)]
struct Stats {
    iat: DatagramIat,
    histogram: [u64; IAT_UPPER_NS.len() + 1],
    received: u64,
    invalid: u64,
    filtered: u64,
    dropped: u64,
    rtp_gaps: u64,
    late_or_duplicate: u64,
    packets: u64,
    tei: u64,
    cc_errors: u64,
    resets: u64,
    duplicates: u64,
}

// The socket clock starts at zero. One fixed row per quarter second makes
// a quiet period visible without keeping addresses, payloads or event logs.
#[derive(Default, Clone)]
struct ArrivalBin {
    iat: IatWindow,
    ts_packets: u64,
    pid_packets: u64,
    pid_payload_bytes: u64,
    continuity_errors: u64,
    transport_errors: u64,
    rtp_gap_slots: u64,
}

fn optional(n: Option<u64>) -> String {
    n.map_or_else(|| "null".to_owned(), |x| x.to_string())
}

fn mean(w: &IatWindow) -> String {
    w.mean_ns()
        .map_or_else(|| "null".to_owned(), |n| n.to_string())
}

impl ArrivalBin {
    fn json(&self, rtp: bool, show_pid: bool, complete: bool) -> String {
        let w = &self.iat;
        // Only a full receive window measures a rate. Complete silent
        // windows count zero accepted bytes, even without an IAT reading.
        let rates = if !show_pid {
            String::new()
        } else if !complete {
            r#","rates":null"#.into()
        } else {
            let bps = |bytes: u64| bytes * 8 * 1000 / WINDOW_MS;
            format!(
                r#","rates":{{"mux_bps":{},"pid_bps":{},"payload_bps":{}}}"#,
                bps(self.ts_packets * TS as u64),
                bps(self.pid_packets * TS as u64),
                bps(self.pid_payload_bytes)
            )
        };
        format!(
            concat!(
                r#"{{"datagrams":{},"intervals":{},"min_ns":{},"mean_ns":{},"max_ns":{},"#,
                r#""ts_packets":{},"continuity_errors":{},"transport_errors":{},"rtp_gap_slots":{}{}}}"#
            ),
            w.datagrams,
            w.intervals,
            optional(w.min_ns),
            mean(w),
            optional(w.max_ns),
            self.ts_packets,
            self.continuity_errors,
            self.transport_errors,
            optional(rtp.then_some(self.rtp_gap_slots)),
            rates
        )
    }
}

struct Flow {
    recording: Option<take::Sink>,
    bins: Vec<ArrivalBin>,
    first_bin: u64,
    monitor: bool,
    peer: Option<SocketAddrV4>,
    pid: Option<usize>,
    rtp: bool,
    stream: Option<(u32, u16)>,
    previous: Vec<Option<([u8; TS], bool)>>,
    bytes: Option<VecDeque<u8>>,
    lengths: VecDeque<u16>,
    stats: Stats,
}

impl Flow {
    fn new(config: &Config) -> Self {
        Self {
            recording: None,
            bins: vec![
                ArrivalBin::default();
                config.duration.as_millis().div_ceil(WINDOW_MS as u128) as usize
            ],
            first_bin: 0,
            monitor: config.monitor,
            peer: config.source,
            pid: config.pid,
            rtp: config.rtp,
            stream: None,
            previous: vec![None; 8192],
            bytes: config
                .sample
                .as_ref()
                .map(|_| VecDeque::with_capacity(MAX_SAMPLE)),
            lengths: VecDeque::new(),
            stats: Stats::default(),
        }
    }

    // Session counters, sender selection, continuity and RTP sequence state
    // survive eviction. A long pause clears at most one graph of stale bins.
    fn advance(&mut self, index: u64) {
        if !self.monitor {
            return;
        }
        let length = self.bins.len();
        let first = (index + 1).saturating_sub(length as u64);
        if first > self.first_bin {
            let discard = (first - self.first_bin).min(length as u64) as usize;
            self.bins.rotate_left(discard);
            self.bins[length - discard..].fill(ArrivalBin::default());
            self.first_bin = first;
        }
    }

    // False ends a timed capture before a datagram would exceed the sample cap.
    fn receive(&mut self, peer: SocketAddrV4, data: &[u8], ns: u64) -> bool {
        let index = ns / WINDOW_NS;
        self.advance(index);
        let s = &mut self.stats;
        s.received += 1;
        if self.peer.is_some_and(|x| x != peer) {
            s.filtered += 1;
            return true;
        }
        let rtp = if self.rtp {
            let Some((ssrc, seq, payload)) = rtp_payload(data) else {
                s.invalid += 1;
                return true;
            };
            if self.stream.is_some_and(|(id, _)| id != ssrc) {
                s.filtered += 1;
                return true;
            }
            Some((ssrc, seq, payload))
        } else {
            None
        };
        let ts = rtp.map_or(data, |(_, _, payload)| payload);
        if !valid_ts(ts) {
            s.invalid += 1;
            return true;
        }
        if let Some(sink) = &mut self.recording {
            sink.append(ts);
        }
        if let Some(bytes) = &mut self.bytes {
            if self.monitor {
                // At most MAX_SAMPLE / TS entries. A UDP payload fits in u16.
                while bytes.len() + ts.len() > MAX_SAMPLE {
                    let n = self.lengths.pop_front().unwrap();
                    bytes.drain(..usize::from(n));
                }
                self.lengths.push_back(ts.len() as u16);
            } else if bytes.len() + ts.len() > MAX_SAMPLE {
                s.dropped += 1;
                return false;
            }
            bytes.extend(ts.iter().copied());
        }
        self.peer = Some(peer);
        // Give a crossing interval to the second datagram, even after
        // several empty bins. Never reset or drain the whole-flow counter.
        let delta = s.iat.observe(Some(ns));
        if let Some(interval) = delta {
            let bucket = IAT_UPPER_NS.partition_point(|&upper| upper < interval);
            s.histogram[bucket] += 1;
        }
        let before = (s.cc_errors, s.tei, s.rtp_gaps);
        if let Some((id, seq, _)) = rtp {
            // Track forward gaps modulo 2^16. A late packet never moves
            // the high-water mark backwards or rewrites the sample.
            let step = self.stream.map_or(1, |(_, prev)| seq.wrapping_sub(prev));
            if (1..32768).contains(&step) {
                s.rtp_gaps += u64::from(step - 1);
                self.stream = Some((id, seq));
            } else {
                s.late_or_duplicate += 1;
            }
        }
        let mut pid_packets = 0;
        let mut pid_payload_bytes = 0;
        for p in ts.chunks_exact(TS) {
            s.packets += 1;
            let pid = usize::from(u16::from_be_bytes([p[1], p[2]]) & 8191);
            // Count traffic as received, including repeats, TEI and null
            // packets. valid_ts already checked the adaptation field bounds.
            if self.pid == Some(pid) {
                pid_packets += 1;
                let adaptation = if p[3] & 32 != 0 { 1 + p[4] as usize } else { 0 };
                pid_payload_bytes += (TS - 4 - adaptation) as u64;
            }
            let last = &mut self.previous[pid];
            if p[1] & 128 != 0 {
                s.tei += 1;
                *last = None;
                continue;
            }
            if pid == 8191 {
                continue;
            }
            let payload = p[3] & 16 != 0;
            if p[3] & 32 != 0 && p[4] != 0 && p[5] & 128 != 0 {
                s.resets += 1;
                *last = None;
            }
            if let Some((prior, repeated)) = last {
                if payload && prior.as_slice() == p && !*repeated {
                    *repeated = true;
                    s.duplicates += 1;
                    continue;
                }
                let expected = ((prior[3] & 15) + u8::from(payload)) & 15;
                if p[3] & 15 != expected {
                    s.cc_errors += 1;
                }
            }
            *last = Some((p.try_into().unwrap(), false));
        }
        if let Some(bin) = self.bins.get_mut((index - self.first_bin) as usize) {
            bin.iat.datagrams += 1;
            if let Some(interval) = delta {
                bin.iat.record_interval(interval);
            }
            bin.ts_packets += (ts.len() / TS) as u64;
            bin.pid_packets += pid_packets;
            bin.pid_payload_bytes += pid_payload_bytes;
            bin.continuity_errors += s.cc_errors - before.0;
            bin.transport_errors += s.tei - before.1;
            bin.rtp_gap_slots += s.rtp_gaps - before.2;
        }
        true
    }

    fn report(&mut self, reason: &str, elapsed: Duration) -> String {
        let count = elapsed.as_nanos().div_ceil(WINDOW_NS as u128) as u64;
        self.advance(count.saturating_sub(1));
        let s = &self.stats;
        let w = s.iat.window();
        // recv_from may time out just past the deadline. Clamp to the
        // configured duration, or trim the tail on a byte or count stop.
        let used = count.saturating_sub(self.first_bin).min(self.bins.len() as u64) as usize;
        // A coarse clock may return the very same time for the last
        // receive and the stop. Keep a packet right on a bin boundary.
        let occupied = self
            .bins
            .iter()
            .rposition(|b| b.iat.datagrams != 0)
            .map_or(0, |i| i + 1);
        let bins = self.bins[..used.max(occupied)]
            .iter()
            .enumerate()
            .map(|(i, b)| {
                let end_ms = (self.first_bin + i as u64 + 1) * WINDOW_MS;
                let complete = u128::from(end_ms) <= elapsed.as_millis();
                b.json(self.rtp, self.pid.is_some(), complete)
            })
            .collect::<Vec<_>>()
            .join(",");
        let mode = if self.rtp { "rtp" } else { "udp" };
        let rtp = if self.rtp {
            format!(
                r#"{{"gap_slots":{},"late_or_duplicate":{}}}"#,
                s.rtp_gaps, s.late_or_duplicate
            )
        } else {
            "null".into()
        };
        let (schema, origin) = if self.monitor {
            ("transport-monitor/1", format!(r#""start_ms":{},"#, self.first_bin * WINDOW_MS))
        } else {
            ("transport-iat/1", String::new())
        };
        let pid = self
            .pid
            .map_or_else(String::new, |id| format!(r#""pid":{id},"#));
        let recording = self.recording.as_ref().map(take::Sink::fragment).unwrap_or_default();
        format!(
            concat!(
                r#"{{"schema":"{}","mode":"{}","stop":"{}","elapsed_ms":{},"#,
                r#""received":{},"accepted":{},"invalid":{},"filtered":{},"sample_limit_drops":{},"socket_drops":null,"#,
                r#""rtp":{},"ts_packets":{},"transport_errors":{},"continuity_errors":{},"#,
                r#""discontinuities":{},"duplicates":{},"sample_bytes":{},"#,
                r#"{}"timeline":{{{}{}"window_ms":{},"bins":[{}]}}, "#,
                r#""iat":{{"clock":"socket-receive-monotonic","intervals":{},"equal_timestamps":{},"min_ns":{},"mean_ns":{},"max_ns":{},"#,
                r#""histogram":{{"upper_ns":{:?},"counts":{:?}}}}}}}"#
            ),
            schema,
            mode,
            reason,
            elapsed.as_millis(),
            s.received,
            w.datagrams,
            s.invalid,
            s.filtered,
            s.dropped,
            rtp,
            s.packets,
            s.tei,
            s.cc_errors,
            s.resets,
            s.duplicates,
            self.bytes.as_ref().map_or(0, VecDeque::len),
            recording,
            origin,
            pid,
            WINDOW_MS,
            bins,
            w.intervals,
            w.equal_timestamps,
            optional(w.min_ns),
            mean(&w),
            optional(w.max_ns),
            IAT_UPPER_NS,
            s.histogram
        )
    }
}

fn save(path: &Path, data: &[u8]) -> Result<()> {
    let mut open = OpenOptions::new();
    open.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        open.mode(0o600);
    }
    let mut file = open
        .open(path)
        .map_err(|_| "Cannot create sample. Choose a new local filename.")?;
    file.write_all(data)
        .and_then(|_| file.sync_all())
        .map_err(|_| "Write failed. Discard the incomplete sample.")
}

fn write_report(line: &str) -> Result<()> {
    let mut stdout = std::io::stdout().lock();
    writeln!(stdout, "{line}")
        .and_then(|_| stdout.flush())
        .map_err(|_| "Cannot write the arrival report.")
}

fn run(config: Config) -> Result<bool> {
    if !config.progress {
        return capture(config, None);
    }
    // A slow graph must not stall recv_from or create an unbounded backlog.
    // Skip an intermediate snapshot if the writer already has one waiting.
    let (tx, rx) = sync_channel::<String>(1);
    let writer = std::thread::spawn(move || {
        for line in rx {
            write_report(&line)?;
        }
        Ok(())
    });
    let result = capture(config, Some(tx));
    writer
        .join()
        .map_err(|_| "Arrival report writer stopped.")??;
    result
}

// Fingerprint the exact accepted bytes, never a pathname reopened after saving.
// The socket is already closed. A missing platform utility leaves a useful
// standalone timeline, but never a guessed association with a deck.
fn sample_id(bytes: &[u8]) -> Option<String> {
    use std::process::{Command, Stdio};
    let mut command = if cfg!(target_os = "macos") {
        let mut cmd = Command::new("/usr/bin/shasum");
        cmd.args(["-a", "256"]);
        cmd
    } else {
        Command::new("/usr/bin/sha256sum")
    };
    let mut child = command
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let sent = child.stdin.take()?.write_all(bytes);
    let output = child.wait_with_output().ok()?;
    sent.ok()?;
    let hex = std::str::from_utf8(&output.stdout).ok()?.split_whitespace().next()?;
    (output.status.success() && hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| hex.to_ascii_lowercase())
}

fn capture(config: Config, output: Option<SyncSender<String>>) -> Result<bool> {
    let socket =
        UdpSocket::bind(config.listen).map_err(|_| "Cannot bind the selected endpoint.")?;
    if let Some(interface) = config.interface {
        socket
            .join_multicast_v4(config.listen.ip(), &interface)
            .map_err(|_| "Cannot join this group on the selected interface.")?;
    }
    socket
        .set_read_timeout(Some(Duration::from_millis(100)))
        .map_err(|_| "Cannot set a receive deadline.")?;
    let mut flow = Flow::new(&config);
    if let Some(path) = &config.record {
        flow.recording = Some(take::Sink::begin(path)
            .map_err(|err| match err.kind() {
                ErrorKind::StorageFull => "Choose a volume with more than 72 MiB available.",
                ErrorKind::Unsupported => "Cannot verify free space in that folder.",
                _ => "Choose a new local recording with no existing .ts or .ts.partial file.",
            })?);
    }
    let mut buf = [0; 65535];
    let mut input = 0;
    let period = Duration::from_millis(WINDOW_MS);
    let mut next_update = period;
    let stopped = Arc::new(AtomicBool::new(false));
    if config.monitor {
        // EOF also covers the app going away while the socket is idle.
        let flag = Arc::clone(&stopped);
        std::thread::spawn(move || {
            let _ = std::io::stdin().read(&mut [0]);
            flag.store(true, Ordering::Relaxed);
        });
    }
    let start = Instant::now();
    let reason = loop {
        let elapsed = start.elapsed();
        if stopped.load(Ordering::Relaxed) {
            break "stopped";
        }
        if !config.monitor && elapsed >= config.duration {
            break "deadline";
        }
        if !config.monitor && (flow.stats.received >= MAX_DATAGRAMS || input > MAX_INPUT - buf.len()) {
            break "input-limit";
        }
        if let Some(tx) = &output {
            // The read timeout also advances the graph on a silent socket.
            if elapsed >= next_update {
                next_update = elapsed + period;
                if let Some(sink) = &mut flow.recording {
                    sink.refresh();
                }
                if let Err(TrySendError::Disconnected(_)) =
                    tx.try_send(flow.report("progress", elapsed))
                {
                    return Err("Arrival report reader disconnected.");
                }
            }
        }
        match socket.recv_from(&mut buf) {
            Ok((n, SocketAddr::V4(peer))) => {
                let elapsed = start.elapsed();
                if !config.monitor && elapsed >= config.duration {
                    break "deadline";
                }
                if !config.monitor {
                    input += n;
                }
                if !flow.receive(peer, &buf[..n], elapsed.as_nanos() as u64) {
                    break "sample-limit";
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                ) =>
            {
                ()
            }
            _ => return Err("Cannot receive the selected stream."),
        }
    };
    let elapsed = start.elapsed();
    drop(socket);
    let accepted = flow.stats.iat.window().datagrams > 0;
    let partial = flow.recording.as_mut().is_some_and(|sink| !sink.stop());
    let mut final_report = flow.report(reason, elapsed);
    if let (Some(path), Some(data)) = (&config.sample, &mut flow.bytes) {
        if accepted {
            let data = data.make_contiguous();
            save(path, data)?;
            if let Some(id) = (!config.monitor).then(|| sample_id(data)).flatten() {
                final_report.insert_str(1, &format!(r#""sample_sha256":"{id}","#));
            }
        }
    }
    if let Some(tx) = output {
        // Only the final report can wait for the writer, after socket close.
        tx.send(final_report)
            .map_err(|_| "Arrival report reader disconnected.")?;
    } else {
        write_report(&final_report)?;
    }
    if partial {
        return Err("Recording incomplete. Check the .ts.partial file and storage.");
    }
    Ok(accepted)
}

fn main() -> ExitCode {
    let Ok(args) = std::env::args_os()
        .skip(1)
        .map(|s| s.into_string())
        .collect::<std::result::Result<Vec<_>, _>>()
    else {
        eprintln!("Use UTF-8 filenames.");
        return ExitCode::FAILURE;
    };
    if args == ["--help"] {
        println!("{HELP}");
        return ExitCode::SUCCESS;
    }
    match parse(&args).and_then(run) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(2),
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests;
