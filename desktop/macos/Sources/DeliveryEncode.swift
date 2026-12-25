// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import JavaScriptCore

// The page can provide form values only. Run the same pure recipe generator
// as the player in a new context without a DOM, native bridge or file access.
struct DeliveryEncode {
    enum Failure: Error {
        case settings, master, destination, output, probe, encoder, deckFormat, deckLimit, deckPlayback

        static func message(_ error: Error) -> String {
            switch error {
            case VMAFJob.Failure.cancelled: return "Delivery cancelled."
            case VMAFJob.Failure.timeout: return "Delivery timed out. Try a shorter interval."
            case VMAFJob.Failure.missing: return "Install Homebrew FFmpeg on this Mac to encode a delivery."
            case Failure.deckFormat: return "For B, choose a progressive MP4 or MOV with compatible video and audio. Use Encode to folder for other delivery formats."
            case Failure.deckLimit: return "The delivery and any playback copy for B exceed 48 MiB total. Shorten the trim, lower the bitrate or use Encode to folder."
            case is PlaybackCopy.Failure: return "Could not prepare a verified AV1 playback copy. Check FFprobe and libx264, or use Encode to folder."
            case Failure.deckPlayback: return "This Mac could not decode the new copy. Try H.264 in MP4 or use Encode to folder."
            case Failure.probe: return "Could not check FFmpeg on this Mac. Try the check again."
            case Failure.encoder: return "This FFmpeg does not support the selected video encoder, pixel format or audio encoder."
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

    // Classify the resolved recipe, including defaults chosen by deliveryArgs.
    // A file export can use every delivery profile. A deck must be a single
    // progressive movie that both the native reader and the player can open.
    var supportsDeckB: Bool {
        func option(_ key: String) -> String? {
            guard let i = arguments.firstIndex(of: key), i + 1 < arguments.count else { return nil }
            return arguments[i + 1]
        }
        let mov = file == "output.mov"
        guard mov || file == "output.mp4", let filters = option("-vf"),
              !filters.contains("interlace=scan="), let pixel = option("-pix_fmt") else { return false }
        if let audio = option("-c:a") {
            guard audio == "aac" || (mov && audio == "pcm_s16le") else { return false }
        } else if !arguments.contains("-an") { return false }
        switch option("-c:v") {
        case "libx264": return pixel == "yuv420p"
        case "libx265": return pixel == "yuv420p" || pixel == "yuv420p10le"
        case "libsvtav1": return file == "output.mp4" && pixel == "yuv420p"
        case "prores_ks": return mov && (pixel == "yuv422p10le" || pixel == "yuv444p10le")
        default: return false
        }
    }

    static func supported(_ master: Pick) -> Bool {
        var info = stat()
        return !master.isPreviewProxy && ["mp4", "mov"].contains(master.url.pathExtension.lowercased()) &&
            lstat(master.url.path, &info) == 0 && info.st_flags & 0x40000000 == 0 &&
            (try? master.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal) == true && master.current
    }

    private static func ffmpeg() throws -> URL {
        try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
    }

    // Only return names used by deliveryArgs. Descriptions, diagnostics and
    // paths from the local tool must never cross the WebKit bridge.
    final class Capabilities: Sendable {
        private static let video = ["libx264", "libx265", "mpeg2video", "libsvtav1", "libvpx-vp9", "prores_ks"]
        private static let audio = ["aac", "ac3", "mp2", "pcm_s16le", "libopus"]
        private static let pixels = ["yuv420p", "yuv420p10le", "yuv422p", "yuv422p10le", "yuv444p", "yuv444p10le"]
        fileprivate let expires = DispatchTime.now() + .seconds(60)
        let encoders: [String]
        let pixelFormats: [String:[String]]
        var payload: [String:Any] { ["encoders":encoders, "pixelFormats":pixelFormats] }

        init(listing: String, help: (String) throws -> String) throws {
            let lines = listing.split(separator: "\n")
            guard lines.first == "Encoders:", let start = lines.firstIndex(of: " ------"),
                  start + 1 < lines.count else { throw Failure.probe }
            var names = Set<String>()
            for line in lines.dropFirst(start + 1) {
                let words = line.split(maxSplits: 2, whereSeparator: \.isWhitespace)
                guard words.count == 3, words[0].count == 6,
                      words[0].dropFirst().allSatisfy({ ".FSXBD".contains($0) }) else { continue }
                let name = String(words[1])
                if words[0].first == "V" && Self.video.contains(name) ||
                    words[0].first == "A" && Self.audio.contains(name) { names.insert(name) }
            }
            encoders = (Self.video + Self.audio).filter(names.contains)
            var formats = [String:[String]]()
            for name in Self.video where names.contains(name) {
                let detail = try help(name)
                guard detail.hasPrefix("Encoder \(name) [") else { throw Failure.probe }
                let line = detail.split(separator: "\n").first {
                    $0.trimmingCharacters(in: .whitespaces).hasPrefix("Supported pixel formats:")
                }
                let values = (line ?? "").split(whereSeparator: \.isWhitespace).dropFirst(3)
                formats[name] = Self.pixels.filter { values.contains(Substring($0)) }
            }
            pixelFormats = formats
        }

        func supports(_ recipe: DeliveryEncode) -> Bool {
            let args = recipe.arguments
            func option(_ key: String) -> String? {
                guard let i = args.firstIndex(of: key), i + 1 < args.count else { return nil }
                return args[i + 1]
            }
            guard let encoder = option("-c:v"), let pixel = option("-pix_fmt"),
                  pixelFormats[encoder]?.contains(pixel) == true else { return false }
            if let audio = option("-c:a") { return Self.audio.contains(audio) && encoders.contains(audio) }
            return args.contains("-an")
        }
    }

    // The shared job slot serializes checks and encodes. An explicit check
    // always refreshes. An in-place upgrade must invalidate a recent check
    // even if Homebrew resolves to the same path.
    private static let recent = NSCache<NSString, Capabilities>()
    static func capabilities() throws -> Capabilities {
        try probe(ffmpeg(), refresh: true)
    }

    private static func identity(_ tool: URL) throws -> NSString {
        var info = stat()
        guard lstat(tool.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { throw Failure.probe }
        let changed = info.st_ctimespec
        return "\(info.st_dev):\(info.st_ino):\(changed.tv_sec):\(changed.tv_nsec)" as NSString
    }

    private static func probe(_ tool: URL, refresh: Bool) throws -> Capabilities {
        let key = try identity(tool)
        if !refresh, let cached = recent.object(forKey: key), cached.expires > .now() {
            return cached
        }
        recent.removeAllObjects()
        let deadline = DispatchTime.now() + .seconds(5)
        let listing = try inspect(tool, encoder: nil, until: deadline)
        let result = try Capabilities(listing: listing) { encoder in
            try inspect(tool, encoder: encoder, until: deadline)
        }
        guard try identity(tool) == key else { throw Failure.probe }
        recent.setObject(result, forKey: key)
        return result
    }

    // No input or output files, inherited environment or page-supplied
    // arguments. Bound all seven possible queries by one deadline.
    private static func inspect(_ tool: URL, encoder: String?, until deadline: DispatchTime) throws -> String {
        guard DispatchTime.now() < deadline else { throw Failure.probe }
        let query = encoder.map { ["-h", "encoder=" + $0] } ?? ["-encoders"]
        let command = [tool.path, "-nostdin", "-hide_banner"] + query
        let output = Pipe(), fd = output.fileHandleForReading.fileDescriptor
        var actions: posix_spawn_file_actions_t?
        var attrs: posix_spawnattr_t?
        guard posix_spawn_file_actions_init(&actions) == 0 else { throw Failure.probe }
        defer { posix_spawn_file_actions_destroy(&actions) }
        guard posix_spawnattr_init(&attrs) == 0 else { throw Failure.probe }
        defer { posix_spawnattr_destroy(&attrs) }
        guard posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawnattr_setpgroup(&attrs, 0) == 0,
              posix_spawn_file_actions_addchdir_np(&actions, "/") == 0,
              posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0) == 0,
              posix_spawn_file_actions_adddup2(&actions, output.fileHandleForWriting.fileDescriptor, STDOUT_FILENO) == 0,
              posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0) == 0,
              fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else { throw Failure.probe }
        var argv = command.map { strdup($0) } + [nil]
        var envp = [strdup("LC_ALL=C"), nil]
        defer { for p in argv + envp { free(p) } }
        var pid: pid_t = 0
        guard !argv.dropLast().contains(nil), envp[0] != nil,
              posix_spawn(&pid, tool.path, &actions, &attrs, &argv, &envp) == 0 else { throw Failure.probe }
        defer {
            if pid > 0 {
                kill(-pid, SIGKILL)
                while waitpid(pid, nil, 0) < 0 && errno == EINTR {}
            }
            try? output.fileHandleForReading.close()
        }
        try? output.fileHandleForWriting.close()
        var data = Data(), bytes = [UInt8](repeating: 0, count: 8192)
        while DispatchTime.now() < deadline {
            let n = Darwin.read(fd, &bytes, bytes.count)
            if n > 0 {
                guard data.count + n <= 65536 else { throw Failure.probe }
                data.append(contentsOf: bytes.prefix(n))
                continue
            }
            if n == 0 {
                var status: Int32 = 0
                let result = waitpid(pid, &status, WNOHANG)
                if result > 0 || (result < 0 && errno != EINTR) {
                    pid = 0
                    guard result > 0, status == 0, let text = String(data: data, encoding: .utf8)
                    else { throw Failure.probe }
                    return text
                }
            } else if errno != EAGAIN && errno != EINTR { throw Failure.probe }
            usleep(5_000)
        }
        throw Failure.probe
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

    // Keep the finished file outside the normal picker queue. The grant
    // becomes B only after the player has decoded and selected this File.
    struct Replacement {
        private let master: Pick
        let file: Pick
        fileprivate init(master: Pick, file: Pick) {
            self.master = master
            self.file = file
        }

        func selected(_ request: [String:Any], source: Pick?) -> Pick? {
            guard request.count == 6, request["op"] as? String == "select",
                  request["source"] as? String == "delivery",
                  request["side"] as? String == "b", file.matches(request),
                  master.identity == source?.identity, master.current, file.current else { return nil }
            return file
        }
    }

    func prepareDeckB(master: Pick, task: VMAFJob) throws -> (Replacement, [String:Any]) {
        guard supportsDeckB else { throw Failure.deckFormat }
        let ext = file == "output.mov" ? "mov" : "mp4"
        let name = "VideoBench-B-" + UUID().uuidString + "." + ext
        let stage = try encode(master: master, parent: FileManager.default.temporaryDirectory,
                               task: task, deckName: name)
        // Retain the actual delivery for scoring, tape saves and download.
        // Only AV1 may need a separate, timing-verified playback grant.
        guard let output = Pick(stage.path.appendingPathComponent(name), retaining: stage) else { throw Failure.output }
        guard output.size <= QuickEncodes.limit else { throw Failure.deckLimit }
        let pick = arguments.contains("libsvtav1") ? try PlaybackCopy.prepare(output, task: task) : output
        guard pick.size <= QuickEncodes.limit - (pick.original?.size ?? 0) else { throw Failure.deckLimit }
        do {
            let reader = try MovieReader(url: pick.url, startUs: 0, endUs: 7 * 24 * 3600 * 1_000_000,
                                         width: 64, height: 36)
            defer { reader.cancel() }
            guard try reader.next() != nil else { throw Failure.deckPlayback }
        } catch { throw Failure.deckPlayback }
        var payload = try deckPayload(pick)
        if let original = pick.original { payload["original"] = try deckPayload(original) }
        guard master.current, pick.current else { throw Failure.output }
        return (Replacement(master: master, file: pick), payload)
    }

    private func deckPayload(_ pick: Pick) throws -> [String:Any] {
        let fd = open(pick.url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.output }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(),
              info.st_nlink == 1, info.st_dev == pick.device, info.st_ino == pick.inode,
              info.st_size == pick.size else { throw Failure.output }
        guard let bytes = try handle.read(upToCount: pick.size + 1), bytes.count == pick.size,
              pick.current else { throw Failure.output }
        return ["name":pick.url.lastPathComponent, "size":pick.size,
                "mime":pick.url.pathExtension == "mov" ? "video/quicktime" : "video/mp4",
                "modified":Int(pick.modified.timeIntervalSince1970 * 1000), "base64":bytes.base64EncodedString()]
    }

    func run(master: Pick, parent: URL, task: VMAFJob) throws -> Staged {
        try encode(master: master, parent: parent, task: task, deckName: nil)
    }

    private func encode(master: Pick, parent: URL, task: VMAFJob, deckName: String?) throws -> Staged {
        guard Self.supported(master) else { throw Failure.master }
        let tool = try Self.ffmpeg()
        // FFmpeg can silently substitute a different pixel format. Check the
        // actual encoder before making a destination or opening the master.
        guard try Self.probe(tool, refresh: false).supports(self) else { throw Failure.encoder }
        guard master.current else { throw Failure.master }
        let stage = try Staged(parent: parent, file: deckName ?? file)
        var output = arguments
        if let deckName {
            // A size-limited FFmpeg process may still exit successfully. A
            // one-byte sentinel ensures its truncated movie cannot become B.
            output.removeLast()
            output += ["-fs", String(QuickEncodes.limit + 1), deckName]
        }
        // Force the permitted demuxer, including for a remuxed TS program.
        // Never autodetect playlists or enable external QuickTime data references.
        let command = [tool.path, "-nostdin", "-hide_banner", "-n", "-protocol_whitelist", "file",
                       "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", master.url.path]
        try task.invoke(command + output, ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path,
                        "LC_ALL=C"], stage.path, timeoutSeconds: 6 * 60 * 60)
        guard master.current else { throw Failure.master }
        try stage.verify()
        return stage
    }
}
