// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin

// Each encoder writes a tiny atomic snapshot in its own private folder.
// The page supplies only a request ID, never a pathname.
final class EncodeProgress {
    let requestID: Int
    private let file: URL
    private let count: Int

    init(folder: URL, requestID: Int, count: Int) {
        self.file = folder.appendingPathComponent("progress.json")
        self.requestID = requestID
        self.count = count
    }

    // WebKit and JSON both bridge true/false as NSNumber. Reject those,
    // fractions and integers that JavaScript cannot represent exactly.
    static func integer(_ value: Any?, minimum: Int = 1) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let i = number as? Int, (minimum...9_007_199_254_740_991).contains(i) else { return nil }
        return i
    }

    func snapshot() -> [String:Any]? {
        let fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(),
              info.st_nlink == 1, (1...1024).contains(info.st_size),
              let bytes = try? handle.read(upToCount: 1025), bytes.count == info.st_size,
              let row = try? JSONSerialization.jsonObject(with: bytes) as? [String:Any], row.count == 6,
              let stage = row["stage"] as? String, ["reading","encoding","checking","loading"].contains(stage),
              (1...6).contains(count), Self.integer(row["variants"]) == count,
              let variant = Self.integer(row["variant"]), variant <= count,
              let frame = Self.integer(row["frame"], minimum: 0),
              let elapsed = Self.integer(row["elapsedUs"], minimum: 0) else { return nil }
        let duration: Any
        if row["durationUs"] is NSNull { duration = NSNull() }
        else if let us = Self.integer(row["durationUs"]) { duration = us }
        else { return nil }
        return ["stage":stage, "variant":variant, "variants":count, "frame":frame,
                "elapsedUs":elapsed, "durationUs":duration]
    }
}

// The window retains only the private folder and native grants. WebKit gets
// the bounded movie bytes once, without a filesystem path or an HTTP endpoint.
final class QuickEncodes {
    static let limit = 48 * 1024 * 1024
    private let folder: URL
    private(set) var files: [Pick] = []

    init() throws {
        folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("VideoBench-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                 attributes: [.posixPermissions: 0o700])
    }
    deinit { try? FileManager.default.removeItem(at: folder) }

    func progress(requestID: Int, count: Int) -> EncodeProgress {
        EncodeProgress(folder: folder, requestID: requestID, count: count)
    }

    static func settings(_ value: Any?) throws -> Data {
        guard let input = value as? [String:Any], input["schema"] as? String == "videobench.sweep.v1",
              let variants = input["variants"] as? [[String:Any]], (1...6).contains(variants.count),
              JSONSerialization.isValidJSONObject(input) else { throw VMAFJob.Failure.invalid }
        let json = try JSONSerialization.data(withJSONObject: input)
        guard json.count <= 8192 else { throw VMAFJob.Failure.invalid }
        return json
    }

    func run(master: Pick, settings: Data, directory: URL, task: VMAFJob) throws -> [[String:Any]] {
        guard master.current, ["mp4","mov"].contains(master.url.pathExtension.lowercased()),
              try master.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true,
              (1...8192).contains(settings.count) else { throw VMAFJob.Failure.invalid }
        let python = try VMAFJob.Tools.resolve("bin/python3", "python")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let bin = ffmpeg.deletingLastPathComponent()
        guard bin == probe.deletingLastPathComponent() else { throw VMAFJob.Failure.missing }
        let script = directory.appendingPathComponent("quick-encode.py")
        try settings.write(to: folder.appendingPathComponent("settings.json"), options: .withoutOverwriting)
        // The worker checks the full CLI schema before starting an encoder.
        try task.invoke([python.path, "-I", "-B", script.path, master.url.path],
                        ["PATH=" + bin.path, "HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"], folder, diagnose: true)
        guard master.current else { throw VMAFJob.Failure.invalid }
        let output = folder.appendingPathComponent("variants", isDirectory: true)
        let info = try output.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard info.isDirectory == true, info.isSymbolicLink == false else { throw VMAFJob.Failure.invalid }
        let urls = try FileManager.default.contentsOfDirectory(at: output, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "mp4" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        guard let input = try JSONSerialization.jsonObject(with: settings) as? [String:Any],
              let requested = input["variants"] as? [[String:Any]], requested.count == urls.count,
              (1...6).contains(urls.count) else { throw VMAFJob.Failure.invalid }
        var remaining = Self.limit
        var payload = [[String:Any]]()
        for url in urls {
            // FileManager can enumerate /private/var while Pick resolves to /var.
            // Require the exact same regular file without accepting a symlink.
            var entry = stat()
            guard lstat(url.path, &entry) == 0, entry.st_mode & S_IFMT == S_IFREG,
                  let pick = Pick(url), pick.device == entry.st_dev, pick.inode == entry.st_ino,
                  pick.size <= remaining,
                  let data = try? Data(contentsOf: url, options: .mappedIfSafe),
                  data.count == pick.size, pick.current else { throw VMAFJob.Failure.invalid }
            remaining -= pick.size
            files.append(pick)
            payload.append(["name":pick.label, "size":pick.size, "mime":"video/mp4",
                            "modified":Int(pick.modified.timeIntervalSince1970 * 1000),
                            "base64":data.base64EncodedString()])
        }
        return payload
    }
}
