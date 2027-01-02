// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin

/// One instance belongs to one worker and its untrimmed stdout file. Call on
/// one serial queue; never reuse it for a retry or a different file.
struct HLSSegmentReceipts {
    enum Failure: LocalizedError {
        case invalid, unavailable
        var errorDescription: String? { HLSReceiptCapture.Failure.invalid.errorDescription }
    }
    struct Interval: Sendable {
        let offset: UInt64
        let length: Int
        let data: Data
    }
    fileprivate struct Receipt: Decodable {
        let schema: String
        let offset, length, sequence: UInt64
        let duration: String
        let discontinuity: Bool
        let discontinuity_sequence: UInt64
        let metrics: [Int]?

        static func parse(_ line: Data, maxBytes: UInt64) throws -> Self {
            guard !line.isEmpty, line.count <= 511,
                  line.allSatisfy({ $0 < 128 && $0 != 10 && $0 != 13 }),
                  let r = try? JSONDecoder().decode(Self.self, from: line),
                  r.schema == "hls-segment/1", r.length > 0, r.length % 188 == 0,
                  r.length <= maxBytes, r.offset <= UInt64(Int64.max) - r.length,
                  r.duration.range(of: #"^[0-9]{1,3}(\.[0-9]{1,6})?$"#, options: .regularExpression) != nil,
                  let duration = Double(r.duration), duration > 0 else { throw Failure.invalid }
            return r
        }

        func follows(_ last: Self?) -> Bool {
            guard !discontinuity else { return false }
            guard let last else { return offset == 0 }
            return last.offset + last.length == offset &&
                last.sequence < UInt64.max && last.sequence + 1 == sequence &&
                last.discontinuity_sequence == discontinuity_sequence
        }
    }
    private var records: [Receipt] = []
    private let maxSegments: Int
    private let maxBytes: UInt64

    init(maxSegments: Int, maxBytes: Int) throws {
        guard (1...1024).contains(maxSegments), (188...32 * 1024 * 1024).contains(maxBytes) else {
            throw Failure.invalid
        }
        self.maxSegments = maxSegments
        self.maxBytes = UInt64(maxBytes)
    }

    /// A single complete line, excluding its newline. Never include it in logs.
    mutating func append(line: Data) throws {
        let r = try Receipt.parse(line, maxBytes: maxBytes)
        guard records.count < maxSegments, r.follows(records.last) else { throw Failure.invalid }
        records.append(r)
    }

    func completed(from fd: Int32, written: Int) throws -> Interval {
        guard let first = records.first, let last = records.last, written >= 564,
              last.offset + last.length == UInt64(written) else { throw Failure.invalid }
        let interval = try read(first: first.sequence, last: last.sequence, from: fd)
        guard stride(from: 0, to: interval.length, by: 188).allSatisfy({ interval.data[$0] == 0x47 })
        else { throw Failure.invalid }
        return interval
    }

    /// Copies exactly a whole-segment interval from the same growing file that
    /// receives this worker's stdout. Trailing unreceipted bytes are excluded.
    func read(first: UInt64, last: UInt64, from fd: Int32) throws -> Interval {
        guard first <= last,
              let start = records.firstIndex(where: { $0.sequence == first }),
              let end = records.firstIndex(where: { $0.sequence == last }), start <= end else {
            throw Failure.invalid
        }
        let begin = records[start].offset
        let finish = records[end].offset + records[end].length
        let length = finish - begin
        guard length <= maxBytes else { throw Failure.invalid }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG,
              info.st_size >= 0, UInt64(info.st_size) >= finish else { throw Failure.unavailable }
        var data = Data(count: Int(length))
        let ok = data.withUnsafeMutableBytes { raw -> Bool in
            var done = 0
            while done < raw.count {
                let n = pread(fd, raw.baseAddress!.advanced(by: done), raw.count - done, off_t(begin) + off_t(done))
                if n < 0 && errno == EINTR { continue }
                guard n > 0 else { return false }
                done += n
            }
            return true
        }
        guard ok else { throw Failure.unavailable }
        return Interval(offset: begin, length: Int(length), data: data)
    }
}

/// A bounded window of complete segments. Readers pin immutable bytes only
/// after matching their selection against this capture's current window.
final class HLSRollingWindow: @unchecked Sendable {
    struct Selection: Sendable {
        let sequences: ClosedRange<UInt64>
        fileprivate let run: UUID
    }

    private let run = UUID()
    private let lock = NSLock()
    private let seconds: Decimal
    private let maxSegments, maxBytes: Int
    private var segments: [(receipt: HLSSegmentReceipts.Receipt, data: Data, duration: Decimal)] = []
    private var bytes = 0
    private var valid = true

    init(seconds: Int, maxSegments: Int = 16, maxBytes: Int = 32 * 1024 * 1024) {
        self.seconds = Decimal(seconds)
        self.maxSegments = maxSegments
        self.maxBytes = maxBytes
    }

    fileprivate func append(_ receipt: HLSSegmentReceipts.Receipt, data: Data) throws -> Int {
        guard data.count == receipt.length,
              let duration = Decimal(string: receipt.duration, locale: Locale(identifier: "en_US_POSIX")),
              duration <= seconds,
              stride(from: 0, to: data.count, by: 188).allSatisfy({ data[data.startIndex + $0] == 0x47 })
        else { throw HLSSegmentReceipts.Failure.invalid }
        return try lock.withLock {
            guard valid, data.count <= maxBytes, receipt.follows(segments.last?.receipt)
            else { throw HLSSegmentReceipts.Failure.invalid }
            var time = duration + segments.reduce(0) { $0 + $1.duration }
            while segments.count >= maxSegments || bytes + data.count > maxBytes || time > seconds {
                let expired = segments.removeFirst()
                bytes -= expired.data.count
                time -= expired.duration
            }
            segments.append((receipt, data, duration))
            bytes += data.count
            return bytes
        }
    }

    func selections() -> [Selection] {
        lock.withLock {
            segments.indices.compactMap { start in
                let first = segments[start].receipt
                var end = start
                while end + 1 < segments.count,
                      segments[end + 1].receipt.offset + segments[end + 1].receipt.length - first.offset <= 8 * 1024 * 1024 {
                    end += 1
                }
                let last = segments[end].receipt
                guard last.offset + last.length - first.offset >= 564 else { return nil }
                return Selection(sequences: first.sequence...last.sequence, run: run)
            }
        }
    }

    private func indices(_ selection: Selection) -> ClosedRange<Int>? {
        guard valid, selection.run == run,
              let start = segments.firstIndex(where: { $0.receipt.sequence == selection.sequences.lowerBound }),
              let end = segments.firstIndex(where: { $0.receipt.sequence == selection.sequences.upperBound })
        else { return nil }
        return start...end
    }

    func contains(_ selection: Selection) -> Bool {
        lock.withLock { indices(selection) != nil }
    }

    func read(_ selection: Selection) throws -> HLSSegmentReceipts.Interval {
        try snapshot(selection)
    }

    fileprivate func committedTail() throws -> HLSSegmentReceipts.Interval {
        try snapshot(nil)
    }

    fileprivate func snapshot(_ selection: Selection?, afterPin: () -> Void = {}) throws -> HLSSegmentReceipts.Interval {
        let snapshot = try lock.withLock {
            guard valid, !segments.isEmpty else { throw HLSSegmentReceipts.Failure.unavailable }
            let range: ClosedRange<Int>
            if let selection {
                guard let selected = indices(selection) else { throw HLSSegmentReceipts.Failure.unavailable }
                range = selected
            } else {
                range = 0...(segments.count - 1)
            }
            return (segments[range.lowerBound].receipt.offset, segments[range].map(\.data))
        }
        afterPin()
        let length = snapshot.1.reduce(0) { $0 + $1.count }
        guard length >= 564 else { throw HLSSegmentReceipts.Failure.unavailable }
        var data = Data(capacity: length)
        for segment in snapshot.1 { data.append(segment) }
        if selection != nil, !lock.withLock({ valid }) { throw HLSSegmentReceipts.Failure.unavailable }
        return .init(offset: snapshot.0, length: length, data: data)
    }

    fileprivate func invalidate() {
        lock.withLock {
            valid = false
            segments.removeAll()
            bytes = 0
        }
    }
}

/// The worker and both pipes belong to one capture.
final class HLSReceiptCapture: @unchecked Sendable {
    enum Failure: LocalizedError {
        case launch, invalid, timeout, worker(Int32)

        var errorDescription: String? {
            switch self {
            case .launch: return "Check the bundled HLS receiver, Python 3 and local temporary storage."
            case .invalid: return "Could not verify complete HLS TS segments. Use a continuous sequence of unencrypted .ts segments."
            case .timeout: return "The HLS capture exceeded its time limit."
            case .worker(2), .worker(4):
                return "Use a direct HTTPS playlist with unencrypted .ts segments in the same folder. Allow time for a whole segment."
            case .worker(7): return "The HLS capture exceeded 32 MiB. Choose a shorter duration."
            case .worker: return "The HLS receiver did not complete the capture."
            }
        }
    }

    private static let cap = 32 * 1024 * 1024
    private let lock = NSLock()
    private var child: pid_t = 0
    private var stopping = false
    private let media = Pipe()
    private let evidence = Pipe()
    let rolling: HLSRollingWindow?

    init(python: URL, script: URL, endpoint: String, seconds: Int, directory: URL,
         monitor: Bool = false, retry: Bool = false) throws {
        guard (1...30).contains(seconds), (1...2048).contains(endpoint.utf8.count),
              endpoint.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "./_:-".contains($0)) })
        else { throw Failure.worker(2) }
        rolling = monitor ? HLSRollingWindow(seconds: seconds) : nil

        let input = Pipe()
        // Fill before launch so cancellation or an early exit cannot cause SIGPIPE.
        try input.fileHandleForWriting.write(contentsOf: Data(endpoint.utf8))
        try input.fileHandleForWriting.close()
        for pipe in [media, evidence] {
            guard fcntl(pipe.fileHandleForReading.fileDescriptor, F_SETFL, O_NONBLOCK) == 0
            else { throw Failure.launch }
        }
        var actions: posix_spawn_file_actions_t?
        var attrs: posix_spawnattr_t?
        guard posix_spawn_file_actions_init(&actions) == 0 else { throw Failure.launch }
        defer { posix_spawn_file_actions_destroy(&actions) }
        guard posix_spawnattr_init(&attrs) == 0 else { throw Failure.launch }
        defer { posix_spawnattr_destroy(&attrs) }

        // Map the evidence last, after any source descriptor 3 has been used.
        let receiptFD: Int32 = 3
        guard posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawnattr_setpgroup(&attrs, 0) == 0,
              posix_spawn_file_actions_addchdir_np(&actions, directory.path) == 0,
              posix_spawn_file_actions_adddup2(&actions, input.fileHandleForReading.fileDescriptor, STDIN_FILENO) == 0,
              posix_spawn_file_actions_adddup2(&actions, media.fileHandleForWriting.fileDescriptor, STDOUT_FILENO) == 0,
              posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0) == 0,
              posix_spawn_file_actions_adddup2(&actions, evidence.fileHandleForWriting.fileDescriptor, receiptFD) == 0
        else { throw Failure.launch }

        let command = [python.path, "-IB", "-c",
                       "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['receive']())",
                       script.path, "hls", String(seconds), String(Self.cap)]
            + (monitor ? ["--monitor"] + (retry ? ["--retry-once"] : []) : [])
            + ["--segment-fd", String(receiptFD)]
        var argv = command.map { strdup($0) } + [nil]
        let environment = ["LC_ALL=C", "HOME=" + directory.path, "TMPDIR=" + directory.path]
        var env = environment.map { strdup($0) } + [nil]
        defer { for p in argv + env { free(p) } }
        guard !argv.dropLast().contains(nil), !env.dropLast().contains(nil),
              posix_spawn(&child, python.path, &actions, &attrs, &argv, &env) == 0 else {
            throw Failure.launch
        }
        try? media.fileHandleForWriting.close()
        try? evidence.fileHandleForWriting.close()
    }

    func cancel() {
        rolling?.invalidate()
        lock.withLock { if child > 0 { kill(-child, SIGKILL) } }
    }

    func stop() { lock.withLock { stopping = true } }

    deinit { reap() }

    private func reap() {
        lock.withLock {
            guard child > 0 else { return }
            kill(-child, SIGKILL)
            while waitpid(child, nil, 0) < 0 && errno == EINTR {}
            child = 0
        }
    }

    /// Drain both descriptors on one queue. At EOF, every byte must belong to
    /// a receipt and every receipt must be backed by bytes in this same file.
    func receive(file: URL, seconds: Int) throws -> HLSSegmentReceipts.Interval {
        defer { reap() }
        let fd = open(file.path, O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw Failure.launch }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? output.close() }

        var receipts = try HLSSegmentReceipts(maxSegments: 16, maxBytes: Self.cap)
        var pending = Data()
        var written = 0
        _ = try drain(seconds: seconds) { index, chunk in
            if index == 0 {
                guard chunk.count <= Self.cap - written else { throw Failure.invalid }
                try output.write(contentsOf: chunk)
                written += chunk.count
            } else {
                try Self.lines(in: &pending, adding: chunk) { try receipts.append(line: $0) }
            }
        }
        guard pending.isEmpty else { throw Failure.invalid }
        return try receipts.completed(from: fd, written: written)
    }

    /// Pair each receipt with its complete stdout payload before publishing it.
    /// At stop, an in-flight segment is discarded and the committed tail kept.
    func receiveRolling(update: ([Int], Int) -> Void) throws -> HLSSegmentReceipts.Interval {
        guard let rolling else { throw Failure.invalid }
        defer {
            rolling.invalidate()
            reap()
        }
        var mediaBytes = Data(), evidenceBytes = Data()
        var pending: [HLSSegmentReceipts.Receipt] = []
        var last: HLSSegmentReceipts.Receipt?
        let stopped = try drain(seconds: nil) { index, chunk in
            if index == 0 {
                guard mediaBytes.count + chunk.count <= Self.cap + 16 * 1024 else { throw Failure.invalid }
                mediaBytes.append(chunk)
            } else {
                try Self.lines(in: &evidenceBytes, adding: chunk) { line in
                    let receipt = try HLSSegmentReceipts.Receipt.parse(line, maxBytes: UInt64(Self.cap))
                    guard pending.count < 1024, receipt.follows(last) else { throw Failure.invalid }
                    pending.append(receipt)
                    last = receipt
                }
            }
            while let receipt = pending.first, mediaBytes.count >= receipt.length {
                guard let metrics = receipt.metrics, metrics.count == 6, metrics.allSatisfy({ $0 >= 0 }),
                      metrics[1] == Int((receipt.offset + receipt.length) / 188), metrics[2] <= 8191
                else { throw Failure.invalid }
                let length = Int(receipt.length)
                let start = mediaBytes.startIndex
                let data = mediaBytes.subdata(in: start..<(start + length))
                let retained = try rolling.append(receipt, data: data)
                mediaBytes = mediaBytes.subdata(in: (start + length)..<mediaBytes.endIndex)
                pending.removeFirst()
                update(metrics, retained)
            }
        }
        guard stopped || (pending.isEmpty && evidenceBytes.isEmpty && mediaBytes.isEmpty)
        else { throw Failure.invalid }
        return try rolling.committedTail()
    }

    private static func lines(in pending: inout Data, adding chunk: Data, accept: (Data) throws -> Void) throws {
        for byte in chunk {
            if byte == 10 {
                try accept(pending)
                pending.removeAll(keepingCapacity: true)
            } else {
                guard pending.count < 511 else { throw Failure.invalid }
                pending.append(byte)
            }
        }
    }

    /// Drain both descriptors on the capture queue. A continuous receiver
    /// has an idle watchdog, while a timed capture has an absolute deadline.
    private func drain(seconds: Int?, consume: (Int, Data) throws -> Void) throws -> Bool {
        var buffers = [UInt8](repeating: 0, count: 16 * 1024)
        var pipes = [media, evidence].map {
            pollfd(fd: $0.fileHandleForReading.fileDescriptor, events: Int16(POLLIN), revents: 0)
        }
        var deadline = DispatchTime.now() + .seconds(seconds.map { $0 + 5 } ?? 65)
        var status: Int32?
        while status == nil || pipes.contains(where: { $0.fd >= 0 }) {
            if lock.withLock({ stopping }) { return true }
            guard DispatchTime.now() < deadline else { throw Failure.timeout }
            let ready = poll(&pipes, nfds_t(pipes.count), 30)
            if ready < 0 && errno == EINTR { continue }
            guard ready >= 0 else { throw Failure.invalid }
            for index in pipes.indices where pipes[index].fd >= 0 && pipes[index].revents != 0 {
                let n = Darwin.read(pipes[index].fd, &buffers, buffers.count)
                if n < 0 && (errno == EINTR || errno == EAGAIN) { continue }
                guard n >= 0 else { throw Failure.invalid }
                if n == 0 {
                    pipes[index].fd = -1
                } else {
                    try consume(index, Data(buffers.prefix(n)))
                    if seconds == nil, index == 0 { deadline = .now() + .seconds(65) }
                }
            }
            if status == nil {
                status = try lock.withLock {
                    var raw: Int32 = 0
                    let result = waitpid(child, &raw, WNOHANG)
                    if result == 0 || (result < 0 && errno == EINTR) { return nil }
                    child = 0
                    guard result > 0, raw & 0x7f == 0 else { throw Failure.invalid }
                    return (raw >> 8) & 255
                }
            }
        }
        if let status, status != 0 { throw Failure.worker(status) }
        return false
    }
}
