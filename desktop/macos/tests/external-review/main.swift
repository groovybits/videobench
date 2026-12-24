// SPDX-License-Identifier: LGPL-2.1-or-later
import AppKit
import WebKit

final class SyntheticResponse: URLProtocol {
    static var calls = 0
    static var status = 200
    static var answer = "Synthetic result"
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.calls += 1
        precondition(request.url?.absoluteString == "fixture://review.invalid/v1/responses")
        precondition(request.httpMethod == "POST" && request.value(forHTTPHeaderField:"Authorization") == "Bearer synthetic-test-only")
        precondition(request.value(forHTTPHeaderField:"Cookie") == nil)
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = [UInt8](repeating:0, count:4096)
            while stream.hasBytesAvailable {
                let size = stream.read(&bytes, maxLength:bytes.count)
                if size <= 0 { break }
                body.append(contentsOf:bytes.prefix(size))
            }
        }
        let data = try! JSONSerialization.jsonObject(with:body) as! [String:Any]
        precondition(data["store"] as? Bool == false && data["model"] as? String == "gpt-fixture")
        precondition(data["max_output_tokens"] as? Int == 2000 && !String(decoding:body, as:UTF8.self).contains("synthetic-test-only"))
        let inputs = data["input"] as! [[String:Any]]
        let parts = inputs[0]["content"] as! [[String:String]]
        precondition(parts.count == 2 && parts.last?["type"] == "input_image" && parts.first?["text"]?.contains("Check") == true)
        let response = HTTPURLResponse(url:request.url!,statusCode:Self.status,httpVersion:nil,headerFields:nil)!
        let output: [String:Any] = ["type":"message","role":"assistant","content":[["type":"output_text","text":Self.answer]]]
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:try! JSONSerialization.data(withJSONObject:["status":"completed","output":[output]]))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

@MainActor
final class BenchWindow: NSWindowController {
    let web = WKWebView()
    let server: StaticServer
    var isLive = false
    let bridge = ExternalReview()
    init(_ server:StaticServer) {
        self.server = server
        super.init(window:NSWindow(contentRect:NSRect(x:0,y:0,width:800,height:600),styleMask:[.titled],backing:.buffered,defer:false))
        window!.contentView = web
        web.configuration.userContentController.addScriptMessageHandler(bridge,contentWorld:.page,name:"externalReview")
        bridge.owner = self
    }
    required init?(coder:NSCoder) { fatalError() }
}

let review = OpenAIReview.configured
precondition(review.model == "gpt-fixture" && review.available && getenv("OPENAI_API_KEY") == nil)
precondition(OpenAIReview(key:"").model == "gpt-5.4-mini" && !OpenAIReview(key:" ").available)
for model in ["gpt-", "gpt-a\n", "gpt-a/x", "gpt-secret", "gpt-" + String(repeating:"z",count:65)] {
    precondition(!OpenAIReview(key:"secret",model:model).available)
}
let jpeg = "data:image/jpeg;base64," + Data([255,216,255,217]).base64EncodedString()
let payload:[String:Any] = ["confirmed":true,"question":"Check","evidence":"42 pairs","images":[jpeg]]
let valid = OpenAIReview.Review(payload, model:review.model)!
for (key,bad) in [("confirmed",1), ("confirmed",false), ("question"," "), ("extra","x"),
                  ("question",String(repeating:"a",count:1001)), ("evidence",String(repeating:"a",count:48001)),
                  ("images",Array(repeating:jpeg,count:5)),("images",["https://example.invalid/"]),
                  ("images",["data:image/jpeg;base64,AAAA"])] as [(String,Any)] {
    var value = payload; value[key] = bad
    precondition(OpenAIReview.Review(value,model:review.model) == nil)
}
print("PASS launch settings, exact confirmation, field lengths and JPEG checks")
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.finishLaunching()
let server = try StaticServer(root:URL(fileURLWithPath:CommandLine.arguments[1]))
try server.start()
Task { @MainActor in
    let window = BenchWindow(server)
    @MainActor func load(_ url:URL) async {
        window.web.load(URLRequest(url:url))
        repeat { try! await Task.sleep(for:.milliseconds(80)) } while window.web.isLoading || window.web.url != url
    }
    @MainActor func post(_ request:[String:Any]) async throws -> [String:Any] {
        try await window.web.callAsyncJavaScript("return await window.webkit.messageHandlers.externalReview.postMessage(body)",
                                                arguments:["body":request], in:nil, contentWorld:.page) as! [String:Any]
    }
    await load(server.mainURL)
    let status = try! await post(["action":"status"])
    precondition(status["available"] as? Bool == true && status["model"] as? String == "gpt-fixture" && status.count == 2)
    _ = try! await window.web.evaluateJavaScript("location.hash = 'main'; true")
    let anchored = try! await post(["action":"status"])
    precondition(window.web.url?.fragment == "main" && anchored["available"] as? Bool == true)
    let message:[String:Any] = ["action":"review","payload":payload]
    for decision in [NSApplication.ModalResponse.alertFirstButtonReturn, .alertSecondButtonReturn] {
        Task { @MainActor in
            while window.window?.attachedSheet == nil { try! await Task.sleep(for:.milliseconds(20)) }
            window.window!.endSheet(window.window!.attachedSheet!, returnCode:decision)
        }
        let reply = try! await post(message)
        if decision == .alertFirstButtonReturn {
            precondition(reply["error"] != nil && SyntheticResponse.calls == 0)
        } else {
            precondition(reply["answer"] as? String == "Synthetic result" && SyntheticResponse.calls == 1)
        }
    }
    await load(server.mainURL.appending(queryItems:[URLQueryItem(name:"mode",value:"other")]))
    let withQuery = try? await post(["action":"status"])
    precondition(withQuery == nil)
    await load(server.baseURL.appendingPathComponent("lab/videobench/tools.html"))
    let offPath = try? await post(["action":"status"])
    precondition(offPath == nil)
    print("PASS capability, main-player status, native cancellation, send once and off-path denial")
    for (status,text) in [(200,"synthetic-test-only"), (403,"diagnostics"), (429,"diagnostics"), (302,"diagnostics")] {
        SyntheticResponse.status = status; SyntheticResponse.answer = text
        let reply = await review.send(valid)
        precondition(reply["error"] != nil && reply["answer"] == nil && !reply["error"]!.contains(text))
    }
    print("PASS fixed mock destination, provider errors, no key disclosure")
    server.stop(); exit(0)
}
app.run()
