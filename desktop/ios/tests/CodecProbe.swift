#if VB_MOBILE_PROOF && targetEnvironment(simulator)
import Foundation
import WebKit

@MainActor
final class CodecProbe: NSObject, WKScriptMessageHandler {
    private static let name = "vbMobileProof"

    private let mainURL: URL
    init(_ url: URL) { self.mainURL = url }
    static func install(_ configuration: WKWebViewConfiguration, _ url: URL) {
        configuration.userContentController.add(CodecProbe(url), name: name)
    }

    private static func labPort(_ url: URL?) -> Int? {
        guard let url,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "http", parts.host == "127.0.0.1",
              parts.user == nil, parts.password == nil,
              parts.percentEncodedPath.hasSuffix("/lab/videobench/index.html")
        else { return nil }
        return parts.port ?? 80
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard message.name == Self.name, frame.isMainFrame, frame.request.url == mainURL, message.webView?.url == mainURL,
              let port = Self.labPort(frame.request.url),
              Self.labPort(message.webView?.url) == port,
              origin.protocol == "http", origin.host == "127.0.0.1",
              origin.port == port || (origin.port == 0 && port == 80),
              let record = message.body as? [String: Any],
              let synthetic = record["synthetic"] as? NSNumber,
              CFGetTypeID(synthetic) == CFBooleanGetTypeID(), synthetic.boolValue,
              JSONSerialization.isValidJSONObject(record),
              let documents = FileManager.default.urls(for: .documentDirectory,
                                                        in: .userDomainMask).first
        else { return }

        let file = documents.appendingPathComponent("codec.ndjson")
        do {
            var line = try JSONSerialization.data(withJSONObject: record)
            line.append(0x0A)
            if !FileManager.default.fileExists(atPath: file.path) {
                try line.write(to: file, options: .withoutOverwriting)
                return
            }
            let handle = try FileHandle(forWritingTo: file)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: line)
        } catch {
            NSLog("CodecProbe could not append a test record")
        }
    }
}
#endif
