// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin

// One private recording, never a page-selected path. The bridge serializes
// writes and waits for the final validation before permitting selection.
final class CameraTake {
    static let chunkSize = 384 * 1024
    static let limit = 256 * 1024 * 1024
    let token = UUID().uuidString
    private let side: String
    private let name: String
    private let stamp: Int
    private let size: Int
    private let directory: URL
    private var written = 0
    private var storage: Storage?
    private var ready: Pick?

    // A worker may still own a file when AppKit terminates. Scope all
    // recording folders to this process so shutdown can unlink them even
    // before the last validation callback returns to the main queue.
    private static let session: URL? = {
        let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("VideoBench-Takes-" + UUID().uuidString, isDirectory: true)
        return mkdir(root.path, 0o700) == 0 ? root : nil
    }()

    static func drainOnQuit() {
        if let session { try? FileManager.default.removeItem(at: session) }
    }

    convenience init?(_ data: [String: Any]) {
        guard let session = Self.session else { return nil }
        self.init(data, in: session)
    }

    init?(_ data: [String: Any], in directory: URL) {
        guard directory.isFileURL, data.count == 5, data["op"] as? String == "startTake",
              let side = data["side"] as? String, side == "a" || side == "b",
              let kind = data["kind"] as? String, kind == "camera" || kind == "screen",
              let stamp = EncodeProgress.integer(data["stamp"]), (1_000_000_000_000...9_999_999_999_999).contains(stamp),
              let size = EncodeProgress.integer(data["size"]), (16...Self.limit).contains(size)
        else { return nil }
        self.side = side
        self.stamp = stamp
        self.size = size
        self.directory = directory
        name = "\(kind)-\(stamp).mp4"
    }

    // Keep the directory alive for exactly as long as the last Pick or job.
    private final class Storage {
        let folder: URL
        let url: URL
        let file: FileHandle

        init(_ name: String, in directory: URL) throws {
            folder = directory.resolvingSymlinksInPath()
                .appendingPathComponent("VideoBench-" + UUID().uuidString, isDirectory: true)
            url = folder.appendingPathComponent(name)
            guard mkdir(folder.path, 0o700) == 0 else { throw CocoaError(.fileWriteUnknown) }
            let fd = open(url.path, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
            guard fd >= 0 else {
                try? FileManager.default.removeItem(at: folder)
                throw CocoaError(.fileWriteUnknown)
            }
            file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        }

        deinit { try? FileManager.default.removeItem(at: folder) }
    }

    // Reject truncated boxes even if a fast-start movie still has a decodable
    // first picture. Accept both ordinary and fragmented MediaRecorder MP4s.
    private func checkMovie(_ file: FileHandle) throws {
        let invalid = CocoaError(.fileReadCorruptFile)
        var offset = 0, count = 0
        var movie = false, media = false
        while offset < size {
            try file.seek(toOffset: UInt64(offset))
            guard count < 16_384, let head = try file.read(upToCount: 16), head.count >= 8 else { throw invalid }
            let type = String(decoding: head[4..<8], as: UTF8.self)
            var length = Int(head.prefix(4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) })
            if offset == 0 {
                guard type == "ftyp", length >= 16, length % 4 == 0, head.count == 16,
                      ["isom","iso2","iso3","iso4","iso5","iso6","iso7","iso8","iso9","mp41","mp42","avc1","hvc1"]
                        .contains(String(decoding: head[8..<12], as: UTF8.self))
                else { throw invalid }
            }
            if length == 0 { length = size - offset }
            if length == 1 {
                guard head.count == 16, head[8..<12].allSatisfy({ $0 == 0 }) else { throw invalid }
                length = Int(head.suffix(4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) })
                guard length >= 16 else { throw invalid }
            }
            guard length >= 8, length <= size - offset else { throw invalid }
            movie = movie || type == "moov"
            media = media || type == "mdat"
            offset += length
            count += 1
        }
        guard movie && media else { throw invalid }
    }

    func append(_ data: [String: Any]) throws {
        let invalid = CocoaError(.fileReadCorruptFile)
        let length = min(size - written, Self.chunkSize)
        guard length > 0, data.count == 4, data["op"] as? String == "appendTake",
              data["token"] as? String == token, EncodeProgress.integer(data["offset"], minimum: 0) == written,
              let text = data["data"] as? String, text.utf8.count == ((length + 2) / 3) * 4,
              let bytes = Data(base64Encoded: text), bytes.count == length, bytes.base64EncodedString() == text
        else { throw invalid }
        if written == 0 {
            guard bytes[4..<8].elementsEqual("ftyp".utf8) else { throw invalid }
            storage = try Storage(name, in: directory)
        }
        guard let storage else { throw invalid }
        try storage.file.write(contentsOf: bytes)
        written += length
        guard written == size else { return }
        try checkMovie(storage.file)
        var times = Array(repeating: timeval(tv_sec: stamp / 1000, tv_usec: Int32(stamp % 1000 * 1000)), count: 2)
        var info = stat()
        guard futimes(storage.file.fileDescriptor, &times) == 0, fstat(storage.file.fileDescriptor, &info) == 0,
              info.st_nlink == 1, info.st_size == size else { throw invalid }
        try storage.file.close()
        guard let pick = Pick(storage.url, retaining: storage), pick.size == size,
              pick.device == info.st_dev, pick.inode == info.st_ino else { throw invalid }
        // Use the same external-reference restrictions and picture limits as
        // comparison. Metadata alone would allow a broken or audio-only file.
        let reader = try MovieReader(url: pick.url, startUs: 0, endUs: 5_000_000, width: 16, height: 16)
        guard try reader.next() != nil, pick.current else { throw invalid }
        ready = pick
    }

    func selected(_ data: [String: Any]) -> Pick? {
        guard data.count == 4, data["op"] as? String == "select", data["source"] as? String == "take",
              data["side"] as? String == side, data["token"] as? String == token,
              let pick = ready, pick.current else { return nil }
        ready = nil
        return pick
    }
}
