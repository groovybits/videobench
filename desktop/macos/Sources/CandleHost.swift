// SPDX-License-Identifier: LGPL-2.1-or-later
import Darwin
import Foundation
import Security

/// One per window. Refresh on every take revision and ENC or Capture transition.
/// A suggestion is display-only. The measured response never enters the child.
@MainActor final class CandleHost {
    struct Scan: Codable, Equatable, Sendable {
        let packets, continuity_errors, transport_errors: Int
    }
    private struct Question: Encodable {
        let question = "What should I check next on this transport stream?"
        let measurements: Scan
    }
    private struct Reply: Decodable {
        let status: String
        let measurements: Scan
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

        let id = UUID()
        active = id
        reply = { completion(measured, $0) }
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
            self.start(id, model, tokenizer, scan)
        }
    }

    private func start(_ id: UUID, _ model: URL, _ tokenizer: URL, _ scan: Scan) {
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
            let bytes = try JSONEncoder().encode(Question(measurements: scan)) + Data([10])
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
                Self.read(task, reader, scan)
            }.value
            self?.finish(id, suggestion)
        }
    }

    private nonisolated static func read(_ task: Process, _ reader: FileHandle, _ scan: Scan) -> String? {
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
            let lines = try data.split(separator: 10).map { try JSONDecoder().decode(Reply.self, from: $0) }
            guard lines.map(\.status) == ["started", "decoding", "complete"],
                  lines.allSatisfy({ $0.measurements == scan }),
                  lines[0].suggestion == nil, lines[1].suggestion == nil,
                  let text = lines[2].suggestion, text.utf8.count <= 768,
                  text.rangeOfCharacter(from: .controlCharacters.union(.newlines)
                    .union(CharacterSet(charactersIn: "<>"))) == nil,
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { return nil }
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
