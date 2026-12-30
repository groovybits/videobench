// SPDX-License-Identifier: LGPL-2.1-or-later
import Darwin
import Foundation
import Security

/// One per window. Refresh on every take revision and ENC or Capture transition.
/// The child receives only an explicit, bounded snapshot. Answers are display-only.
@MainActor final class CandleHost {
    struct Scan: Codable, Equatable, Sendable {
        let packets, continuity_errors, transport_errors: Int
    }
    private struct Question: Encodable {
        let question = "What should I check next on this transport stream?"
        let measurements: Scan
    }
    struct Report: Encodable, Sendable {
        let question, scope, facts: String

        // The player must build these rows from scanner fields, never a page
        // dump. No filenames, general metadata, chat history or markup.
        private static let letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
        private static let labelChars = letters + "0123456789 _()-%"
        private static let units: Set<String> = [
            "%", "ms", "s", "us", "ns", "Hz", "kHz", "dB", "dBFS", "dBTP", "LUFS", "LU",
            "kb/s", "Mb/s", "Gb/s", "b/s", "fps", "frames", "samples", "packets", "bytes",
            "pixels", "bits", "px", "Mbps", "kbps"
        ]
        private static let reserved: Set<String> = [
            "bash", "sh", "zsh", "sudo", "curl", "wget", "rm", "chmod", "osascript", "powershell",
            "python", "python3", "exec", "eval", "ffmpeg", "ffprobe", "shell", "terminal", "command",
            "commands", "http", "https", "www"
        ]

        private static func plain(_ text: String, limit: Int, extra: String = "") -> Bool {
            guard text.utf8.count <= limit else { return false }
            let allowed = labelChars + extra
            return text.allSatisfy { $0.isASCII && allowed.contains($0) } &&
                text.contains { letters.contains($0) }
        }

        private static func measurement(_ text: String) -> Bool {
            if text == "unavailable" { return true }
            let parts = text.components(separatedBy: " ")
            guard parts.count == 1 || (parts.count == 2 && units.contains(parts[1])) else { return false }
            let n = parts[0]
            let digits = n.dropFirst(n.first == "-" || n.first == "+" ? 1 : 0)
            let halves = digits.split(separator: ".", omittingEmptySubsequences: false)
            return halves.count <= 2 && halves.allSatisfy {
                !$0.isEmpty && $0.utf8.allSatisfy { (48...57).contains($0) }
            }
        }

        private static func prohibited(_ text: String) -> Bool {
            text.contains("--") || text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber })
                .contains(where: { reserved.contains(String($0)) })
        }

        init?(question: String, scope: String, facts: String) {
            guard Self.plain(question, limit: 512, extra: "?!,'"), !Self.prohibited(question),
                  Self.plain(scope, limit: 80), facts.utf8.count <= 2048 else { return nil }
            let rows = facts.components(separatedBy: "\n")
            guard (1...24).contains(rows.count) else { return nil }
            var seen = Set<String>()
            for row in rows {
                let pair = row.components(separatedBy: ": ")
                guard pair.count == 2, Self.plain(pair[0], limit: 80),
                      seen.insert(pair[0].trimmingCharacters(in: .whitespaces).lowercased()).inserted,
                      Self.measurement(pair[1]) else { return nil }
            }
            self.question = question
            self.scope = scope
            self.facts = facts
        }

        static func displayable(_ text: String) -> Bool {
            // Inert text only. Mirror the runner's restricted alphabet and
            // allow a slash only within a recognized unit such as kb/s.
            guard plain(text, limit: 768, extra: ".,:?!+'/"), !prohibited(text),
                  text.range(of: #"\.[a-zA-Z]"#, options: .regularExpression) == nil else { return false }
            for token in text.split(separator: " ") where token.contains("/") {
                var unit = token
                while let tail = unit.last, ".,?!".contains(tail) { unit.removeLast() }
                guard units.contains(String(unit)) else { return false }
            }
            return true
        }
    }

    enum Input: Sendable {
        case transport(Scan)
        case report(Report)
    }

    private struct Reply: Decodable {
        let status: String
        let measurements: Scan?
        let suggestion: String?
    }

    private var take = ""
    private var busy = false
    private var active: UUID?
    private var reply: ((String?) -> Void)?
    private var verification: Task<Bool, Never>?
    private var child: Process?
    private var input: FileHandle?
    private let runner: URL

    static let bundledRunner = Bundle.main.bundleURL.resolvingSymlinksInPath()
        .appendingPathComponent("Contents/Helpers/videobench-candle")

    init() { runner = Self.bundledRunner }

    #if CANDLE_HOST_TEST
    init(testRunner: URL) { runner = testRunner }
    #endif

    func update(take: String, encoding: Bool, capture: Bool) {
        let changed = self.take != take
        self.take = take
        busy = encoding || capture
        if busy || changed { stop(encoding ? "encoding" : capture ? "capture" : "cancel") }
    }

    func cancel() { stop("cancel") }

    private func stop(_ event: String) {
        guard let id = active else { return }
        if let child, child.isRunning {
            try? input?.write(contentsOf: Data("{\"event\":\"\(event)\"}\n".utf8))
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.3) {
                if child.isRunning { child.terminate() }
            }
        }
        finish(id, nil)
    }

    private func finish(_ id: UUID, _ suggestion: String?) {
        guard id == active else { return }
        let done = reply
        verification?.cancel()
        verification = nil
        active = nil
        reply = nil
        child = nil
        try? input?.close()
        input = nil
        done?(suggestion)
    }

    func ask(enabled: Bool, model: URL?, tokenizer: URL?, scan: Scan, measured: String,
             expectedModel: String? = nil,
             completion: @escaping (String, String?) -> Void) {
        cancel()
        guard active == nil, enabled, !busy, !take.isEmpty, let model, let tokenizer,
              scan.packets > 0, (0...scan.packets).contains(scan.continuity_errors),
              (0...scan.packets).contains(scan.transport_errors)
        else { completion(measured, nil); return }

        submit(model: model, tokenizer: tokenizer, request: .transport(scan), expectedModel: expectedModel) {
            completion(measured, $0)
        }
    }

    func submit(model: URL, tokenizer: URL, request: Input, expectedModel: String?,
                completion: @escaping (String?) -> Void) {
        guard active == nil, !busy, !take.isEmpty else { completion(nil); return }
        let id = UUID()
        active = id
        reply = completion
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { [weak self] in
            if self?.active == id { self?.cancel() }
        }
        let executable = runner
        let check = Task.detached(priority: .utility) {
            guard !Task.isCancelled, Self.trusted(executable) else { return false }
            do {
                try Task.checkCancellation()
                let selected = try CandleFiles.verify(model: model, tokenizer: tokenizer)
                return !Task.isCancelled && (expectedModel == nil || expectedModel == selected)
            } catch { return false }
        }
        verification = check
        Task { [weak self] in
            let ready = await check.value
            guard let self, self.active == id else { return }
            guard ready else { self.finish(id, nil); return }
            self.start(id, model, tokenizer, request)
        }
    }

    private func start(_ id: UUID, _ model: URL, _ tokenizer: URL, _ job: Input) {
        let task = Process(), request = Pipe(), response = Pipe()
        task.executableURL = runner
        task.arguments = ["--model", model.path, "--tokenizer", tokenizer.path]
        task.environment = [:]
        task.standardError = FileHandle.nullDevice
        task.standardInput = request
        task.standardOutput = response
        let writer = request.fileHandleForWriting
        guard fcntl(writer.fileDescriptor, F_SETNOSIGPIPE, 1) == 0 else { finish(id, nil); return }
        do {
            var bytes: Data
            switch job {
            case .transport(let scan): bytes = try JSONEncoder().encode(Question(measurements: scan))
            case .report(let report): bytes = try JSONEncoder().encode(report)
            }
            bytes.append(10)
            guard bytes.count <= 8192 else { finish(id, nil); return }
            try task.run()
            child = task
            input = writer
            try writer.write(contentsOf: bytes)
        } catch {
            if task.isRunning { task.terminate() }
            finish(id, nil)
            return
        }
        let reader = response.fileHandleForReading
        Task { [weak self] in
            let suggestion = await Task.detached(priority: .utility) {
                Self.read(task, reader, job)
            }.value
            self?.finish(id, suggestion)
        }
    }

    private nonisolated static func read(_ task: Process, _ reader: FileHandle, _ job: Input) -> String? {
        defer {
            try? reader.close()
            if task.isRunning { task.terminate() }
        }
        var data = Data()
        do {
            while let chunk = try reader.read(upToCount: 4096), !chunk.isEmpty {
                data += chunk
                guard data.count <= 8192 else { return nil }
            }
            task.waitUntilExit()
            guard task.terminationReason == .exit, task.terminationStatus == 0 else { return nil }
            let records = data.split(separator: 10)
            let lines = try records.map { try JSONDecoder().decode(Reply.self, from: $0) }
            guard lines.map(\.status) == ["started", "decoding", "complete"],
                  lines[0].suggestion == nil, lines[1].suggestion == nil,
                  let text = lines[2].suggestion, text.utf8.count <= 768,
                  text.rangeOfCharacter(from: .controlCharacters.union(.newlines)
                    .union(CharacterSet(charactersIn: "<>"))) == nil,
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
            switch job {
            case .transport(let scan):
                guard lines.allSatisfy({ $0.measurements == scan }) else { return nil }
            case .report:
                guard Report.displayable(text) else { return nil }
                for (index, record) in records.enumerated() {
                    guard let fields = try JSONSerialization.jsonObject(with: record) as? [String: String],
                          fields.count == (index == 2 ? 2 : 1) else { return nil }
                }
            }
            return text
        } catch { return nil }
    }

    private nonisolated static func trusted(_ url: URL) -> Bool {
        #if CANDLE_HOST_TEST
        return FileManager.default.isExecutableFile(atPath: url.path)
        #else
        guard url.resolvingSymlinksInPath().path == url.path,
              let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              info.isRegularFile == true, info.volumeIsLocal == true,
              FileManager.default.isExecutableFile(atPath: url.path) else { return false }
        func team(_ file: URL) -> String? {
            var code: SecStaticCode?
            var info: CFDictionary?
            guard SecStaticCodeCreateWithPath(file as CFURL, [], &code) == errSecSuccess, let code,
                  SecStaticCodeCheckValidity(code, [], nil) == errSecSuccess,
                  SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess
            else { return nil }
            return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
        }
        guard let expected = team(Bundle.main.bundleURL), !expected.isEmpty else { return false }
        return team(url) == expected
        #endif
    }
}
