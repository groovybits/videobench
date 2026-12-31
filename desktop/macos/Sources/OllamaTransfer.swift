// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import CryptoKit

/// The download has one initial URL, one permitted CDN and an exact byte budget.
/// Data arrives on URLSession's serial delegate queue and is never held as a whole.
final class OllamaTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    static let release = URL(string:"https://github.com/ollama/ollama/releases/download/v0.40.26/Ollama-darwin.zip")!
    static let sha = "307d687c55c9272cf3e67ed1cd5b66c8f567c10524e88bbcedccb5bd0fe0e2d6"
    static func configuration() -> URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 45
        config.timeoutIntervalForResource = 1800
        return config
    }
    static func permitted(_ url: URL?) -> Bool {
        guard let url, url.scheme == "https", url.host == "release-assets.githubusercontent.com",
              url.port == nil, url.user == nil, url.password == nil, url.fragment == nil,
              url.path.hasPrefix("/github-production-release-asset/") else { return false }
        return true
    }

    struct Meter {
        private var hash = SHA256()
        private(set) var count: Int64 = 0
        let size: Int64
        let sha: String
        init(size: Int64 = OllamaRuntime.size, sha: String = OllamaTransfer.sha) {
            self.size = size
            self.sha = sha
        }
        mutating func append(_ bytes: Data) throws {
            guard bytes.count <= size - count else { throw OllamaBootstrap.Failure.archive }
            hash.update(data: bytes)
            count += Int64(bytes.count)
        }
        func check() throws {
            guard count == size, hash.finalize().map({String(format:"%02x",$0)}).joined() == sha else {
                throw OllamaBootstrap.Failure.archive
            }
        }
    }

    private let output: FileHandle
    private let progress: @Sendable (Int64) -> Void
    private let lock = NSLock()
    private var cancelled = false
    private var meter = Meter()
    private var accepted = false
    private var failure: Error?
    private var pending: CheckedContinuation<Void,Error>?
    private var request: URLSessionDataTask?
    private var lastUpdate: Int64 = 0

    init(output:FileHandle, progress:@escaping @Sendable (Int64)->Void) {
        self.output = output
        self.progress = progress
    }
    private func start(_ request:URLSessionDataTask, continuation:CheckedContinuation<Void,Error>) {
        lock.lock()
        defer { lock.unlock() }
        if cancelled { continuation.resume(throwing:CancellationError()); return }
        self.request = request
        pending = continuation
        request.resume()
    }
    private func cancel() {
        lock.lock()
        cancelled = true
        let task = request
        lock.unlock()
        task?.cancel()
    }
    func download() async throws {
        let session = URLSession(configuration:Self.configuration(),delegate:self,delegateQueue:nil)
        defer { session.invalidateAndCancel() }
        try await withTaskCancellationHandler(operation:{
            try await withCheckedThrowingContinuation {
                start(session.dataTask(with:Self.release),continuation:$0)
            }
        },onCancel: { self.cancel() })
    }

    func urlSession(_ session:URLSession, task:URLSessionTask, willPerformHTTPRedirection response:HTTPURLResponse,
                    newRequest request:URLRequest, completionHandler:@escaping (URLRequest?)->Void) {
        completionHandler(response.url == Self.release && Self.permitted(request.url) ? request : nil)
    }
    func urlSession(_ session:URLSession, dataTask:URLSessionDataTask, didReceive response:URLResponse,
                    completionHandler:@escaping (URLSession.ResponseDisposition)->Void) {
        accepted = (response.url == Self.release || Self.permitted(response.url)) &&
            (response as? HTTPURLResponse)?.statusCode == 200 &&
            (response.expectedContentLength == -1 || response.expectedContentLength == OllamaRuntime.size)
        completionHandler(accepted ? .allow : .cancel)
    }
    func urlSession(_ session:URLSession, dataTask:URLSessionDataTask, didReceive data:Data) {
        guard accepted, failure == nil else { dataTask.cancel(); return }
        do {
            try meter.append(data)
            try output.write(contentsOf:data)
            if meter.count - lastUpdate >= 1_048_576 || meter.count == OllamaRuntime.size {
                lastUpdate = meter.count
                progress(meter.count)
            }
        } catch { failure = error; dataTask.cancel() }
    }
    func urlSession(_ session:URLSession, task:URLSessionTask, didCompleteWithError error:Error?) {
        lock.lock()
        let completion = pending
        pending = nil
        request = nil
        let stopped = cancelled
        lock.unlock()
        do {
            if stopped { throw CancellationError() }
            if let failure { throw failure }
            guard error == nil && accepted else { throw OllamaBootstrap.Failure.transfer }
            try meter.check()
            completion?.resume()
        } catch { completion?.resume(throwing:error) }
    }
}
