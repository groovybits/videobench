// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import JavaScriptCore

// The page can provide form values only. Run the same pure recipe generator
// as the player in a new context without a DOM, native bridge or file access.
struct DeliveryEncode {
    enum Failure: Error {
        case settings, master, destination, output

        static func message(_ error: Error) -> String {
            switch error {
            case VMAFJob.Failure.cancelled: return "Delivery cancelled."
            case VMAFJob.Failure.timeout: return "Delivery timed out. Try a shorter interval."
            case VMAFJob.Failure.missing: return "Install Homebrew FFmpeg on this Mac to encode a delivery."
            case Failure.master: return "Choose a local MP4 or MOV in A. For a TS, choose a program with a lossless copy."
            case Failure.settings: return "Check the delivery settings and selected format."
            case Failure.destination: return "Choose a writable local folder and check free space."
            default: return "Delivery failed. Check the selected streams, encoder support and free space."
            }
        }
    }

    private let arguments: [String]
    let file: String

    init(settings: Any?, player: Data) throws {
        guard let values = settings as? [String:String], values.count <= 64,
              values.allSatisfy({ key, value in
                  key.range(of: #"^[A-Za-z][A-Za-z0-9_]{0,47}\z"#, options: .regularExpression) != nil &&
                  value.utf8.count <= 80 && !value.utf8.contains(0)
              }),
              let json = try? JSONSerialization.data(withJSONObject: values), json.count <= 8192,
              let text = String(data: json, encoding: .utf8), let script = String(data: player, encoding: .utf8)
        else { throw Failure.settings }
        let parts = script.components(separatedBy: "\n// BEGIN DELIVERY ARGS\n")
        guard parts.count == 2 else { throw Failure.settings }
        let body = parts[1].components(separatedBy: "\n// END DELIVERY ARGS\n")
        guard body.count == 2, body[0].hasPrefix("function deliveryArgs("),
              let context = JSContext(),
              let validator = context.evaluateScript("(" + body[0] + ")"), context.exception == nil,
              let obj = context.objectForKeyedSubscript("JSON")?.invokeMethod("parse", withArguments: [text]),
              let result = validator.call(withArguments: [obj]), context.exception == nil, result.isArray,
              let args = result.toArray() as? [String], (11...160).contains(args.count),
              args.starts(with: ["ffmpeg", "-hide_banner", "-n", "-protocol_whitelist", "file", "-i", "input.mov", "-map"]),
              args.filter({ $0 == "input.mov" }).count == 1, args.filter({ $0 == "-i" }).count == 1,
              !args.contains("-y"), args.allSatisfy({ $0.utf8.count <= 1024 && !$0.utf8.contains(0) }),
              let output = args.last,
              ["output.mp4", "output.mov", "output.ts", "output.mxf", "output.webm", "output.m3u8"].contains(output)
        else { throw Failure.settings }
        arguments = Array(args.dropFirst(7))
        file = output
    }

    static func supported(_ master: Pick) -> Bool {
        var info = stat()
        return !master.isPreviewProxy && ["mp4", "mov"].contains(master.url.pathExtension.lowercased()) &&
            lstat(master.url.path, &info) == 0 && info.st_flags & 0x40000000 == 0 &&
            (try? master.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal) == true && master.current
    }

    // Keep partial segments private. Only the still-current main-thread job
    // may publish the complete directory after the process exits successfully.
    final class Staged {
        let path: URL
        private let destination: URL
        private let file: String
        private var count = 0
        private var owned = false

        init(parent: URL, file: String) throws {
            guard parent.isFileURL,
                  let info = try? parent.resourceValues(forKeys: [.volumeIsLocalKey, .isDirectoryKey]),
                  info.isDirectory == true, info.volumeIsLocal == true else { throw Failure.destination }
            let root = parent.resolvingSymlinksInPath(), id = UUID().uuidString
            path = root.appendingPathComponent(".videobench-delivery-" + id, isDirectory: true)
            destination = root.appendingPathComponent("VideoBench Delivery " + id, isDirectory: true)
            self.file = file
            guard mkdir(path.path, 0o700) == 0 else { throw Failure.destination }
            owned = true
        }

        deinit {
            if owned { try? FileManager.default.removeItem(at: path) }
        }

        fileprivate func verify() throws {
            let names = try FileManager.default.contentsOfDirectory(atPath: path.path)
            guard names.contains(file) else { throw Failure.output }
            let hls = file == "output.m3u8"
            for name in names {
                let entry = path.appendingPathComponent(name)
                var info = stat()
                guard lstat(entry.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                      info.st_nlink == 1, info.st_size > 0,
                      name == file || (hls && (name == "output-init.mp4" ||
                          name.range(of: #"^output-[0-9]{5,}\.(ts|m4s)\z"#, options: .regularExpression) != nil))
                else { throw Failure.output }
            }
            if hls {
                let playlist = path.appendingPathComponent(file)
                guard names.count > 1, let size = try playlist.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                      size <= 32 * 1024 * 1024 else { throw Failure.output }
                let lines = try String(contentsOf: playlist, encoding: .utf8).split(separator: "\n")
                let segments = lines.filter { !$0.hasPrefix("#") }.map(String.init)
                guard lines.first == "#EXTM3U", lines.last == "#EXT-X-ENDLIST", !segments.isEmpty,
                      Set(segments) == Set(names).subtracting([file, "output-init.mp4"]) else { throw Failure.output }
            }
            count = names.count
        }

        func publish() throws -> [String:Any] {
            guard count > 0, owned, renamex_np(path.path, destination.path, UInt32(RENAME_EXCL)) == 0
            else { throw Failure.destination }
            owned = false
            return ["folder":destination.lastPathComponent, "file":file, "files":count]
        }
    }

    func run(master: Pick, parent: URL, task: VMAFJob) throws -> Staged {
        guard Self.supported(master) else { throw Failure.master }
        let tool = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        let stage = try Staged(parent: parent, file: file)
        // Force the permitted demuxer, including for a remuxed TS program.
        // Never autodetect playlists or enable external QuickTime data references.
        let command = [tool.path, "-nostdin", "-hide_banner", "-n", "-protocol_whitelist", "file",
                       "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", master.url.path]
        try task.invoke(command + arguments, ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path,
                        "LC_ALL=C"], stage.path, timeoutSeconds: 6 * 60 * 60)
        guard master.current else { throw Failure.master }
        try stage.verify()
        return stage
    }
}
