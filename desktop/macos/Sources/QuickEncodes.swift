// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// The window retains only the private folder and native grants. WebKit gets
// the bounded movie bytes once, without a filesystem path or an HTTP endpoint.
final class QuickEncodes {
    static let limit = 48 * 1024 * 1024
    private let folder: URL
    private(set) var files: [Pick] = []

    init() throws {
        folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("GroovyVideoBench-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                 attributes: [.posixPermissions: 0o700])
    }
    deinit { try? FileManager.default.removeItem(at: folder) }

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
                        ["PATH=" + bin.path, "HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"], folder)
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
