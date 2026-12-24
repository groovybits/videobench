// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin

// Mirror the transport-iat/1 wire format. A null interval means there was
// no preceding arrival. Zero is a real measurement, including in a quiet bin.
struct ArrivalBin: Decodable, Sendable {
    let datagrams, intervals: Int
    let min_ns, mean_ns, max_ns: Double?
    let ts_packets, continuity_errors, transport_errors: Int
    let rtp_gap_slots: Int?
}

struct ArrivalTimeline: Decodable, Sendable {
    let window_ms: Int
    let bins: [ArrivalBin]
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

struct ArrivalReport: Decodable, Sendable {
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
        folder = nil
    }

    func discard() {
        cancel()
        folder = nil
    }

    static func validate(_ arguments: [String]) throws {
        let badChoice = ArrivalFailure("Choose UDP or RTP, a local IPv4 address and port, and 1 to 30 seconds.")
        guard (4...10).contains(arguments.count), arguments.count.isMultiple(of: 2) else { throw badChoice }
        var options = [String: String]()
        for i in stride(from: 0, to: arguments.count, by: 2) {
            let key = arguments[i], value = arguments[i + 1]
            guard ["--mode", "--listen", "--source", "--interface", "--seconds"].contains(key),
                  value.utf8.count <= 21, options.updateValue(value, forKey: key) == nil else { throw badChoice }
        }
        guard let mode = options["--mode"], mode == "udp" || mode == "rtp",
              let seconds = Int(options["--seconds"] ?? "5"), (1...30).contains(seconds)
        else { throw badChoice }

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

    func start(arguments: [String], onUpdate: @escaping (ArrivalReport) -> Void,
               completion: @escaping (Result<ArrivalReport, Error>) -> Void) throws {
        guard current == nil else { throw ArrivalFailure("Cancel this capture before starting another.") }
        try Self.validate(arguments)
        let helper = Bundle.main.bundleURL.resolvingSymlinksInPath().appendingPathComponent("Contents/Helpers/transport-iat")
        guard helper.resolvingSymlinksInPath().path == helper.path,
              let info = try? helper.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              info.isRegularFile == true, info.volumeIsLocal == true,
              FileManager.default.isExecutableFile(atPath: helper.path) else { throw ArrivalFailure.launch }

        let recording = try ArrivalFolder()
        let pipe = Pipe(), child = Process()
        child.executableURL = helper
        child.arguments = arguments + ["--sample", recording.url.path, "--progress", "yes"]
        child.environment = [:]
        child.standardInput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        child.standardOutput = pipe
        do { try child.run() } catch { throw ArrivalFailure.launch }
        current = child
        folder = recording

        // All callbacks run in order on the main thread. Cancellation or a
        // restart invalidates already queued snapshots from the previous run.
        let update: @MainActor (ArrivalReport) -> Void = { [weak self] report in
            if self?.current === child { onUpdate(report) }
        }
        let finish: @MainActor (Result<ArrivalReport, Error>) -> Void = { [weak self] result in
            guard let self, self.current === child else { return }
            self.current = nil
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
                try Self.read(child, from: pipe.fileHandleForReading) { report in
                    DispatchQueue.main.async { update(report) }
                }
            }
            DispatchQueue.main.async { finish(result) }
        }
        // Rust enforces the requested deadline. Also bound a stuck child.
        DispatchQueue.main.asyncAfter(deadline: .now() + 35) { [weak self, weak child] in
            if let child, self?.current === child, child.isRunning { child.terminate() }
        }
    }

    private nonisolated static func read(_ child: Process, from pipe: FileHandle,
                                         update: (ArrivalReport) -> Void) throws -> ArrivalReport {
        defer {
            try? pipe.close()
            if child.isRunning { child.terminate() }
            child.waitUntilExit()
        }
        let decoder = JSONDecoder()
        var pending = Data(), lines = 0
        var final: ArrivalReport?
        // At most 120 progress rows plus the final summary. Even a 30 s
        // snapshot with all 120 bins fits in 64 KiB. Reads can split a line.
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
                guard lines <= 121, row.count <= 65536, final == nil,
                      let report = try? decoder.decode(ArrivalReport.self, from: row),
                      report.schema == "transport-iat/1", report.timeline.window_ms == 250,
                      report.timeline.bins.count <= 120, report.iat.clock == "socket-receive-monotonic", report.iat.valid,
                      ["udp", "rtp"].contains(report.mode), (report.mode == "rtp") == (report.rtp != nil),
                      (0...32 * 1024 * 1024).contains(report.sample_bytes),
                      report.sample_bytes.isMultiple(of: 188), report.ts_packets == report.sample_bytes / 188
                else { throw ArrivalFailure.malformed }
                pending.removeSubrange(...newline)
                switch report.stop {
                case "progress": update(report)
                case "deadline", "sample-limit", "input-limit":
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
        guard child.terminationReason == .exit, [0, 2].contains(child.terminationStatus) else {
            throw ArrivalFailure.capture
        }
        guard let final, pending.isEmpty, (child.terminationStatus == 0) == (final.accepted > 0),
              (final.accepted > 0) == (final.sample_bytes > 0)
        else { throw ArrivalFailure.malformed }
        return final
    }
}
