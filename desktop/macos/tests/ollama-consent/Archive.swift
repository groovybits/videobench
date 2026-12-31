// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@MainActor enum FakeService {
    nonisolated static let prefix = Data(repeating:97,count:1_048_576)
    nonisolated static let payload = prefix + Data("bc".utf8)
    static var starts = 0, stops = 0, probes = 0
    static var active = false
    static let root = URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
        .appendingPathComponent("generated-archive",isDirectory:true)
    static var files: [String] {
        (try? FileManager.default.contentsOfDirectory(atPath:root.path)) ?? []
    }
}

final class ArchiveProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var mode = ""
    private static var count = 0
    static var requests:Int { lock.lock(); defer { lock.unlock() }; return count }
    static func set(_ value:String) { lock.lock(); mode = value; lock.unlock() }
    override class func canInit(with request:URLRequest) -> Bool { true }
    override class func canonicalRequest(for request:URLRequest) -> URLRequest { request }
    override func startLoading() {
        precondition(request.url?.absoluteString == "https://archive.invalid/fake")
        Self.lock.lock()
        let mode = Self.mode
        Self.count += 1
        Self.lock.unlock()
        let response = HTTPURLResponse(url:request.url!, statusCode:200, httpVersion:nil,
                                       headerFields:["Content-Length":"1048578","Content-Type":"application/zip"])!
        client!.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client!.urlProtocol(self,didLoad:FakeService.prefix)
        if mode == "pause" { return }
        client!.urlProtocol(self,didLoad:Data((mode == "corrupt" ? "bd" : "bc").utf8))
        client!.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
