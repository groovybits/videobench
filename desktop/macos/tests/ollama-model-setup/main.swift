import Foundation

// Test only. Intercept every request, including any unexpected URL.
final class ModelTestProtocol: URLProtocol {
    static let tag = "qwen3:4b-instruct"
    static let digest = "0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0"
    static let lock = NSLock()
    static var scenario = ""
    static var paths = [String]()
    static func begin(_ name: String) {
        lock.lock(); defer { lock.unlock() }
        scenario = name; paths = []
    }
    static func recorded() -> [String] {
        lock.lock(); defer { lock.unlock() }
        return paths
    }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let endpoint = request.url!.lastPathComponent
        precondition(request.url!.absoluteString == "http://127.0.0.1:11434/api/" + endpoint)
        precondition(request.value(forHTTPHeaderField: "Authorization") == nil)
        precondition(request.value(forHTTPHeaderField: "Cookie") == nil)
        Self.lock.lock()
        let mode = Self.scenario, didPull = Self.paths.contains("pull")
        Self.paths.append(endpoint)
        Self.lock.unlock()
        var body = [String: Any]()
        if endpoint == "tags" { precondition(request.httpMethod == "GET") }
        else {
            precondition(request.httpMethod == "POST")
            let data: Data
            if let httpBody = request.httpBody { data = httpBody }
            else {
                let input = request.httpBodyStream!
                input.open(); defer { input.close() }
                var bytes = [UInt8](repeating: 0, count: 4096)
                let count = input.read(&bytes, maxLength: bytes.count)
                precondition(count > 0 && count < bytes.count)
                data = Data(bytes.prefix(count))
            }
            body = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
            precondition(body["model"] as? String == Self.tag)
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: mode == "service" ? 503 : 200,
            httpVersion: nil, headerFields: ["Content-Type": endpoint == "pull" ? "application/x-ndjson" : "application/json"])!
        client!.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        func send(_ fields: [String: Any], newline: Bool = false) {
            var data = try! JSONSerialization.data(withJSONObject: fields)
            if newline { data.append(10) }
            client!.urlProtocol(self, didLoad: data)
        }
        switch endpoint {
        case "tags":
            let missing = ["missing", "download", "cancel", "truncated", "failed", "unverified", "wrongTag"].contains(mode)
            let tag = mode == "wrongTag" ? "qwen3:4b" : Self.tag
            let wrapped = ["wrapped", "wrongWrapperSize", "unknownWrapper", "swappedSize", "thinking"].contains(mode)
            var digest = wrapped ? "6214d088d3846e16c9fe00adcbabdbfddc61ce4a70daacc46cb2310c38603054" : Self.digest
            if mode == "digest" || mode == "unknownWrapper" { digest = "wrong" }
            if mode == "swappedSize" { digest = Self.digest }
            let size = wrapped && mode != "wrongWrapperSize" ? 2497294662 : 2497293803
            let row: [String: Any] = ["name":tag,"model":tag,"size":size,"digest":digest,"details":["format":"gguf"]]
            let present = !missing || (didPull && mode != "unverified")
            send(["models":present || mode == "wrongTag" ? [row] : []])
        case "pull":
            precondition(body["stream"] as? Bool == true)
            send(["status":"pulling model","total":150,"completed":47], newline:true)
            if mode == "cancel" { return }
            if mode == "failed" { send(["error":"SECRET"]); break }
            if mode != "truncated" { send(["status":"success"]) }
        case "show":
            let capabilities = mode == "thinking" ? ["completion","thinking"] : ["completion"]
            send(["details":["format":"gguf"],"remote_host":mode == "remote" ? "cloud" : "",
                  "capabilities":mode == "capability" ? ["embedding"] : capabilities])
        case "chat":
            let messages = body["messages"] as! [[String: String]]
            precondition(messages.count == 1 && messages[0]["content"]!.contains("297"))
            if mode == "thinking" { precondition(body["think"] as? Bool == false) }
            else { precondition(body["think"] == nil) }
            if mode == "cancelChat" { return }
            let content = mode == "badAnswer" ? #"{"packets":297,"cc":3,"tei":2}"# : #"{"packets":297,"cc":2,"tei":3}"#
            send(["model":mode == "other" ? "other" : Self.tag,"done":true,
                  "done_reason":mode == "aborted" ? "error" : "stop",
                  "message":["role":"assistant","content":content]])
        default: fatalError("unexpected endpoint")
        }
        client!.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

@main struct SetupTests {
    @MainActor static func main() async {
        let setup = OllamaModelSetup()
        let local = ["tags","show","chat"], pull = ["tags","pull"]
        func attempt(_ name: String, _ expect: [String], allow: Bool = true, success: Bool = false) async {
            ModelTestProtocol.begin(name)
            var layer = false, cancelled = false
            let job = Task { @MainActor in
                try await setup.ensure(allowPull: allow) { stage, done, total in
                    precondition(!stage.contains("SECRET"))
                    if total > 0 {
                        precondition(done == 47 && total == 150)
                        layer = true
                        if name == "cancel" { withUnsafeCurrentTask { $0?.cancel() } }
                    }
                }
            }
            if name == "cancelChat" {
                for _ in 0..<200 where ModelTestProtocol.recorded().last != "chat" {
                    try? await Task.sleep(nanoseconds: 5_000_000)
                }
                precondition(ModelTestProtocol.recorded().last == "chat")
                job.cancel()
            }
            do { try await job.value; precondition(success, name) }
            catch is CancellationError { cancelled = true; precondition(name == "cancel" || name == "cancelChat") }
            catch { precondition(!success && !error.localizedDescription.contains("SECRET"), name) }
            precondition(cancelled == (name == "cancel" || name == "cancelChat"))
            precondition(layer == expect.contains("pull"))
            precondition(ModelTestProtocol.recorded() == expect, name)
            print("PASS", name, expect.joined(separator: "/"))
        }
        await attempt("existing", local, allow:false, success:true)
        await attempt("missing", ["tags"], allow:false)
        await attempt("wrongTag", ["tags"], allow:false)
        await attempt("cancel", pull)
        await attempt("download", pull + local, success:true)
        await attempt("truncated", pull)
        await attempt("failed", pull)
        await attempt("unverified", pull + ["tags"])
        await attempt("digest", ["tags"])
        await attempt("remote", ["tags","show"])
        await attempt("capability", ["tags","show"])
        await attempt("badAnswer", local)
        await attempt("other", local)
        await attempt("service", ["tags"])
        await attempt("wrongWrapperSize", ["tags"])
        await attempt("unknownWrapper", ["tags"])
        await attempt("swappedSize", ["tags"])
        await attempt("aborted", local)
        await attempt("wrapped", local, allow:false, success:true)
        await attempt("cancelChat", local, allow:false)
        await attempt("thinking", local, allow:false, success:true)
    }
}
