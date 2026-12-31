// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

/// Test executable only. Replaces the real URL, digest, length and URL handler.
final class ArchiveFixture: URLProtocol {
    static let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    static var body = "abc"
    static func config() -> URLSessionConfiguration {
        let result = OllamaTransfer.configuration()
        result.protocolClasses = [ArchiveFixture.self]
        return result
    }
    override class func canInit(with request:URLRequest) -> Bool { true }
    override class func canonicalRequest(for request:URLRequest) -> URLRequest { request }
    override func startLoading() {
        precondition(request.url?.absoluteString == "https://example.invalid/generated")
        let response = HTTPURLResponse(url:request.url!,statusCode:200,httpVersion:nil,headerFields:[:])!
        client!.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        for byte in Self.body.utf8 { client!.urlProtocol(self,didLoad:Data([byte])) }
        client!.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}

    static func run() async throws {
        for input in ["abc","abd","abcd","ab"] {
            body = input
            let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            precondition(FileManager.default.createFile(atPath:file.path,contents:nil))
            let handle = try FileHandle(forWritingTo:file)
            defer { try? handle.close(); try? FileManager.default.removeItem(at:file) }
            let transfer = OllamaTransfer(output:handle) { _ in }
            do {
                try await transfer.download()
                precondition(input == "abc")
                let bytes = try Data(contentsOf:file)
                precondition(bytes == Data(input.utf8))
            } catch { precondition(input != "abc", "Generated stream failed: \(error)") }
        }
        print("PASS generated archive delegate streaming and wrong digest, extra byte, short stream refusals")
    }
}
