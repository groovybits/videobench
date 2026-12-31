// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

/// Application-owned actions only. No URLs, commands or paths from web content.
@MainActor protocol OllamaBootstrapRuntime: AnyObject {
    /// nil means connection refused. A malformed reply or timeout is an error.
    func probe() async throws -> Bool?
    func installed() async throws -> URL?
    func acquire(progress: @escaping OllamaBootstrap.Progress) async throws -> URL
    func start(_ executable: URL) async throws
    func stopOwned()
}

@MainActor final class OllamaBootstrap {
    nonisolated static let tag = "qwen3:4b-instruct"
    typealias Progress = (String, Int64, Int64) -> Void
    enum Failure: LocalizedError {
        case busy, refused, service, disk, transfer, archive, trust, launch
        var errorDescription: String? {
            switch self {
            case .busy: return "Finish recording, encoding or setup first."
            case .refused: return "Setup cancelled. No download started."
            case .service: return "Could not check Ollama on this Mac. Check port 11434 and retry."
            case .disk: return "Free space for Ollama and the model, then retry."
            case .transfer: return "The Ollama download did not finish. Check your connection and retry."
            case .archive: return "The Ollama archive did not match this release. Nothing was launched."
            case .trust: return "Could not verify Ollama on this Mac. Open a trusted installation and retry."
            case .launch: return "Ollama did not start on this Mac. Open it and retry."
            }
        }
    }

    struct Offer {
        let serviceBytes: Int64
        let mayPullModel: Bool
        let startsService: Bool
        var message: String {
            var lines = ["Set up \(OllamaBootstrap.tag) on this Mac?"]
            if serviceBytes > 0 {
                lines.append("Download Ollama \(OllamaRuntime.version) from GitHub (242.3 MB) and verify it in this app’s private storage.")
            }
            if startsService {
                lines.append("Start Ollama for this app at 127.0.0.1:11434.")
            } else {
                lines.append("Use Ollama already running at 127.0.0.1:11434.")
            }
            if mayPullModel {
                lines.append("If missing, download \(OllamaBootstrap.tag) from the Ollama registry (about 2.5 GB). The model stays in Ollama storage.")
            }
            lines.append("Test with generated measurements only. No tapes or personal questions will be sent.")
            return lines.joined(separator: "\n\n")
        }
    }

    private let runtime: OllamaBootstrapRuntime
    private var job: Task<String, Error>?
    private var progressID: UUID?
    private var blocked = false
    private(set) var ready: String?

    init(runtime: OllamaBootstrapRuntime) { self.runtime = runtime }
    convenience init() { self.init(runtime: OllamaRuntime()) }

    /// Invoke only from the operator's Set up action. Confirm is native and must
    /// show the complete offer before returning true. Invoke again to retry.
    func run(confirm: @escaping (Offer) async -> Bool, progress: @escaping Progress) async throws -> String {
        guard !blocked, job == nil else { throw Failure.busy }
        try Task.checkCancellation()
        ready = nil
        let id = UUID()
        progressID = id
        let report: Progress = { [weak self] stage, done, total in
            guard self?.progressID == id else { return }
            progress(stage, done, total)
        }
        let work = Task { @MainActor [self] in
            try Task.checkCancellation()
            report("Checking Ollama on this Mac", 0, 0)
            let present = try await runtime.probe()
            try Task.checkCancellation()
            var installed: URL?
            if present == nil { installed = try await runtime.installed() }
            try Task.checkCancellation()
            let offer = Offer(serviceBytes: present == nil && installed == nil ? OllamaRuntime.size : 0,
                              mayPullModel: present != true, startsService: present == nil)
            let accepted = await confirm(offer)
            try Task.checkCancellation()
            guard accepted else { throw Failure.refused }
            var started = false
            do {
                if offer.startsService {
                    // Another process may have started during consent or acquisition.
                    if try await runtime.probe() == nil {
                        try Task.checkCancellation()
                        let executable: URL
                        if let installed { executable = installed }
                        else { executable = try await runtime.acquire(progress: report) }
                        try Task.checkCancellation()
                        if try await runtime.probe() == nil {
                            try Task.checkCancellation()
                            report("Starting verified Ollama locally", 0, 0)
                            try await runtime.start(executable)
                            started = true
                            var online = false
                            for _ in 0..<50 {
                                try await Task.sleep(nanoseconds: 200_000_000)
                                if try await runtime.probe() != nil { online = true; break }
                            }
                            guard online else { throw Failure.launch }
                        }
                    }
                }
                try Task.checkCancellation()
                try await OllamaModelSetup().ensure(allowPull: offer.mayPullModel, progress: report)
                try Task.checkCancellation()
                return Self.tag
            } catch {
                if started { runtime.stopOwned() }
                throw error
            }
        }
        job = work
        defer { job = nil; progressID = nil }
        let tag = try await withTaskCancellationHandler(operation: { try await work.value }, onCancel: { work.cancel() })
        guard !work.isCancelled, !Task.isCancelled, !blocked else { throw CancellationError() }
        ready = tag
        return tag
    }

    func cancel() { progressID = nil; job?.cancel() }
    func mediaChanged(encoding: Bool, capture: Bool, changed: Bool) {
        blocked = encoding || capture
        if blocked || changed { cancel() }
    }
    func close() {
        cancel()
        ready = nil
        runtime.stopOwned()
    }
}
