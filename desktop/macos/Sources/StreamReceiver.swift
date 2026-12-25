// SPDX-License-Identifier: LGPL-2.1-or-later
import Darwin
import Foundation

struct StreamProgress: Decodable, Sendable {
    let schema, stop: String
    let elapsed_ms, packets, sample_bytes, pids, bitrate_bps, continuity_errors, transport_errors: Int

    static func parse(_ data: Data, kind: String) -> Self? {
        guard let wire = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              wire["protocol"] as? String == kind, wire["network_iat"] is NSNull,
              let p = try? JSONDecoder().decode(Self.self, from: data),
              p.schema == "live-monitor/1", p.stop == "progress", p.elapsed_ms >= 0,
              (0...32 * 1024 * 1024).contains(p.sample_bytes), p.sample_bytes.isMultiple(of: 188),
              p.packets >= p.sample_bytes / 188, (0...8191).contains(p.pids), p.bitrate_bps >= 0,
              p.continuity_errors >= 0, p.transport_errors >= 0
        else { return nil }
        return p
    }
}

/// The protocol client delivers media, not datagram arrival times. Accept
/// only known receipt values and keep the endpoint out of reports and errors.
struct StreamReceipt: Decodable, Sendable {
    let schema, protocolName, stop: String
    let status, retries, timeouts: Int
    let attempts: [String]
    let overload: Bool
    let packets, bytes: Int?
    let duration: Double?
    let retainedAttempt: Int?
    func shortSRTMessage(window: Int) -> String? {
        guard status == 0, protocolName == "srt", let duration, retainedAttempt != nil || duration < Double(window) else {
            return nil
        }
        let prefix: String
        if retainedAttempt == 1 {
            prefix = retries == 0 ? "Timed out. Kept the first recording of" :
                "Retry did not produce a usable clip. Kept the first recording of"
        } else {
            prefix = retries == 0 ? "Captured" : "Reconnected. The new stream provided"
        }
        return "\(prefix) \(duration) s in a \(window) s window. A short clip can mean a quiet source or an interruption. Try a longer window."
    }

    private let format: String?
    private let remux: Bool?

    private enum CodingKeys: String, CodingKey {
        case schema, protocolName = "protocol", stop, status, retries, timeouts, attempts
        case retainedAttempt = "retained_attempt"
        case overload, packets, bytes, duration, format, remux
    }

    static func verify(_ data: Data, exitCode: Int, kind: String, seconds: Int, retry: Bool) throws -> Self {
        guard let wire = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              wire["network_iat"] is NSNull,
              let r = try? JSONDecoder().decode(Self.self, from: data),
              r.schema == "live-sample/1", r.protocolName == kind, r.status == exitCode,
              r.attempts.count <= (retry ? 2 : 1), r.retries == max(0, r.attempts.count - 1),
              (0...3).contains(r.timeouts),
              r.attempts.allSatisfy({ $0 == "received" || StreamFailure.messages[$0] != nil }),
              r.overload == (r.stop == "server-busy" || r.stop == "byte-limit")
        else { throw StreamFailure.invalid }

        if r.status != 0 {
            guard r.retainedAttempt == nil, let message = StreamFailure.messages[r.stop] else { throw StreamFailure.invalid }
            throw StreamFailure(message, receipt: r)
        }
        let failedReplacement = ["timeout", "disconnected", "receive-error", "transport-data",
                                 "verification", "duration"]
        let keptOriginal = r.retainedAttempt == 1 && kind == "srt" && r.attempts.first == "timeout" &&
            r.attempts.dropFirst().allSatisfy { failedReplacement.contains($0) }
        let received = r.retainedAttempt == nil && r.attempts.last == "received" &&
            r.attempts.dropLast().allSatisfy { $0 == "timeout" || $0 == "disconnected" }
        guard r.stop == "saved", r.format == "mpegts", r.remux == false,
              keptOriginal || received, r.timeouts == r.attempts.filter({ $0 == "timeout" }).count,
              let bytes = r.bytes, let secondsRead = r.duration,
              (564...32 * 1024 * 1024).contains(bytes), bytes.isMultiple(of: 188),
              r.packets == bytes / 188, secondsRead > 0, secondsRead <= Double(seconds)
        else { throw StreamFailure.invalid }
        return r
    }
}

struct StreamFailure: LocalizedError {
    let errorDescription: String?
    let receipt: StreamReceipt?

    init(_ message: String, receipt: StreamReceipt? = nil) {
        self.errorDescription = message
        self.receipt = receipt
    }

    static let invalid = StreamFailure("Could not verify the completed recording. Try another capture.")
    static let launch = StreamFailure("Check the bundled receiver, Homebrew Python 3 and FFmpeg with FFprobe.")
    static let messages = [
        "configuration": "Check the stream address. Remove credentials, query parameters and relative path components.",
        "srt-unavailable": "The bundled SRT receiver could not load. Reinstall the complete app.",
        "hls-profile": "Use a direct HTTPS media playlist with unencrypted .ts segments in the same folder. Choose enough time for a whole segment.",
        "rtsp-profile": "Use one MPEG-TS track over RTSP/1.0 interleaved TCP with RTP payload type 33.",
        "transport-data": "The stream did not deliver complete 188-byte MPEG-TS packets.",
        "byte-limit": "The recording exceeded 32 MiB. Choose a shorter duration.",
        "receive-error": "The receiver could not read this source. Check the address and network access.",
        "verification": "FFprobe could not verify an audio or video stream. Check for FFmpeg with fd support.",
        "destination": "Could not save the local recording. Check free space.",
        "duration": "Could not verify that the recording fits the selected duration. Try a longer capture.",
        "disconnected": "The stream disconnected before the recording was complete.",
        "timeout": "The source did not respond in time.",
        "server-busy": "The source is busy. Wait before reconnecting.",
        "deadline": "The capture ran out of time. Check the stream and try again.",
        "probe-timeout": "Local recording verification timed out."
    ]
}

/// The Python supervisor starts a protocol worker and a local FFprobe. Give
/// the whole job its own process group. Cancel and waitpid share one lock so
/// a late click can never signal a recycled process ID.
private final class StreamChild: @unchecked Sendable {
    private let lock = NSLock()
    private var group: pid_t = 0
    private let output = Pipe()
    private let input = Pipe()
    private let monitor: Bool
    private var stopDeadline: DispatchTime?

    init(kind: String, endpoint: String, seconds: Int, retry: Bool, file: URL, monitor: Bool) throws {
        self.monitor = monitor
        let script = Bundle.main.bundleURL.resolvingSymlinksInPath()
            .appendingPathComponent("Contents/Resources/Receivers/sample.py")
        guard script.resolvingSymlinksInPath().path == script.path,
              let details = try? script.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              details.isRegularFile == true, details.volumeIsLocal == true,
              let python = try? VMAFJob.Tools.resolve("bin/python3", "python"),
              let probe = try? VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg"),
              probe.lastPathComponent == "ffprobe" else { throw StreamFailure.launch }

        let folder = file.deletingLastPathComponent()
        let command = [python.path, "-IB", script.path, kind, "--connect",
                       "--seconds", String(seconds), "--max-mib", "32", "--output", file.path]
            + (monitor ? ["--monitor", "--stop-on-eof"] : [])
            + (retry ? ["--retry-once"] : [])
        let environment = ["PATH=" + probe.deletingLastPathComponent().path, "LC_ALL=C",
                           "HOME=" + folder.path, "TMPDIR=" + folder.path]

        // The input is capped at 2048 bytes. Fill an anonymous pipe before
        // launch so a failed launch cannot signal SIGPIPE in the UI process.
        do {
            try input.fileHandleForWriting.write(contentsOf: Data((endpoint + "\n").utf8))
            if !monitor { try input.fileHandleForWriting.close() }
        } catch { throw StreamFailure.launch }

        var actions: posix_spawn_file_actions_t?
        var attrs: posix_spawnattr_t?
        guard posix_spawn_file_actions_init(&actions) == 0 else { throw StreamFailure.launch }
        defer { posix_spawn_file_actions_destroy(&actions) }
        guard posix_spawnattr_init(&attrs) == 0 else { throw StreamFailure.launch }
        defer { posix_spawnattr_destroy(&attrs) }
        guard posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawnattr_setpgroup(&attrs, 0) == 0,
              posix_spawn_file_actions_addchdir_np(&actions, folder.path) == 0,
              posix_spawn_file_actions_adddup2(&actions, input.fileHandleForReading.fileDescriptor, STDIN_FILENO) == 0,
              posix_spawn_file_actions_adddup2(&actions, output.fileHandleForWriting.fileDescriptor, STDOUT_FILENO) == 0,
              posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0) == 0,
              fcntl(output.fileHandleForReading.fileDescriptor, F_SETFL, O_NONBLOCK) == 0
        else { throw StreamFailure.launch }

        var argv = command.map { strdup($0) } + [nil]
        var envp = environment.map { strdup($0) } + [nil]
        defer { for p in argv + envp { free(p) } }
        defer { try? input.fileHandleForReading.close() }
        guard !argv.dropLast().contains(nil), !envp.dropLast().contains(nil),
              posix_spawn(&group, command[0], &actions, &attrs, &argv, &envp) == 0
        else { throw StreamFailure.launch }
        try? output.fileHandleForWriting.close()
    }

    func cancel() {
        lock.withLock { if group > 0 { kill(-group, SIGKILL) } }
    }

    func stop() {
        lock.withLock {
            guard group > 0, monitor, stopDeadline == nil else { return }
            stopDeadline = .now() + .seconds(10)
            try? input.fileHandleForWriting.close()
        }
    }

    func wait(kind: String, seconds: Int, retry: Bool, update: (StreamProgress) -> Void) throws -> StreamReceipt {
        // A monitor sends heartbeats even on a quiet stream. Keep a watchdog
        // for a wedged supervisor, including the verification after Stop.
        var deadline = DispatchTime.now() + .seconds(monitor ? 15 : seconds + 12)
        var timedOut = false
        var status: Int32 = 0
        var pending = Data(), receipt: Data?
        var bytes = [UInt8](repeating: 0, count: 4096)
        func drain() throws {
            while true {
                let n = Darwin.read(output.fileHandleForReading.fileDescriptor, &bytes, bytes.count)
                if n < 0 && errno == EINTR { continue }
                if n == 0 || (n < 0 && errno == EAGAIN) { return }
                guard n > 0 else { throw StreamFailure.invalid }
                pending.append(contentsOf: bytes.prefix(n))
                while let newline = pending.firstIndex(of: 10) {
                    let row = Data(pending[..<newline])
                    guard row.count <= 4096, receipt == nil else { throw StreamFailure.invalid }
                    pending.removeSubrange(...newline)
                    if monitor, let progress = StreamProgress.parse(row, kind: kind) {
                        update(progress)
                        deadline = .now() + .seconds(15)
                    } else {
                        receipt = row
                    }
                }
                guard pending.count <= 4096 else { throw StreamFailure.invalid }
            }
        }
        defer {
            // In particular, reap a worker that emitted a malformed row.
            lock.withLock {
                guard group > 0 else { return }
                kill(-group, SIGKILL)
                while waitpid(group, &status, 0) < 0 && errno == EINTR {}
                group = 0
            }
        }
        while true {
            try drain()
            let done = try lock.withLock {
                let result = waitpid(group, &status, WNOHANG)
                if result < 0 && errno == EINTR { return false }
                if result == 0 {
                    if !timedOut && DispatchTime.now() >= (stopDeadline ?? deadline) {
                        timedOut = true
                        kill(-group, SIGKILL)
                    }
                    return false
                }
                group = 0
                if timedOut { throw StreamFailure("The receiver exceeded its time limit.") }
                guard result > 0, status & 0x7f == 0 else { throw StreamFailure.invalid }
                return true
            }
            if done { break }
            usleep(30_000)
        }
        try drain()
        guard let receipt, pending.isEmpty else { throw StreamFailure.invalid }
        return try StreamReceipt.verify(receipt, exitCode: Int((status >> 8) & 255),
                                        kind: kind, seconds: seconds, retry: retry)
    }
}

@MainActor
final class StreamReceiver {
    private var current: StreamChild?
    private var folder: ArrivalFolder?
    var sampleURL: URL? { current == nil ? folder?.url : nil }
    var sampleLease: AnyObject? { current == nil ? folder : nil }

    deinit { current?.cancel() }

    func stop() { current?.stop() }

    func cancel() {
        guard let child = current else { return }
        current = nil
        child.cancel()
        folder = nil
    }

    func discard() {
        cancel()
        folder = nil
    }

    func start(protocolName: String, endpoint: String, seconds: Int, retry: Bool,
               monitor: Bool = false, onUpdate: @escaping (StreamProgress) -> Void = { _ in },
               completion: @escaping (Result<StreamReceipt, Error>) -> Void) throws {
        guard current == nil else { throw StreamFailure("Cancel the current capture first.") }
        guard ["hls", "rtsp", "srt"].contains(protocolName), (1...30).contains(seconds),
              (1...2048).contains(endpoint.utf8.count),
              endpoint.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "./_:-".contains($0)) })
        else { throw StreamFailure(StreamFailure.messages["configuration"]!) }

        let recording = try ArrivalFolder()
        let child = try StreamChild(kind: protocolName, endpoint: endpoint, seconds: seconds, retry: retry,
                                    file: recording.url, monitor: monitor)
        current = child
        folder = recording
        let update: @MainActor (StreamProgress) -> Void = { [weak self] report in
            if self?.current === child { onUpdate(report) }
        }
        let finish: @MainActor (Result<StreamReceipt, Error>) -> Void = { [weak self] result in
            guard let self, self.current === child else { return }
            self.current = nil
            if case .success(let report) = result {
                guard let count = report.bytes, self.folder?.verified(count) == true else {
                    self.folder = nil
                    completion(.failure(StreamFailure.invalid))
                    return
                }
            } else {
                self.folder = nil
            }
            completion(result)
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result {
                try child.wait(kind: protocolName, seconds: seconds, retry: retry) { report in
                    DispatchQueue.main.sync { update(report) }
                }
            }
            DispatchQueue.main.async { finish(result) }
        }
    }
}
