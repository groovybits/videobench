// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin

struct ArrivalRates: Decodable, Sendable {
    let mux_bps, pid_bps, payload_bps: Int
}

// Mirror the transport-iat/1 wire format. A null interval means there was
// no preceding arrival. Zero is a real measurement, including in a quiet bin.
struct ArrivalBin: Decodable, Sendable {
    let datagrams, intervals: Int
    let min_ns, mean_ns, max_ns: Double?
    let ts_packets, continuity_errors, transport_errors: Int
    let rtp_gap_slots: Int?
    let rates: ArrivalRates?
}

struct ArrivalTimeline: Decodable, Sendable {
    let window_ms: Int
    let start_ms: Int?
    let bins: [ArrivalBin]
    let pid: Int?
}

struct ArrivalHistogram: Decodable, Sendable {
    // Inclusive upper edges in ns. The last bucket has no upper bound.
    static let edges = [0, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000,
                        10_000_000, 20_000_000, 50_000_000, 100_000_000]
    let upper_ns, counts: [Int]

    func valid(intervals: Int, equal: Int) -> Bool {
        guard upper_ns == Self.edges, counts.count == Self.edges.count + 1,
              counts.first == equal, intervals >= 0 else { return false }
        // Subtract from the known count so malformed totals cannot overflow.
        var remaining = intervals
        for n in counts {
            guard n >= 0, n <= remaining else { return false }
            remaining -= n
        }
        return remaining == 0
    }
}

struct ArrivalIAT: Decodable, Sendable {
    let clock: String
    let intervals, equal_timestamps: Int
    let min_ns, mean_ns, max_ns: Double?
    let histogram: ArrivalHistogram?

    var valid: Bool {
        intervals >= 0 && equal_timestamps >= 0 && equal_timestamps <= intervals &&
            (histogram?.valid(intervals: intervals, equal: equal_timestamps) ?? true)
    }
}

struct ArrivalRTP: Decodable, Sendable {
    let gap_slots, late_or_duplicate: Int
}

struct TakeStatus: Decodable, Sendable {
    let state: String
    let complete_bytes, datagrams: Int
    let early_finish: String?

    var earlyMessage: String? {
        switch early_finish {
        case "reserve": return "Recording stopped to keep 72 MiB free."
        case "capacity_unknown": return "Recording stopped because available space could no longer be checked."
        default: return nil
        }
    }

    func matches(_ report: ArrivalReport) -> Bool {
        guard state == "saved", report.stop == "stopped", complete_bytes > 0,
              complete_bytes.isMultiple(of: 188), datagrams > 0,
              datagrams <= report.accepted, datagrams <= complete_bytes / 188,
              complete_bytes / 188 <= report.ts_packets else { return false }
        let later = report.accepted - datagrams
        let packets = report.ts_packets - complete_bytes / 188
        if early_finish == nil { return later == 0 && packets == 0 }
        guard earlyMessage != nil else { return false }
        // The monitor can outlive an early finish. Only complete TS payloads
        // from before that boundary belong to the closed recording.
        return later == 0 ? packets == 0 : packets >= later
    }
}

// Local user-selected destinations only. A completed file is never removed by
// a tuner lease. Recheck identity when the deferred WebKit picker is supplied.
final class WholeTake: Sendable {
    let url: URL
    private let original: stat

    let early: Bool
    // The packet-only reader needs the entire multiplex. Opening a program
    // separately only needs the selected playback tracks to fit.
    var canScanWholeFile: Bool { original.st_size <= 256 * 1024 * 1024 }

    private static func freeBytes(in folder: URL) throws -> Int64? {
        let attrs = try FileManager.default.attributesOfFileSystem(forPath: folder.path)
        return (attrs[.systemFreeSize] as? NSNumber)?.int64Value
    }

    nonisolated static func destinationFreeBytes(_ destination: URL) async -> Int64? {
        try? freeBytes(in: destination.deletingLastPathComponent())
    }

    static func validateDestination(_ url: URL) throws {
        let folder = url.deletingLastPathComponent()
        let partial = url.appendingPathExtension("partial")
        var info = stat()
        guard url.isFileURL, url.pathExtension == "ts",
              try folder.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true,
              lstat(url.path, &info) != 0, errno == ENOENT,
              lstat(partial.path, &info) != 0, errno == ENOENT
        else { throw ArrivalFailure("Choose a new local .ts name without an existing recording or partial file.") }
    }

    static func validateNew(_ url: URL, remaining: (URL) throws -> Int64? = freeBytes(in:)) throws {
        try validateDestination(url)
        guard let free = try? remaining(url.deletingLastPathComponent()) else {
            throw ArrivalFailure("Cannot check free space in that folder. Choose another local folder.")
        }
        guard free >= 72 * 1024 * 1024 + 188 else {
            throw ArrivalFailure("Choose a volume with more than 72 MiB free for recording.")
        }
    }

    convenience init?(_ url: URL, report: ArrivalReport) {
        guard let r = report.recording, r.matches(report) else { return nil }
        self.init(url, completeBytes: Int64(r.complete_bytes), early: r.early_finish != nil)
    }

    init?(_ url: URL, completeBytes: Int64, early: Bool) {
        var info = stat()
        guard completeBytes > 0, completeBytes.isMultiple(of: 188),
              lstat(url.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
              info.st_nlink == 1, info.st_size == completeBytes else { return nil }
        self.url = url
        self.early = early
        self.original = info
    }

    var current: Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && info.st_dev == original.st_dev &&
            info.st_ino == original.st_ino && info.st_size == original.st_size &&
            info.st_mtimespec.tv_sec == original.st_mtimespec.tv_sec &&
            info.st_mtimespec.tv_nsec == original.st_mtimespec.tv_nsec &&
            info.st_ctimespec.tv_sec == original.st_ctimespec.tv_sec &&
            info.st_ctimespec.tv_nsec == original.st_ctimespec.tv_nsec
    }
}

struct ArrivalReport: Decodable, Sendable {
    var recording: TakeStatus?
    let schema, mode, stop: String
    let elapsed_ms, received, accepted, invalid, filtered, sample_limit_drops: Int
    let socket_drops: Int?
    let rtp: ArrivalRTP?
    let ts_packets, transport_errors, continuity_errors, discontinuities, duplicates, sample_bytes: Int
    let timeline: ArrivalTimeline
    let iat: ArrivalIAT
    // Keep the validated final JSON verbatim, including null timing values.
    // Never pass a partial snapshot or a file location to the player.
    var timingJSON: String?
    var continuous: Bool { schema == "transport-monitor/1" }
    var graphOrigin: Int { timeline.start_ms ?? 0 }
    var elapsedInGraph: Int { elapsed_ms - graphOrigin }
    func rates(at index: Int) -> ArrivalRates? {
        guard timeline.pid != nil, timeline.bins.indices.contains(index),
              index < elapsedInGraph / timeline.window_ms else { return nil }
        return timeline.bins[index].rates
    }

    // Use up to four complete windows. Never extrapolate a partial bin.
    var bitrate: Double? {
        let bins = timeline.bins.prefix(elapsedInGraph / timeline.window_ms).suffix(4)
        guard !bins.isEmpty else { return nil }
        let packets = bins.reduce(0.0) { $0 + Double($1.ts_packets) }
        return packets * 188 * 8 * 1000 / Double(bins.count * timeline.window_ms)
    }
}

// Hold at most one receiver snapshot (120 windows). The current report
// continues to feed alarms, counters and recording controls.
struct ArrivalDisplay {
    private(set) var latest: ArrivalReport?
    private var held: ArrivalReport?
    var visible: ArrivalReport? { held ?? latest }
    var frozen: Bool { held != nil }
    var canFreeze: Bool { latest?.continuous == true && latest?.stop == "progress" }

    // Graph freeze must never freeze recording progress or session totals.
    func recordingSummary(selected: WholeTake?) -> String? {
        guard let report = latest, let take = report.recording else { return nil }
        let label: String
        switch (report.stop, take.state) {
        case ("progress", "writing"): label = "Recording"
        case ("progress", "saved"): label = "Saved part"
        case ("stopped", "saved"):
            if let selected, selected.current, take.matches(report) {
                label = selected.early ? "Saved part" : "Saved recording"
            } else {
                label = "Unverified recording"
            }
        case (_, "empty"): label = "No recording saved"
        default: label = "Incomplete recording"
        }
        let gaps = report.rtp.map { "RTP gap slots \($0.gap_slots) · " } ?? ""
        return gaps + "\(label) \(take.complete_bytes) bytes · Rolling sample \(report.sample_bytes) bytes"
    }

    mutating func update(_ report: ArrivalReport?) {
        latest = report
        if !canFreeze { held = nil }
    }

    mutating func toggleFreeze() {
        held = canFreeze && !frozen ? latest : nil
    }
}

private struct ArrivalFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
    static let malformed = ArrivalFailure("The receiver returned incomplete measurements. Try a new capture.")
    static let launch = ArrivalFailure("The bundled live receiver is missing or cannot run. Reinstall this build.")
    static let capture = ArrivalFailure("Could not receive this stream. Check the local address, port, interface and Local Network permission.")
    static let storage = ArrivalFailure("Could not prepare a private local recording. Check available space.")
}

// Keep the .ts out of WebKit. No writer path or executable can come from a
// control field. Only a verified, completed recording becomes selectable.
final class ArrivalFolder {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(
        "VideoBench-Live-" + UUID().uuidString, isDirectory: true)
    var url: URL { root.appendingPathComponent("Live sample.ts") }

    init() throws {
        guard (try? root.deletingLastPathComponent().resourceValues(forKeys: [.volumeIsLocalKey]))?.volumeIsLocal == true,
              mkdir(root.path, 0o700) == 0 else { throw ArrivalFailure.storage }
    }
    deinit { try? FileManager.default.removeItem(at: root) }

    func verified(_ count: Int) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFREG &&
            info.st_size == count && info.st_mode & 0o077 == 0 && info.st_nlink == 1
    }
}

@MainActor
final class ArrivalReceiver {
    private var current: Process?
    private var stopPipe: Pipe?
    private var folder: ArrivalFolder?
    var sampleURL: URL? { current == nil ? folder?.url : nil }
    // A reopened file window keeps this lease for its own lifetime.
    var sampleLease: AnyObject? { current == nil ? folder : nil }

    deinit {
        if let current, current.isRunning { current.terminate() }
    }

    func cancel() {
        guard let child = current else { return }
        current = nil
        if child.isRunning { child.terminate() }
        stopPipe = nil
        folder = nil
    }

    func stop() {
        guard let child = current, let stopPipe else { return }
        try? stopPipe.fileHandleForWriting.close()
        self.stopPipe = nil
        watchdog(child, seconds: 8)
    }

    private func watchdog(_ child: Process, seconds: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds)) { [weak self, weak child] in
            if let child, self?.current === child, child.isRunning { child.terminate() }
        }
    }

    func discard() {
        cancel()
        folder = nil
    }

    static func validate(_ arguments: [String]) throws {
        let badChoice = ArrivalFailure("Choose UDP or RTP, a local IPv4 address and port, and 1 to 30 seconds.")
        guard (4...12).contains(arguments.count), arguments.count.isMultiple(of: 2) else { throw badChoice }
        var options = [String: String]()
        for i in stride(from: 0, to: arguments.count, by: 2) {
            let key = arguments[i], value = arguments[i + 1]
            guard ["--mode", "--listen", "--source", "--interface", "--seconds", "--pid"].contains(key),
                  value.utf8.count <= 21, options.updateValue(value, forKey: key) == nil else { throw badChoice }
        }
        guard let mode = options["--mode"], mode == "udp" || mode == "rtp",
              let seconds = Int(options["--seconds"] ?? "5"), (1...30).contains(seconds)
        else { throw badChoice }
        if let text = options["--pid"] {
            guard let pid = UInt(text), pid <= 8191 else {
                throw ArrivalFailure("Enter a decimal PID from 0 to 8191 or leave the PID field blank.")
            }
        }

        // Strict numeric IPv4 only, including for the optional sender pin.
        func ipv4(_ text: String) -> UInt32? {
            guard !text.utf8.contains(0) else { return nil }
            var address = in_addr()
            guard inet_pton(AF_INET, text, &address) == 1 else { return nil }
            let number = UInt32(bigEndian: address.s_addr)
            return number == 0 || number == .max ? nil : number
        }
        func endpoint(_ text: String?, minimum: UInt16) -> UInt32? {
            guard let parts = text?.components(separatedBy: ":"), parts.count == 2,
                  let port = UInt16(parts[1]), port >= minimum else { return nil }
            return ipv4(parts[0])
        }
        func multicast(_ number: UInt32) -> Bool { number >> 28 == 14 }
        guard let listen = endpoint(options["--listen"], minimum: 1024) else {
            throw ArrivalFailure("Enter an IPv4 address and a port from 1024 to 65535. Wildcard binds are unavailable.")
        }
        if multicast(listen) {
            guard let text = options["--interface"], let address = ipv4(text), !multicast(address)
            else { throw ArrivalFailure("Enter this Mac’s local IPv4 address for the multicast interface.") }
        } else if options["--interface"] != nil {
            throw ArrivalFailure("Only multicast groups use a separate interface address.")
        }
        if let text = options["--source"] {
            guard let source = endpoint(text, minimum: 1), !multicast(source)
            else { throw ArrivalFailure("Enter a sender IPv4 address and port, or leave the sender blank.") }
        }
    }

    func start(arguments: [String], monitor: Bool = false, recordTo: URL? = nil,
               onUpdate: @escaping (ArrivalReport) -> Void,
               completion: @escaping (Result<ArrivalReport, Error>) -> Void) throws {
        guard current == nil else { throw ArrivalFailure("Cancel this capture before starting another.") }
        try Self.validate(arguments)
        guard !monitor || !arguments.contains("--seconds") else { throw ArrivalFailure.malformed }
        let helper = Bundle.main.bundleURL.resolvingSymlinksInPath().appendingPathComponent("Contents/Helpers/transport-iat")
        guard helper.resolvingSymlinksInPath().path == helper.path,
              let info = try? helper.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              info.isRegularFile == true, info.volumeIsLocal == true,
              FileManager.default.isExecutableFile(atPath: helper.path) else { throw ArrivalFailure.launch }

        if let recordTo {
            guard monitor else { throw ArrivalFailure.malformed }
            try WholeTake.validateNew(recordTo)
        }
        let recording = try ArrivalFolder()
        let pipe = Pipe(), child = Process()
        let control = monitor ? Pipe() : nil
        child.executableURL = helper
        child.arguments = arguments + ["--sample", recording.url.path, "--progress", "yes"]
            + (monitor ? ["--monitor", "yes"] : [])
        if let recordTo { child.arguments?.append(contentsOf: ["--record", recordTo.path]) }
        child.environment = [:]
        if let control { child.standardInput = control }
        else { child.standardInput = FileHandle.nullDevice }
        child.standardError = FileHandle.nullDevice
        child.standardOutput = pipe
        do { try child.run() } catch { throw ArrivalFailure.launch }
        current = child
        stopPipe = control
        folder = recording

        // All callbacks run in order on the main thread. Cancellation or a
        // restart invalidates already queued snapshots from the previous run.
        let update: @MainActor (ArrivalReport) -> Void = { [weak self] report in
            if self?.current === child { onUpdate(report) }
        }
        let finish: @MainActor (Result<ArrivalReport, Error>) -> Void = { [weak self] result in
            guard let self, self.current === child else { return }
            self.current = nil
            self.stopPipe = nil
            if case .success(let report) = result, report.sample_bytes > 0 {
                guard self.folder?.verified(report.sample_bytes) == true else {
                    self.folder = nil
                    completion(.failure(ArrivalFailure.storage))
                    return
                }
            } else {
                self.folder = nil
            }
            completion(result)
        }

        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result {
                try Self.read(child, from: pipe.fileHandleForReading, monitor: monitor) { report in
                    // The helper drops intermediate progress when this one
                    // is still queued. Never grow a backlog on the UI thread.
                    DispatchQueue.main.sync { update(report) }
                }
            }
            DispatchQueue.main.async { finish(result) }
        }
        // Rust enforces the requested deadline. Also bound a stuck child.
        if !monitor { watchdog(child, seconds: 35) }
    }

    private nonisolated static func read(_ child: Process, from pipe: FileHandle, monitor: Bool,
                                         update: (ArrivalReport) -> Void) throws -> ArrivalReport {
        defer {
            try? pipe.close()
            if child.isRunning { child.terminate() }
            child.waitUntilExit()
        }
        let decoder = JSONDecoder()
        var pending = Data(), lines = 0
        var final: ArrivalReport?
        // A timed recording has at most 120 progress rows and one summary.
        // Every rolling snapshot also fits in 64 KiB, even after many hours.
        // FileHandle.read(upToCount:) may wait for a full buffer on macOS.
        // Read once per wakeup so a sparse stream can redraw before EOF.
        var bytes = [UInt8](repeating: 0, count: 8192)
        while true {
            let count = Darwin.read(pipe.fileDescriptor, &bytes, bytes.count)
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { throw ArrivalFailure.capture }
            if count == 0 { break }
            pending.append(contentsOf: bytes.prefix(count))
            while let newline = pending.firstIndex(of: 10) {
                let row = pending[..<newline]
                lines += 1
                guard monitor || lines <= 121, row.count <= 65536, final == nil,
                      let report = try? decoder.decode(ArrivalReport.self, from: row),
                      report.schema == (monitor ? "transport-monitor/1" : "transport-iat/1"),
                      (report.timeline.start_ms != nil) == monitor, report.timeline.window_ms == 250,
                      report.elapsed_ms >= 0, report.graphOrigin >= 0, report.graphOrigin.isMultiple(of: 250),
                      (0...30_500).contains(report.elapsedInGraph),
                      report.timeline.bins.count <= 120, report.iat.clock == "socket-receive-monotonic", report.iat.valid,
                      ["udp", "rtp"].contains(report.mode), (report.mode == "rtp") == (report.rtp != nil),
                      (0...32 * 1024 * 1024).contains(report.sample_bytes),
                      report.sample_bytes.isMultiple(of: 188), report.ts_packets >= report.sample_bytes / 188,
                      monitor || report.ts_packets == report.sample_bytes / 188
                else { throw ArrivalFailure.malformed }
                pending.removeSubrange(...newline)
                switch report.stop {
                case "progress": update(report)
                case "stopped" where monitor:
                    // Session counts and a rolling clip cannot form a paired
                    // transport-iat/1 report, even if both happen to be short.
                    final = report
                case "deadline", "sample-limit", "input-limit":
                    guard !monitor else { throw ArrivalFailure.malformed }
                    final = report
                    if report.sample_bytes > 0 {
                        final?.timingJSON = String(data: row, encoding: .utf8)
                    }
                default: throw ArrivalFailure.malformed
                }
            }
            guard pending.count <= 65536 else { throw ArrivalFailure.malformed }
        }
        child.waitUntilExit()
        let partial = monitor && child.terminationStatus == 1 && final?.recording?.state == "partial"
        guard child.terminationReason == .exit, partial || [0, 2].contains(child.terminationStatus) else {
            throw ArrivalFailure.capture
        }
        guard let final, pending.isEmpty, (child.terminationStatus == 0 || partial) == (final.accepted > 0),
              (final.accepted > 0) == (final.sample_bytes > 0)
        else { throw ArrivalFailure.malformed }
        return final
    }
}
