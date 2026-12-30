// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import CryptoKit

/// File choices come only from the native picker. Read them off the UI thread.
enum CandleFiles {
    private struct Pair {
        let id: String
        let modelBytes: Int
        let modelSHA256: String
        let tokenizerBytes: Int
        let tokenizerSHA256: String
    }

    // Qwen2.5 Instruct Q4_K_M. Keep the model and tokenizer pins paired.
    private static let reviewed = [
        Pair(id: "qwen-15", modelBytes: 1_117_320_736,
             modelSHA256: "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e",
             tokenizerBytes: 7_031_645,
             tokenizerSHA256: "c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539"),
        Pair(id: "qwen-05", modelBytes: 491_400_032,
             modelSHA256: "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db",
             tokenizerBytes: 7_031_645,
             tokenizerSHA256: "c0382117ea329cdf097041132f6d735924b697924d6f6fc3945713e96ce87539")
    ]
    private enum Failure: Error { case unavailable }

    private static func localSize(_ url: URL) throws -> Int {
        guard url.isFileURL, url.host == nil || url.host == "" || url.host == "localhost",
              url.resolvingSymlinksInPath().path == url.standardizedFileURL.path else {
            throw Failure.unavailable
        }
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey,
                                                    .fileSizeKey, .isUbiquitousItemKey])
        guard info.isRegularFile == true, info.volumeIsLocal == true,
              info.isUbiquitousItem != true, let size = info.fileSize else {
            throw Failure.unavailable
        }
        return size
    }

    private static func digest(_ url: URL, size: Int) throws -> String {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        var sha = SHA256()
        var remaining = size
        while remaining > 0 {
            try Task.checkCancellation()
            guard let data = try file.read(upToCount: min(remaining, 1_048_576)), !data.isEmpty else {
                throw Failure.unavailable
            }
            sha.update(data: data)
            remaining -= data.count
        }
        guard (try file.read(upToCount: 1))?.isEmpty != false else { throw Failure.unavailable }
        return sha.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func verify(model: URL, tokenizer: URL) throws -> String {
        let modelSize = try localSize(model)
        let tokenSize = try localSize(tokenizer)
        var pairs = reviewed
        #if CANDLE_HOST_TEST
        pairs.append(Pair(id: "qwen-test", modelBytes: 3,
                          modelSHA256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
                          tokenizerBytes: 5,
                          tokenizerSHA256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"))
        #endif
        let candidates = pairs.filter { $0.modelBytes == modelSize && $0.tokenizerBytes == tokenSize }
        guard !candidates.isEmpty else { throw Failure.unavailable }
        let tokenHash = try digest(tokenizer, size: tokenSize)
        let modelHash = try digest(model, size: modelSize)
        guard let pair = candidates.first(where: { $0.modelSHA256 == modelHash && $0.tokenizerSHA256 == tokenHash }) else {
            throw Failure.unavailable
        }
        return pair.id
    }
}
