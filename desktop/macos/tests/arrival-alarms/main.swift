// SPDX-License-Identifier: LGPL-2.1-or-later
// Compile with Sources/ArrivalReceiver.swift and Sources/ArrivalAlarms.swift.
// No helper process, recording, network or wall clock is involved.
import Foundation

func window(_ peakNS: Double? = nil, empty: Bool = false) -> ArrivalBin {
    ArrivalBin(datagrams: empty ? 0 : 1, intervals: peakNS == nil ? 0 : 1,
               min_ns: peakNS, mean_ns: peakNS, max_ns: peakNS, ts_packets: empty ? 0 : 1,
               continuity_errors: 0, transport_errors: 0, rtp_gap_slots: nil, rates: nil)
}

func snapshot(_ bins: [ArrivalBin], start: Int = 0, elapsed: Int? = nil,
              mode: String = "udp", final: Bool = false, pid: Int? = nil) -> ArrivalReport {
    let accepted = bins.reduce(0) { $0 + $1.datagrams }
    let iat = ArrivalIAT(clock: "socket-receive-monotonic", intervals: bins.reduce(0) { $0 + $1.intervals },
                         equal_timestamps: 0, min_ns: nil, mean_ns: nil, max_ns: nil, histogram: nil)
    return ArrivalReport(schema: "transport-monitor/1", mode: mode, stop: final ? "stopped" : "progress",
        elapsed_ms: elapsed ?? start + bins.count * 250, received: accepted, accepted: accepted, invalid: 0,
        filtered: 0, sample_limit_drops: 0, socket_drops: nil,
        rtp: mode == "rtp" ? ArrivalRTP(gap_slots: 0, late_or_duplicate: 0) : nil,
        ts_packets: accepted, transport_errors: 0, continuity_errors: 0, discontinuities: 0, duplicates: 0,
        sample_bytes: accepted * 188, timeline: ArrivalTimeline(window_ms: 250, start_ms: start, bins: bins, pid: pid), iat: iat)
}

let args = ["--listen", "127.0.0.1:5000", "--mode", "udp", "--pid"]
try MainActor.assumeIsolated {
    try ArrivalReceiver.validate(args + ["8191"])
    for bad in ["8192", "-1", "1.5", "32 33"] {
        precondition((try? ArrivalReceiver.validate(args + [bad])) == nil)
    }
}
let row = #"{"datagrams":1,"intervals":0,"ts_packets":1,"continuity_errors":0,"transport_errors":0,"rates":{"mux_bps":6016,"pid_bps":6016,"payload_bps":5888}}"#
let measured = try JSONDecoder().decode(ArrivalBin.self, from: Data(row.utf8))
let history = snapshot([measured, window(empty: true), measured], start: 30_000, elapsed: 30_749, pid: 32)
precondition(history.rates(at: 0)?.pid_bps == 6016 && history.rates(at: 0)?.payload_bps == 5888)
precondition(history.rates(at: 1) == nil && history.rates(at: 2) == nil && history.rates(at: 3) == nil)
precondition(snapshot([measured]).rates(at: 0) == nil)
print("PID selection, packet and payload rates, missing and partial windows passed")

let quiet = window(empty: true), normal = window(50_000_000), high = window(56_200_000)
for mode in ["udp", "rtp"] {
    var display = ArrivalDisplay()
    display.toggleFreeze()
    precondition(!display.frozen && display.visible == nil)
    let first = snapshot([measured] + Array(repeating: quiet, count: 119), mode: mode, pid: 32)
    display.update(first)
    display.toggleFreeze()
    var liveAlarms = ArrivalAlarms(limitMS: 50)
    for minute in 1...60 {
        let next = snapshot(Array(repeating: high, count: 120), start: minute * 60_000, mode: mode, pid: 32)
        display.update(next)
        liveAlarms.observe(display.latest!)
        precondition(display.frozen && display.visible?.graphOrigin == 0)
        precondition(display.visible?.rates(at: 0)?.pid_bps == 6016)
        precondition(display.latest?.graphOrigin == minute * 60_000 && display.latest?.accepted == 120)
    }
    precondition(liveAlarms.events.last?.kind == .peak)
    display.toggleFreeze()
    precondition(!display.frozen && display.visible?.graphOrigin == 3_600_000)
    display.toggleFreeze()
    display.update(snapshot([normal], start: 3_630_000, mode: mode, final: true))
    precondition(!display.frozen && !display.canFreeze && display.visible?.stop == "stopped")
    display.update(first)
    display.toggleFreeze()
    display.update(nil)
    precondition(!display.frozen && display.visible == nil)
    display.update(snapshot([normal], mode: mode))
    precondition(display.visible?.timeline.pid == nil)
    print("\(mode) · Frozen rates, live counters and alarms, resume, stop and reset passed")

    var alarms = ArrivalAlarms(limitMS: 50)
    let bins = [quiet, quiet, quiet, quiet, window(), normal, high, high,
                quiet, quiet, quiet, quiet, quiet, window(1_400_000_000), normal]
    // First accepted datagram, equality and a still-partial high window.
    alarms.observe(snapshot(Array(bins.prefix(7)), elapsed: 1_749, mode: mode))
    precondition(alarms.events.isEmpty)
    alarms.observe(snapshot(Array(bins.prefix(12)), elapsed: 2_999, mode: mode))
    precondition(alarms.events == [.init(endMS: 1_750, kind: .peak, peakNS: 56_200_000)])
    alarms.observe(snapshot(Array(bins[4...13]), start: 1_000, elapsed: 3_499, mode: mode))
    precondition(alarms.silent && alarms.events.count == 2)
    let final = snapshot(Array(bins.suffix(7)), start: 2_000, mode: mode, final: true)
    alarms.observe(final)
    alarms.observe(final)
    alarms.observe(snapshot(bins, mode: mode))
    precondition(!alarms.silent && !alarms.missedWindows)
    precondition(alarms.events == [
        .init(endMS: 1_750, kind: .peak, peakNS: 56_200_000),
        .init(endMS: 3_000, kind: .silence, peakNS: nil),
        .init(endMS: 3_500, kind: .resumed, peakNS: 1_400_000_000),
    ])
    print("\(mode) · 56.2 ms > 50 ms at 1.750 s · silence at 3.000 s · return at 3.500 s · three events")
}

var a = ArrivalAlarms(limitMS: 50), b = ArrivalAlarms(limitMS: 100)
let repeating = snapshot(Array(repeating: [normal, high], count: 60).flatMap { $0 })
a.observe(repeating)
b.observe(repeating)
precondition(a.events.count == ArrivalAlarms.capacity && a.events.last?.endMS == 30_000)
precondition(b.events.isEmpty)
a.observe(snapshot([quiet, quiet, quiet, quiet], start: 31_000))
precondition(a.missedWindows && !a.silent && a.events.last?.endMS == 30_000)
a = ArrivalAlarms(limitMS: 50)
a.observe(snapshot([quiet, quiet, quiet, quiet]))
precondition(a.events.isEmpty && !a.missedWindows && !a.silent)
print("Rearming, retention, separate limits, skipped windows and fresh capture passed")
