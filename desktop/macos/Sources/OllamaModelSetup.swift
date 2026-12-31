import Foundation

// Only the native consent flow may authorize a transfer. Never accept a URL,
// model name, operator question or recording from the page for this check.
@MainActor
final class OllamaModelSetup {
    private static let tag = "qwen3:4b-instruct"
    private static let manifest = "0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0"
    // Native 0.40.25 can wrap that registry manifest as its final 859-byte
    // layer. Both exact digests and their reported byte counts are pinned.
    private static let wrappedManifest = "6214d088d3846e16c9fe00adcbabdbfddc61ce4a70daacc46cb2310c38603054"
    enum Problem: String, LocalizedError {
        case missing = "Qwen 3 4B Instruct is missing. Approve its download to continue."
        case unexpected = "The local model could not be verified. Check the Ollama model and retry."
        case pull = "The model download did not finish. Check your connection and free space, then retry."
        case test = "The local model did not confirm the test tape readings. Retry or use Measurements."
        case service = "The local Ollama service did not respond as expected. Check Ollama and retry."
        case busy = "Model setup is already running."
        var errorDescription: String? { rawValue }
    }
    private struct Entry: Decodable {
        struct Details: Decodable { let format: String }
        let name, model, remote_host, remote_model, digest: String?
        let details: Details?
        let size: Int64?
        let capabilities: [String]?
        var local: Bool {
            details?.format.lowercased() == "gguf" &&
            (remote_host ?? "").isEmpty && (remote_model ?? "").isEmpty
        }
    }
    private struct Tags: Decodable { let models: [Entry] }
    private struct Step: Decodable {
        let status: String
        let completed, total: Int64?
    }
    private struct Reply: Decodable {
        struct Message: Decodable {
            let role, content: String
            let tool_calls: [String]?
        }
        let model: String
        let message: Message
        let done: Bool
        let done_reason: String?
    }
    private final class LocalOnly: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
        func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }
    private var running = false
    func ensure(allowPull: Bool, progress: @escaping (String, Int64, Int64) -> Void) async throws {
        guard !running else { throw Problem.busy }
        running = true
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.connectionProxyDictionary = [:]
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 3600
        #if OLLAMA_SETUP_TEST
        config.protocolClasses = [ModelTestProtocol.self]
        #endif
        let session = URLSession(configuration: config, delegate: LocalOnly(), delegateQueue: nil)
        defer { running = false; session.invalidateAndCancel() }
        do {
            try await withTaskCancellationHandler(operation: {
                try Task.checkCancellation()
                progress("Checking the local model", 0, 0)
                if try await !installed(session) {
                    guard allowPull else { throw Problem.missing }
                    progress("Requesting the model", 0, 0)
                    var complete = false
                    do {
                        _ = try await request(session, "pull", ["model": Self.tag, "stream": true]) { line in
                            guard !complete else { throw Problem.pull }
                            let item = try JSONDecoder().decode(Step.self, from: line)
                            complete = item.status == "success"
                            if complete { return }
                            let done = item.completed ?? 0, total = item.total ?? 0
                            guard total >= 0, done >= 0, done <= total else { throw Problem.pull }
                            progress(total > 0 ? "Downloading model layer" : "Preparing model", done, total)
                        }
                        guard complete else { throw Problem.pull }
                    } catch { throw Problem.pull }
                    try Task.checkCancellation()
                    progress("Verifying the downloaded model", 0, 0)
                    guard try await installed(session) else { throw Problem.unexpected }
                }
                let info = try await request(session, "show", ["model": Self.tag])
                let entry = try JSONDecoder().decode(Entry.self, from: info)
                guard entry.local, entry.capabilities?.contains("completion") == true else { throw Problem.unexpected }
                try Task.checkCancellation()
                progress("Checking a generated tape reading", 0, 0)
                try await probe(session, canThink: entry.capabilities?.contains("thinking") == true)
                try Task.checkCancellation()
            }, onCancel: { session.invalidateAndCancel() })
        } catch {
            try Task.checkCancellation()
            throw (error as? Problem) ?? .service
        }
    }

    private func installed(_ session: URLSession) async throws -> Bool {
        let data = try await request(session, "tags")
        let tags = try JSONDecoder().decode(Tags.self, from: data).models
        guard tags.allSatisfy({ !($0.name ?? "").isEmpty }) else { throw Problem.unexpected }
        let matches = tags.filter { $0.name == Self.tag || $0.model == Self.tag }
        guard let entry = matches.first else { return false }
        guard matches.count == 1, entry.name == Self.tag, (entry.model ?? Self.tag) == Self.tag,
              entry.local, let digest = entry.digest else { throw Problem.unexpected }
        let id = digest.hasPrefix("sha256:") ? String(digest.dropFirst(7)) : digest
        switch (id, entry.size) {
        case (Self.manifest, 2_497_293_803), (Self.wrappedManifest, 2_497_294_662):
            return true
        default:
            throw Problem.unexpected
        }
    }

    private func probe(_ session: URLSession, canThink: Bool) async throws {
        // Fixed reading of candle-example-297.ts. No loaded tape data enters setup.
        let prompt = "Return the test scan as JSON. MPEG-TS packets: 297. Continuity errors (cc): 2. Transport error indicators (tei): 3."
        let format: [String: Any] = [
            "type": "object", "required": ["packets", "cc", "tei"], "additionalProperties": false,
            "properties": ["packets": ["type": "integer"], "cc": ["type": "integer"], "tei": ["type": "integer"]]
        ]
        var payload: [String: Any] = [
            "model": Self.tag, "messages": [["role": "user", "content": prompt]],
            "stream": false, "format": format, "keep_alive": "2m",
            "options": ["temperature": 0, "num_predict": 64, "num_ctx": 2048]
        ]
        if canThink { payload["think"] = false }
        let data = try await request(session, "chat", payload)
        guard let reply = try? JSONDecoder().decode(Reply.self, from: data), reply.done,
              reply.model == Self.tag, reply.done_reason == nil || reply.done_reason == "stop",
              reply.message.role == "assistant", reply.message.tool_calls == nil,
              let values = try? JSONDecoder().decode([String: Int].self, from: Data(reply.message.content.utf8)),
              values == ["packets": 297, "cc": 2, "tei": 3] else { throw Problem.test }
    }

    private func request(_ session: URLSession, _ endpoint: String, _ body: [String: Any]? = nil,
                         line: ((Data) throws -> Void)? = nil) async throws -> Data {
        try Task.checkCancellation()
        var request = URLRequest(url: URL(string: "http://127.0.0.1:11434/api/" + endpoint)!)
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (bytes, response) = try await session.bytes(for: request)
        guard response.url == request.url, (response as? HTTPURLResponse)?.statusCode == 200 else { throw Problem.service }
        var buffer = Data(), count = 0
        func validate() throws {
            guard let value = try JSONSerialization.jsonObject(with: buffer) as? [String: Any],
                  value["error"] == nil else { throw Problem.service }
            try line?(buffer)
        }
        for try await byte in bytes {
            count += 1
            if count % 4096 == 0 { try Task.checkCancellation() }
            guard count <= (line == nil ? 524288 : 33554432) else { throw Problem.service }
            if line != nil && byte == 10 {
                try Task.checkCancellation()
                if !buffer.isEmpty { try validate(); buffer.removeAll(keepingCapacity: true) }
            } else {
                guard line == nil || buffer.count < 16384 else { throw Problem.service }
                buffer.append(byte)
            }
        }
        try Task.checkCancellation()
        if line == nil || !buffer.isEmpty { try validate() }
        return buffer
    }
}
