// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import JavaScriptCore
import AVFoundation
import os

// The page can provide form values only. Run the same pure recipe generator
// as the player in a new context without a DOM, native bridge or file access.
struct DeliveryEncode {
    enum Failure: Error {
        case av1Review, savedReviewCheck, savedReviewLimit, partial, settings, master, destination, output, deliveryAudio, probe, encoder, deckFormat, deckLimit, deckPlayback
        case aacTiming, sourceTiming, sourceTools
        case missingAudioTrack(Int)
        case exhaustedAudioTrack(Int)
        case unknownSpeakerLayout(Int)

        static func message(_ error: Error) -> String {
            switch error {
            case VMAFJob.Failure.cancelled: return "Delivery cancelled."
            case VMAFJob.Failure.timeout: return "Delivery timed out. Try a shorter interval."
            case VMAFJob.Failure.missing: return "Install Homebrew FFmpeg on this Mac to encode a delivery."
            case Failure.av1Review: return "AV1 review needs a fixed rate, 8-bit limited BT.709 and compatible FFmpeg. Choose AAC with a present track or switch audio off. B is unchanged."
            case Failure.savedReviewCheck:
                return "The AV1 MP4 did not pass review. Use up to HD, 120 s, 3,600 pictures, 4 MiB per video sample and 256 MiB in total. Try a shorter clip or lower bitrate. Nothing saved. B is unchanged."
            case Failure.savedReviewLimit: return "Saved AV1 review needs a file up to 256 MiB. Shorten the clip or lower the bitrate. Nothing saved. B is unchanged."
            case Failure.partial: return "Could not finish and verify a partial MP4. Nothing saved. B is unchanged."
            case Failure.deckFormat: return "For B, choose progressive MP4, MOV, supported HLS or MPEG-TS (H.264 or HEVC). Other formats can go to a folder."
            case Failure.deckLimit: return "The delivery and any playback copy for B exceed 48 MiB total. Shorten the trim, lower the bitrate or use Encode to folder."
            case is PlaybackCopy.Failure: return "Could not prepare a verified AV1 playback copy. Check FFprobe and libx264, or use Encode to folder."
            case Failure.deckPlayback: return "This Mac could not decode the new copy. Try H.264 in MP4 or use Encode to folder."
            case let Failure.missingAudioTrack(index):
                return "This recording has no audio track \(index). Choose an available track or turn audio off. Nothing was saved."
            case let Failure.exhaustedAudioTrack(index):
                return "Audio track \(index) has ended by the chosen start. Choose an earlier start, another track, or turn audio off. Nothing was saved."
            case let Failure.unknownSpeakerLayout(index):
                return "Audio track \(index) has no known speaker layout. Choose a track with a known speaker layout or turn audio off. Nothing was saved."
            case Failure.sourceTiming:
                return "Cannot preserve every picture time and the final duration at Source fps. Choose a fixed rate only if conversion is acceptable. No folder was saved."
            case Failure.sourceTools:
                return "Source fps needs FFmpeg with passthrough and the demuxer time base. Check the local FFmpeg installation. No folder was saved."
            case Failure.aacTiming: return "Could not verify the exported AAC duration. No folder was saved."
            case Failure.deliveryAudio: return "The delivery changed the selected audio tracks or language. No folder was saved."
            case Failure.probe: return "Could not check FFmpeg on this Mac. Try the check again."
            case Failure.encoder: return "This FFmpeg cannot write the selected format, encoder, pixel format or text track."
            case Failure.master: return "Choose a local MP4 or MOV in A. For a TS, choose a program with a lossless copy."
            case Failure.settings: return "Check the delivery settings and selected format."
            case Failure.destination: return "Choose a writable local folder and check free space."
            default: return "Delivery failed. Check the selected streams, encoder support and free space."
            }
        }
    }

    private let arguments: [String]
    private let sourceCadence: Bool
    let file: String
    let supportsAV1Review: Bool
    private let savedReviewPlan: SavedReview?
    var supportsSavedAV1Review: Bool { savedReviewPlan != nil }

    // The application owns these requirements. A page cannot supply a file
    // path, a verification result or a command to run on the finished movie.
    private struct SavedReview {
        static let limit = 256 * 1024 * 1024
        let width, height: Int?
        let fps: String
        let audioChannels, audioHz: Int?

        init?(_ values: [String:String]) {
            guard let fps = values["fps"] else { return nil }
            self.fps = fps
            let size = values["size"] ?? "1920x1080"
            if size == "source" {
                // Rotation and crop can change the size. Validate the actual
                // dimensions after encoding instead of guessing from A.
                width = nil
                height = nil
            } else {
                let sides = size.split(separator: "x")
                guard sides.count == 2, let w = Int(sides[0]), let h = Int(sides[1]),
                      (320...1920).contains(max(w,h)), (180...1080).contains(min(w,h)),
                      max(w,h) <= 4 * min(w,h) else { return nil }
                width = w
                height = h
            }
            if values["audio"] == "none" {
                audioChannels = nil
                audioHz = nil
            } else {
                guard let count = Int(values["channels"] ?? "2"),
                      let rate = Int(values["audioHz"] ?? "48000") else { return nil }
                audioChannels = count
                audioHz = rate
            }
        }
    }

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
        sourceCadence = values["fps"] == "source" && (values["scan"] ?? "progressive") == "progressive"
        // Review is an explicit request for a new encode. Keep presets, saved
        // recipes, ordinary MP4 delivery and source-timed video unchanged.
        supportsAV1Review = output == "output.mp4" && values["codec"] == "av1" &&
            values["fps"].map { ["24000/1001","24","25","30000/1001","30","50","60000/1001","60"].contains($0) } == true &&
            values["color"] == "bt709" && values["range"] == "limited" &&
            (values["scan"] ?? "progressive") == "progressive" &&
            (values["pixel"] ?? "yuv420p") == "yuv420p" && values["captions"] != "text" &&
            (values["audio"] == "none" || ((values["audio"] ?? "aac") == "aac" &&
              ["1","2"].contains(values["channels"] ?? "2") && ["44100","48000"].contains(values["audioHz"] ?? "48000")))
        savedReviewPlan = supportsAV1Review ? SavedReview(values) : nil
    }

    // Classify the resolved recipe, including defaults chosen by deliveryArgs.
    // A file export can use every delivery profile. A deck must be a single
    // progressive movie that both the native reader and the player can open.
    private func option(_ key: String) -> String? {
        guard let i = arguments.firstIndex(of: key), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }

    var supportsDeckB: Bool {
        (file == "output.mov" || file == "output.mp4") && playableRecipe
    }

    var supportsPartial: Bool {
        file == "output.mp4" && playableRecipe && option("-c:v") == "libx264" && option("-c:s") == nil
    }

    // A private pipe per opt-in delivery. Keep our read end open too, so an
    // exit racing the one-byte write cannot send SIGPIPE to the app.
    final class StopAndSave: @unchecked Sendable {
        let requestID: Int
        private let pipe = Pipe()
        fileprivate var input: FileHandle { pipe.fileHandleForReading }
        private let lock = NSLock()
        private var active = false
        private var until: DispatchTime?
        init(requestID: Int) { self.requestID = requestID }
        fileprivate func setActive(_ value: Bool) { lock.withLock { active = value } }
        fileprivate var deadline: DispatchTime? { lock.withLock { until } }
        var available: Bool { lock.withLock { active && until == nil } }

        func request() -> Bool {
            lock.withLock {
                var quit: UInt8 = 113 // FFmpeg's interactive q, never page-supplied input.
                guard active, until == nil,
                      Darwin.write(pipe.fileHandleForWriting.fileDescriptor, &quit, 1) == 1 else { return false }
                until = .now() + .seconds(30)
                return true
            }
        }
    }

    // Save the delivery in its own folder. Only a stream copy of the
    // newly written media can cross the bridge to B.
    enum ReviewCodec: String { case h264, hevc }
    var reviewKind: String? { reviewFormat?.kind }

    private var reviewFormat: (kind: String, codec: ReviewCodec, fragmented: Bool)? {
        guard playableRecipe else { return nil }
        switch (file, option("-c:v"), option("-hls_segment_type")) {
        case ("output.m3u8", "libx264", "mpegts"): return ("hls", .h264, false)
        case ("output.m3u8", "libx265", "fmp4"): return ("hls", .hevc, true)
        case ("output.ts", "libx264", nil): return ("ts", .h264, false)
        case ("output.ts", "libx265", nil): return ("ts", .hevc, false)
        default: return nil
        }
    }

    private var playableRecipe: Bool {
        let mov = file == "output.mov"
        guard let filters = option("-vf"),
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
        private static let containers = ["mp4", "mov", "mxf", "webm", "mpegts", "hls"]
        private static let pixels = ["yuv420p", "yuv420p10le", "yuv422p", "yuv422p10le", "yuv444p", "yuv444p10le"]
        fileprivate let expires = DispatchTime.now() + .seconds(60)
        let encoders: [String]
        let muxers: [String]
        let pixelFormats: [String:[String]]
        let av1Review: Bool
        // Advertise this operation independently. Older hosts can review a
        // direct B encode but cannot verify a staged file before saving.
        var av1ReviewFileB: Bool { av1Review }
        var payload: [String:Any] {
            ["schema":"videobench.delivery-capabilities.v1", "encoders":encoders,
             "pixelFormats":pixelFormats, "muxers":muxers, "av1Review":av1Review,
             "av1ReviewFileB":av1ReviewFileB]
        }

        init(listing: String, formats: String, filters: () -> String = { "" }, help: (String) throws -> String) throws {
            let outputs = formats.split(separator: "\n").compactMap { line -> String? in
                let words = line.split(maxSplits:2, whereSeparator: \.isWhitespace)
                guard words.count == 3, words[0] == "E" else { return nil }
                return String(words[1])
            }
            guard !outputs.isEmpty else { throw Failure.probe }
            muxers = Self.containers.filter(outputs.contains)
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
                    words[0].first == "A" && Self.audio.contains(name) ||
                    words[0].first == "S" && name == "mov_text" { names.insert(name) }
            }
            encoders = (Self.video + Self.audio + ["mov_text"]).filter(names.contains)
            var formats = [String:[String]]()
            var svtOptions = false
            for name in Self.video where names.contains(name) {
                let detail = try help(name)
                if name == "libsvtav1" { svtOptions = detail.contains("-svtav1-params ") }
                guard detail.hasPrefix("Encoder \(name) [") else { throw Failure.probe }
                let line = detail.split(separator: "\n").first {
                    $0.trimmingCharacters(in: .whitespaces).hasPrefix("Supported pixel formats:")
                }
                let values = (line ?? "").split(whereSeparator: \.isWhitespace).dropFirst(3)
                formats[name] = Self.pixels.filter { values.contains(Substring($0)) }
            }
            pixelFormats = formats
            av1Review = svtOptions && outputs.contains("tee") && outputs.contains("mp4") &&
                formats["libsvtav1"]?.contains("yuv420p") == true &&
                filters().split(whereSeparator: \.isWhitespace).contains("extract_extradata")
        }

        func supports(_ recipe: DeliveryEncode) -> Bool {
            let args = recipe.arguments
            func option(_ key: String) -> String? {
                guard let i = args.firstIndex(of: key), i + 1 < args.count else { return nil }
                return args[i + 1]
            }
            guard let muxer = option("-f"), muxers.contains(muxer),
                  let encoder = option("-c:v"), let pixel = option("-pix_fmt"),
                  pixelFormats[encoder]?.contains(pixel) == true else { return false }
            if muxer == "hls", !muxers.contains(option("-hls_segment_type") == "fmp4" ? "mp4" : "mpegts") {
                return false
            }
            if let text = option("-c:s"), text != "mov_text" || !encoders.contains(text) { return false }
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
        let formats = try inspect(tool, encoder: nil, muxers: true, until: deadline)
        // Optional filter detection must not disable ordinary delivery.
        let result = try Capabilities(listing: listing, formats: formats, filters: {
            (try? inspect(tool, encoder: nil, filters: true, until: deadline)) ?? ""
        }) { encoder in
            try inspect(tool, encoder: encoder, until: deadline)
        }
        guard try identity(tool) == key else { throw Failure.probe }
        recent.setObject(result, forKey: key)
        return result
    }

    // No input or output files, inherited environment or page-supplied
    // arguments. Bound all nine possible queries by one deadline.
    private static func inspect(_ tool: URL, encoder: String?, muxers: Bool = false, filters: Bool = false, until deadline: DispatchTime) throws -> String {
        guard DispatchTime.now() < deadline else { throw Failure.probe }
        let query = encoder.map { ["-h", "encoder=" + $0] } ?? [filters ? "-bsfs" : muxers ? "-muxers" : "-encoders"]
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
    // Only our own single-program TS deliveries qualify for direct review.
    // Compare the resolved output options, both FFprobe stream lists and every
    // PAT/PMT occurrence. An unsupported table layout still permits file stats.
    struct SavedTransport {
        let service, pmt, video: Int
        let videoCodec: String
        let audio: Int?
        let audioCodec: String?

        init?(_ plan: DeliveryEncode) {
            let args = plan.arguments
            let ids = args.indices.dropLast().compactMap { args[$0] == "-streamid" ? args[$0 + 1] : nil }
            let silent = args.contains("-an")
            guard plan.file == "output.ts", plan.option("-vf")?.contains("interlace=scan=") == false,
                  let service = plan.option("-mpegts_service_id").flatMap(Int.init),
                  let pmt = plan.option("-mpegts_pmt_start_pid").flatMap(Int.init),
                  ids.count == (silent ? 1 : 2), ids[0].hasPrefix("0:"),
                  let video = Int(ids[0].dropFirst(2)),
                  let codec = plan.option("-c:v"),
                  let name = ["libx264":"h264", "libx265":"hevc", "mpeg2video":"mpeg2video"][codec]
            else { return nil }
            self.service = service
            self.pmt = pmt
            self.video = video
            videoCodec = name
            if silent {
                audio = nil
                audioCodec = nil
            } else {
                guard ids[1].hasPrefix("1:"), let pid = Int(ids[1].dropFirst(2)),
                      let sound = plan.option("-c:a"), ["aac","mp2","ac3"].contains(sound)
                else { return nil }
                audio = pid
                audioCodec = sound
            }
        }

        // The local writer places a single complete section at pointer zero.
        // Reject split sections, discontinuities and changes, even when a later
        // repetition restores the original map.
        func verify(_ file: Pick, task: VMAFJob) throws -> Bool {
            guard (1...256 * 1024 * 1024).contains(file.size), file.size % 188 == 0,
                  file.current else { return false }
            let (reader, size) = try DeliveryEncode.reviewFile(file.url)
            defer { try? reader.close() }
            guard size == file.size else { return false }
            var tables = [Int:[UInt8]](), counters = [Int:Int]()
            var remaining = size
            while remaining > 0 {
                let count = min(188 * 2048, remaining)
                guard !task.isCancelled, let bytes = try reader.read(upToCount: count),
                      bytes.count == count else { return false }
                let ok = bytes.withUnsafeBytes { (p: UnsafeRawBufferPointer) -> Bool in
                    for i in stride(from: 0, to: count, by: 188) {
                        guard p[i] == 0x47, p[i+1] & 0x80 == 0 else { return false }
                        let pid = Int(p[i+1] & 31) * 256 + Int(p[i+2])
                        guard pid == 0 || pid == pmt else { continue }
                        let cc = Int(p[i+3] & 15)
                        guard p[i+1] & 0x40 != 0, p[i+3] & 0xf0 == 0x10, p[i+4] == 0,
                              counters[pid].map({ ($0 + 1) % 16 == cc }) ?? true else { return false }
                        counters[pid] = cc
                        let payload = p[(i+5)..<(i+188)]
                        if let first = tables[pid] {
                            guard payload.elementsEqual(first) else { return false }
                        } else {
                            let section = Array(payload)
                            guard accepts(section, pat: pid == 0) else { return false }
                            tables[pid] = section
                        }
                    }
                    return true
                }
                guard ok else { return false }
                remaining -= count
            }
            return tables.count == 2 && file.current && !task.isCancelled
        }

        private func accepts(_ s: [UInt8], pat: Bool) -> Bool {
            func word(_ i: Int) -> Int { Int(s[i]) * 256 + Int(s[i+1]) }
            let end = 3 + (word(1) & 0xfff)
            guard end >= 16, end <= s.count, s[0] == (pat ? 0 : 2), s[1] & 0xf0 == 0xb0,
                  s[5] & 1 == 1, s[6] == 0, s[7] == 0, s[end...].allSatisfy({ $0 == 0xff })
            else { return false }
            var crc = UInt32.max
            for byte in s[..<end] {
                crc ^= UInt32(byte) << 24
                for _ in 0..<8 { crc = (crc << 1) ^ (crc >> 31 == 0 ? 0 : 0x04c11db7) }
            }
            guard crc == 0 else { return false }
            if pat { return end == 16 && word(8) == service && word(10) & 0x1fff == pmt }
            guard word(3) == service, word(8) & 0x1fff == video else { return false }
            let limit = end - 4
            var i = 12 + (word(10) & 0xfff)
            var streams: [Int:UInt8] = [:]
            while i < limit {
                guard i + 5 <= limit else { return false }
                let pid = word(i+1) & 0x1fff
                guard streams[pid] == nil else { return false }
                streams[pid] = s[i]
                i += 5 + (word(i+3) & 0xfff)
            }
            let videoTypes: [String:UInt8] = ["h264":0x1b, "hevc":0x24, "mpeg2video":0x02]
            guard i == limit, let type = videoTypes[videoCodec], streams.removeValue(forKey: video) == type
            else { return false }
            if let audio, let audioCodec {
                let types: [String:UInt8] = ["aac":0x0f, "mp2":0x03, "ac3":0x81]
                guard let sound = types[audioCodec], streams.removeValue(forKey: audio) == sound else { return false }
            }
            return streams.isEmpty
        }
    }

    final class Staged: Pick.DirectReviewOwner {
        // Keep no reference back to the picks that own this temporary stage.
        private var review: (grant: UUID, playback: Revision, original: Revision)?

        fileprivate func bindReview(_ playback: Pick) {
            guard let original = playback.original, let grant = playback.playbackGrant,
                  original.url == stagedFile, let copy = Revision(playback.url),
                  let source = Revision(original.url), playback.current, owned,
                  !verified.isEmpty, (try? entries()) == verified else { return }
            review = (grant, copy, source)
        }

        func confirmsReview(_ playback: Pick, grant: UUID) -> Bool {
            guard let review, review.grant == grant, let original = playback.original,
                  playback.recording == nil, original.recording == nil, original.original == nil,
                  original.identity != playback.identity, original.url.lastPathComponent == file,
                  playback.url.lastPathComponent == original.url.deletingPathExtension().lastPathComponent + " (AV1 playback).mp4",
                  DeliveryEncode.supported(playback), DeliveryEncode.supported(original)
            else { return false }
            return Revision(playback.url) == review.playback && Revision(original.url) == review.original
        }

        let path: URL
        private let destination: URL
        private var file: String
        fileprivate var stagedFile: URL { path.appendingPathComponent(file) }
        private struct Entry: Equatable {
            let device: dev_t
            let inode: ino_t
            let bytes: off_t
            let changed: Int
            let nanos: Int
        }
        private var verified: [String:Entry] = [:]
        fileprivate private(set) var parts: [URL] = []
        fileprivate var selectedAudio: AudioTrack?
        fileprivate var checkedAV1Audio = false
        fileprivate var savedTransport: SavedTransport?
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

        private func entries(in directory: URL? = nil) throws -> [String:Entry] {
            let path = directory ?? self.path
            var directory = stat()
            guard lstat(path.path, &directory) == 0, directory.st_mode & S_IFMT == S_IFDIR,
                  directory.st_uid == geteuid() else { throw Failure.output }
            var snapshot = [String:Entry]()
            let names = try FileManager.default.contentsOfDirectory(atPath: path.path)
            guard names.contains(file) else { throw Failure.output }
            let hls = file == "output.m3u8"
            for name in names {
                let entry = path.appendingPathComponent(name)
                var info = stat()
                guard lstat(entry.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                      info.st_uid == geteuid(), info.st_nlink == 1, info.st_size > 0,
                      info.st_flags & 0x40000000 == 0,
                      name == file || (hls && (name == "output-init.mp4" ||
                          name.range(of: #"^output-[0-9]{5,}\.(ts|m4s)\z"#, options: .regularExpression) != nil))
                else { throw Failure.output }
                snapshot[name] = Entry(device: info.st_dev, inode: info.st_ino, bytes: info.st_size,
                                       changed: info.st_ctimespec.tv_sec, nanos: info.st_ctimespec.tv_nsec)
            }
            return snapshot
        }

        func verify(validate: ((URL) throws -> Void)? = nil) throws {
            guard owned, verified.isEmpty else { throw Failure.output }
            let snapshot = try entries()
            if let validate {
                try validate(path.appendingPathComponent(file))
                // Bind the contents checked by the reader to the snapshot
                // that publish() will check again just before the rename.
                guard try entries() == snapshot else { throw Failure.output }
            }
            if file == "output.m3u8" {
                let names = snapshot.keys
                let playlist = path.appendingPathComponent(file)
                guard names.count > 1, let size = try playlist.resourceValues(forKeys: [.fileSizeKey]).fileSize,
                      size <= 32 * 1024 * 1024 else { throw Failure.output }
                let lines = try String(contentsOf: playlist, encoding: .utf8).split(separator: "\n")
                let fragmented = names.contains("output-init.mp4")
                let segments = try Self.orderedFiles(lines, fragmented: fragmented)
                guard segments.count + 1 == names.count,
                      Set(segments) == Set(names).subtracting([file]) else { throw Failure.output }
                parts = segments.map { path.appendingPathComponent($0) }
            } else if file == "output.ts" {
                parts = [path.appendingPathComponent(file)]
            }
            verified = snapshot
        }

        // Accept only the finite VOD playlist emitted by our own recipe.
        // Build paths from the expected sequence, never from playlist URIs.
        static func orderedFiles(_ lines: [Substring], fragmented: Bool) throws -> [String] {
            guard lines.first == "#EXTM3U", lines.last == "#EXT-X-ENDLIST",
                  let start = lines.firstIndex(where: { $0.hasPrefix("#EXTINF:") }) else { throw Failure.output }
            let header = lines[1..<start]
            var tags = Set<Substring>()
            let map = #"#EXT-X-MAP:URI="output-init.mp4""#
            for line in header {
                guard let key = line.split(separator: ":", maxSplits: 1).first,
                      tags.insert(key).inserted else { throw Failure.output }
                switch key {
                case "#EXT-X-VERSION", "#EXT-X-TARGETDURATION":
                    guard let value = Int(line.dropFirst(key.count + 1)), value >= 0 else { throw Failure.output }
                case "#EXT-X-INDEPENDENT-SEGMENTS", "#EXT-X-MEDIA-SEQUENCE", "#EXT-X-PLAYLIST-TYPE", "#EXT-X-MAP":
                    guard line == "#EXT-X-INDEPENDENT-SEGMENTS" || line == "#EXT-X-MEDIA-SEQUENCE:0" ||
                            line == "#EXT-X-PLAYLIST-TYPE:VOD" || (fragmented && line == map) else { throw Failure.output }
                default: throw Failure.output
                }
            }
            guard tags.contains("#EXT-X-PLAYLIST-TYPE"), tags.contains("#EXT-X-TARGETDURATION"),
                  tags.contains("#EXT-X-MAP") == fragmented else { throw Failure.output }
            var ordered = fragmented ? ["output-init.mp4"] : []
            for index in stride(from: start, to: lines.count - 1, by: 2) {
                let entry = lines[index]
                guard entry.hasPrefix("#EXTINF:"), entry.hasSuffix(","),
                      let seconds = Double(entry.dropFirst(8).dropLast()), seconds.isFinite, seconds > 0,
                      index + 1 < lines.count - 1 else { throw Failure.output }
                let n = (index - start) / 2
                let expected = String(format: "output-%05d", n) + (fragmented ? ".m4s" : ".ts")
                guard lines[index + 1] == expected else { throw Failure.output }
                ordered.append(expected)
            }
            return ordered
        }

        fileprivate func markPartial() throws {
            guard owned, file == "output.mp4", verified.isEmpty,
                  renamex_np(path.appendingPathComponent(file).path, path.appendingPathComponent("partial.mp4").path,
                             UInt32(RENAME_EXCL)) == 0 else { throw Failure.partial }
            file = "partial.mp4"
        }

        // Recheck the published inode before and after probing the saved file.
        func savedB(master: Pick, previous: Pick?, task: VMAFJob, av1Review: Bool = false) throws -> SavedB {
            guard !owned, verified.count == 1, let format = DeliveryEncode.savedFormats[file],
                  try entries(in: destination) == verified else { throw Failure.output }
            let url = destination.appendingPathComponent(file)
            guard let pick = Pick(url), pick.url.path == url.path, pick.size <= 9_007_199_254_740_991
            else { throw Failure.output }
            var facts = try DeliveryEncode.inspectSaved(pick, format: format, task: task, expected: savedTransport)
            // Only these checked originals can bypass the picture picker.
            // Ordinary MP4 and partial files keep the picker path.
            let review = (file == "output.webm" || (av1Review && file == "output.mp4")) &&
                facts["videoCodec"] as? String == "av1"
            let singleVideo = file == "output.ts" && facts["scoreProgram"] != nil
            if (review || singleVideo) && (1...256 * 1024 * 1024).contains(pick.size) {
                facts["scoreOriginal"] = true
            }
            guard let source = Revision(master.url), let fileRevision = Revision(pick.url),
                  try entries(in: destination) == verified, pick.current, master.current,
                  previous?.current != false else { throw Failure.output }
            return SavedB(master: master, previous: previous, pick: pick, facts: facts,
                          sourceChange: source, fileChange: fileRevision,
                          checkedAV1Audio: checkedAV1Audio && av1Review && file == "output.mp4")
        }

        func publish() throws -> [String:Any] {
            // Review can outlast the original encode. Never publish a changed
            // package, even if opening the review movie failed.
            guard !verified.isEmpty, owned, try entries() == verified else { throw Failure.output }
            guard renamex_np(path.path, destination.path, UInt32(RENAME_EXCL)) == 0
            else { throw Failure.destination }
            owned = false
            return ["folder":destination.lastPathComponent, "file":file, "files":verified.count]
        }
    }

    // The validator accepts exactly these single-file containers, plus HLS.
    private static let savedFormats = ["partial.mp4":"mov", "output.mp4":"mov", "output.mov":"mov", "output.ts":"mpegts",
                                       "output.mxf":"mxf", "output.webm":"matroska"]
    var supportsSavedB: Bool { Self.savedFormats[file] != nil }

    // A metadata update can advance ctime without changing the movie.
    // Read a fresh URL to avoid cached resource values. On volumes without
    // content generations, conservatively refuse any change of status time.
    fileprivate enum Revision: Equatable {
        case content(AnyHashable)
        case status(Int, Int)

        init?(_ url: URL) {
            let file = URL(fileURLWithPath: url.path)
            if let values = try? file.resourceValues(forKeys: [.generationIdentifierKey]),
               let id = values.generationIdentifier as? AnyHashable {
                self = .content(id)
            } else {
                var st = stat()
                guard lstat(file.path, &st) == 0 else { return nil }
                self = .status(st.st_ctimespec.tv_sec, st.st_ctimespec.tv_nsec)
            }
        }
    }

    // Only a fresh file panel selection goes through this route. The
    // converter has checked the input codec, picture timing, audio order
    // and language labels. Retain the pairing without retaining a cycle.
    private struct ImportedAV1: Pick.ImportProof {
        let grant: UUID
        let original, copy: Revision

        func confirms(_ playback: Pick) -> Bool {
            guard playback.playbackGrant == grant, let source = playback.original,
                  source.recording == nil, playback.recording == nil, source.original == nil,
                  source.identity != playback.identity, supported(source), supported(playback)
            else { return false }
            return Revision(source.url) == original && Revision(playback.url) == copy
        }
    }

    static func preparePicker(_ source: Pick, task: VMAFJob) throws -> Pick {
        let revision = source.recording == nil && source.original == nil &&
            source.url.pathExtension.lowercased() == "mp4" ? Revision(source.url) : nil
        var view = try PlaybackCopy.prepare(source, task: task)
        guard let grant = view.playbackGrant, let original = view.original,
              let revision, source.url == original.url, source.identity == original.identity,
              !source.url.lastPathComponent.hasSuffix(" (AV1 playback).mp4"),
              !source.url.lastPathComponent.hasPrefix("VideoBench-TS-Review-"),
              !source.url.lastPathComponent.hasPrefix("VideoBench-HLS-Review-"),
              let copy = Revision(view.url) else { return view }
        view.importProof = ImportedAV1(grant: grant, original: revision, copy: copy)
        guard view.pickedAV1 != nil else { throw PlaybackCopy.Failure.changed }
        return view
    }

    // A folder export from B is read-only. Bind the visible File to its
    // native pick. Verified imports and direct Reviews have distinct grants.
    // Transport remuxes and arbitrary playback copies stay ineligible.
    // An import, eject or reselection invalidates the open sheet and job.
    struct FolderB {
        let master: Pick
        private let generation: UUID
        private let revision: Revision
        private let checkedAV1: Bool
        private let playback: Pick?

        private static func exact(_ stamp: [String:Any], _ pick: Pick) -> Bool {
            stamp.count == 3 && stamp["name"] as? String == pick.url.lastPathComponent &&
                EncodeProgress.integer(stamp["size"]) == pick.size &&
                EncodeProgress.integer(stamp["modified"], minimum: 0) == Int(pick.modified.timeIntervalSince1970 * 1000)
        }

        init?(_ request: [String:Any], decks: [String:Pick], generation: UUID, saved: SavedB? = nil) {
            if request["pickedAV1"] != nil {
                guard request.count == 4, request["op"] as? String == "encodeDeliveryFromB",
                      request["settings"] != nil, let file = request["source"] as? [String:Any],
                      file.count == 3, EncodeProgress.integer(file["size"]) != nil,
                      EncodeProgress.integer(file["modified"], minimum: 0) != nil,
                      let token = request["pickedAV1"] as? String, let b = decks["b"],
                      b.matches(file), b.pickedAV1 == token, let original = b.original,
                      let revision = Revision(original.url) else { return nil }
                self.master = original
                self.playback = b
                self.generation = generation
                self.revision = revision
                checkedAV1 = false
                return
            }
            if request["original"] != nil {
                guard request.count == 4, request["op"] as? String == "encodeDeliveryFromB",
                      request["settings"] != nil, let source = request["source"] as? [String:Any],
                      let stamp = request["original"] as? [String:Any],
                      let b = decks["b"], let original = b.original,
                      Self.exact(source, b), Self.exact(stamp, original), b.currentDirectReview,
                      let revision = Revision(original.url) else { return nil }
                self.master = original
                self.playback = b
                self.generation = generation
                self.revision = revision
                checkedAV1 = false
                return
            }
            guard request.count == 3, request["op"] as? String == "encodeDeliveryFromB",
                  request["settings"] != nil, let file = request["source"] as? [String:Any],
                  file.count == 3, EncodeProgress.integer(file["size"]) != nil,
                  EncodeProgress.integer(file["modified"], minimum: 0) != nil,
                  let b = decks["b"], b.matches(file), b.recording == nil, b.original == nil,
                  ![b.label, b.url.lastPathComponent].contains(where: {
                      $0.hasSuffix(" (AV1 playback).mp4") || $0.hasPrefix("VideoBench-TS-Review-") ||
                          $0.hasPrefix("VideoBench-HLS-Review-")
                  }),
                  DeliveryEncode.supported(b), let revision = Revision(b.url)
            else { return nil }
            self.master = b
            self.playback = nil
            self.generation = generation
            self.revision = revision
            // Bind the writer's proof to the live selection. A filename,
            // reimport or playback copy cannot recreate a saved grant.
            checkedAV1 = saved?.checkedAudio(for: b) == true
        }

        func run(_ plan: DeliveryEncode, parent: URL, task: VMAFJob) throws -> Staged {
            guard playback.map({ $0.currentDirectReview || $0.pickedAV1 != nil }) ?? true, master.current,
                  Revision(master.url) == revision else { throw Failure.master }
            return try plan.encode(master: master, parent: parent, task: task, deckName: nil, checkedAV1: checkedAV1)
        }

        func current(_ decks: [String:Pick], generation: UUID) -> Bool {
            guard self.generation == generation, let b = decks["b"] else { return false }
            if let playback {
                return b.playbackGrant == playback.playbackGrant &&
                    (b.currentDirectReview || b.pickedAV1 != nil) &&
                    b.original?.identity == master.identity && Revision(master.url) == revision
            }
            guard b.url == master.url, b.identity == master.identity,
                  b.original == nil, b.recording == nil else { return false }
            return DeliveryEncode.supported(master) && Revision(master.url) == revision
        }

        func publish(_ stage: Staged, decks: [String:Pick], generation: UUID) throws -> [String:Any] {
            guard current(decks, generation: generation) else { throw Failure.master }
            return try stage.publish()
        }

        static let unavailable = "Choose a local MP4 or MOV on B again. Playback copies and TS programs cannot be used for this export."
    }

    final class SavedB {
        private let master: Pick
        private var previous: Pick?
        private let pick: Pick
        private let sourceChange: Revision
        private let fileChange: Revision
        private let checkedAV1Audio: Bool
        let token = UUID().uuidString
        let payload: [String:Any]
        private var consumed = false
        private var selected = false

        fileprivate init(master: Pick, previous: Pick?, pick: Pick, facts: [String:Any],
                         sourceChange: Revision, fileChange: Revision, checkedAV1Audio: Bool) {
            self.sourceChange = sourceChange
            self.fileChange = fileChange
            self.checkedAV1Audio = checkedAV1Audio
            self.master = master
            self.previous = previous
            self.pick = pick
            var fields = facts
            fields["name"] = pick.label
            fields["size"] = pick.size
            fields["modified"] = Int(pick.modified.timeIntervalSince1970 * 1000)
            fields["token"] = token
            payload = fields
        }

        private var current: Bool {
            var st = stat()
            return lstat(pick.url.path, &st) == 0 && st.st_mode & S_IFMT == S_IFREG &&
                st.st_uid == geteuid() && st.st_nlink == 1 && st.st_flags & 0x40000000 == 0 &&
                Revision(pick.url) == fileChange &&
                pick.url.resolvingSymlinksInPath().path == pick.url.path && pick.current
        }

        fileprivate func checkedAudio(for deck: Pick) -> Bool {
            checkedAV1Audio && selected && deck.identity == pick.identity && deck.url == pick.url && current
        }

        func select(_ key: String, decks: [String:Pick]) -> Pick? {
            guard !consumed, key == token else { return nil }
            consumed = true
            defer { previous = nil }
            guard master.identity == decks["a"]?.source.identity, master.current,
                  previous?.identity == decks["b"]?.identity, previous?.current != false,
                  current else { return nil }
            selected = true
            return pick
        }

        // Only the bridge's bounded history can present a committed grant.
        // Recheck both exact outputs and the unchanged source, including
        // edits that preserved size and modification time. Reissuing the
        // token prevents an old picker or thumbnail from following a recall.
        func recall(from active: SavedB, decks: [String:Pick]) -> (Pick, SavedB)? {
            guard selected, active.selected, pick.identity != active.pick.identity,
                  active.pick.identity == decks["b"]?.identity, active.pick.url == decks["b"]?.url,
                  active.current, master.identity == active.master.identity,
                  master.url == decks["a"]?.source.url, decks["a"]?.current == true,
                  active.sourceChange == sourceChange, Revision(master.url) == sourceChange else { return nil }
            let next = SavedB(master: master, previous: active.pick, pick: pick, facts: payload,
                              sourceChange: sourceChange, fileChange: fileChange, checkedAV1Audio: checkedAV1Audio)
            guard let verified = next.select(next.token, decks: decks) else { return nil }
            selected = false
            return (verified, next)
        }

        func thumbnail(task: VMAFJob) throws -> String {
            guard selected, current, let format = DeliveryEncode.savedFormats[pick.label] else { throw Failure.output }
            let scratch = try Staged(parent: FileManager.default.temporaryDirectory, file: "frame.jpg")
            let frame = scratch.path.appendingPathComponent("frame.jpg")
            var args = [try DeliveryEncode.ffmpeg().path, "-nostdin", "-n", "-v", "error",
                        "-protocol_whitelist", "file", "-f", format]
            if format == "mov" { args += ["-enable_drefs", "0", "-use_absolute_path", "0"] }
            args += ["-i", pick.url.path, "-map", "0:v:0", "-frames:v", "1", "-an", "-sn", "-dn",
                     "-map_metadata", "-1", "-vf", "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1",
                     "-vcodec", "mjpeg", "-q:v", "3", "-f", "image2", "-update", "1", frame.path]
            try task.invoke(args, ["HOME=" + scratch.path.path, "TMPDIR=" + scratch.path.path, "LC_ALL=C"],
                            scratch.path, timeoutSeconds: 15)
            let (reader, size) = try DeliveryEncode.reviewFile(frame)
            defer { try? reader.close() }
            guard size <= 512 * 1024, let bytes = try reader.read(upToCount: size + 1), bytes.count == size,
                  bytes.starts(with: [0xff,0xd8]), bytes.suffix(2) == Data([0xff,0xd9]), current
            else { throw Failure.output }
            return bytes.base64EncodedString()
        }

        func playback(_ marker: String, deck: Pick?) -> URL? {
            guard selected, marker == "saved-b-" + token, deck?.identity == pick.identity,
                  deck?.url == pick.url, current else { return nil }
            return pick.url
        }
    }

    private static func inspectSaved(_ pick: Pick, format: String, task: VMAFJob,
                                     expected: SavedTransport? = nil) throws -> [String:Any] {
        struct Report: Decodable {
            struct Stream: Decodable, Equatable {
                let codec_type: String
                let codec_name: String?
                let width, height, index: Int?
                let id: String?
                var pid: Int? {
                    guard let id, id.hasPrefix("0x") else { return nil }
                    return Int(id.dropFirst(2), radix: 16)
                }
            }
            struct Program: Decodable {
                let program_id, pmt_pid, pcr_pid: Int?
                let streams: [Stream]?
            }
            let programs: [Program]?
            struct Format: Decodable { let duration, bit_rate, size: String? }
            let streams: [Stream]
            let format: Format
        }
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        guard try ffmpeg().deletingLastPathComponent() == probe.deletingLastPathComponent(),
              pick.current else { throw Failure.probe }
        // Never create sidecars in the user's published folder.
        let scratch = try Staged(parent: FileManager.default.temporaryDirectory, file: "report.json")
        let report = scratch.path.appendingPathComponent("report.json")
        var args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", format]
        if format == "mov" { args += ["-enable_drefs", "0", "-use_absolute_path", "0"] }
        let stream = "codec_type,codec_name,width,height" + (format == "mpegts" ? ",index,id" : "")
        let program = format == "mpegts" ? "program=program_id,pmt_pid,pcr_pid:program_stream=" + stream + ":" : ""
        args += ["-show_entries", program + "stream=" + stream + ":format=duration,bit_rate,size",
                 "-of", "json", "-o", report.path, "-i", pick.url.path]
        try task.invoke(args, ["HOME=" + scratch.path.path, "TMPDIR=" + scratch.path.path, "LC_ALL=C"],
                        scratch.path, timeoutSeconds: 30)
        let (reader, size) = try reviewFile(report)
        defer { try? reader.close() }
        guard size <= 32768, let bytes = try reader.read(upToCount: size + 1), bytes.count == size,
              let facts = try? JSONDecoder().decode(Report.self, from: bytes),
              facts.format.size.flatMap(Int.init) == pick.size,
              let video = facts.streams.first(where: { $0.codec_type == "video" }) else { throw Failure.probe }
        func codec(_ name: String?) -> String {
            guard let name, name.range(of: #"^[a-z0-9_]{1,48}\z"#, options: .regularExpression) != nil
            else { return "" }
            return name
        }
        var result: [String:Any] = ["videoCodec":codec(video.codec_name),
            "audioCodec":codec(facts.streams.first { $0.codec_type == "audio" }?.codec_name),
            "width":NSNull(), "height":NSNull(), "duration":NSNull(), "bitrate":NSNull()]
        if let width = video.width, width > 0 { result["width"] = width }
        if let height = video.height, height > 0 { result["height"] = height }
        if format == "mpegts", let expected, let programs = facts.programs, programs.count == 1,
           programs[0].program_id == expected.service, programs[0].pmt_pid == expected.pmt,
           programs[0].pcr_pid == expected.video, programs[0].streams == facts.streams,
           facts.streams.count == (expected.audio == nil ? 1 : 2),
           video == facts.streams.first, video.index == 0, video.pid == expected.video, video.codec_name == expected.videoCodec,
           (video.width ?? 0) > 0, (video.height ?? 0) > 0,
           facts.streams.dropFirst().allSatisfy({ $0.index == 1 && $0.pid == expected.audio &&
               $0.codec_type == "audio" && $0.codec_name == expected.audioCodec }),
           (try? expected.verify(pick, task: task)) == true {
            result["scoreProgram"] = expected.service
            result["scoreVideoPID"] = expected.video
        }
        if let seconds = facts.format.duration.flatMap(Double.init), seconds.isFinite, seconds > 0 {
            result["duration"] = seconds
        }
        if let rate = facts.format.bit_rate.flatMap(Int.init), (1...9_007_199_254_740_991).contains(rate) {
            result["bitrate"] = rate
        }
        return result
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

    func prepareDeckB(master: Pick, task: VMAFJob, av1Review: Bool = false) throws -> (Replacement, [String:Any]) {
        guard supportsDeckB else { throw Failure.deckFormat }
        let ext = file == "output.mov" ? "mov" : "mp4"
        let name = "VideoBench-B-" + UUID().uuidString + "." + ext
        let stage = try encode(master: master, parent: FileManager.default.temporaryDirectory,
                               task: task, deckName: name, reviewToB: av1Review)
        let result = try preparedMovie(master: master, stage: stage, name: name, task: task)
        if av1Review { stage.bindReview(result.0.file) }
        return result
    }

    // Publish only after the owner has checked the active job and deck A.
    // A successful export survives a local playback or size limitation.
    func prepareReview(master: Pick, parent: URL, task: VMAFJob) throws -> (Staged, Replacement?, [String:Any]?) {
        guard let (kind, codec, fragmented) = reviewFormat else { throw Failure.deckFormat }
        let package = try run(master: master, parent: parent, task: task)
        let first = kind == "ts" ? "output.ts" : (fragmented ? "output-init.mp4" : "output-00000.ts")
        guard package.parts.first?.lastPathComponent == first
        else { throw Failure.output }
        do {
            let name = "VideoBench-" + kind.uppercased() + "-Review-" + UUID().uuidString + ".mp4"
            let stage = try Staged(parent: FileManager.default.temporaryDirectory, file: name)
            try Self.remuxReview(parts: package.parts, codec: codec, fragmented: fragmented,
                                 selectedAudio: package.selectedAudio,
                                 destination: stage.path.appendingPathComponent(name), task: task)
            try stage.verify()
            let (pick, payload) = try preparedMovie(master: master, stage: stage, name: name, task: task)
            return (package, pick, payload)
        } catch VMAFJob.Failure.cancelled {
            throw VMAFJob.Failure.cancelled
        } catch Failure.deliveryAudio {
            // A proven discrepancy in the package is not a playback failure.
            throw Failure.deliveryAudio
        } catch {
            guard master.current else { throw Failure.master }
            return (package, nil, nil)
        }
    }

    private func preparedMovie(master: Pick, stage: Staged, name: String, task: VMAFJob) throws -> (Replacement, [String:Any]) {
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

    func run(master: Pick, parent: URL, task: VMAFJob, stop: StopAndSave? = nil,
             savedReview: AV1ReviewFile? = nil) throws -> Staged {
        guard stop == nil || (savedReview == nil && supportsPartial) else { throw Failure.settings }
        if let savedReview {
            guard let plan = savedReviewPlan else { throw Failure.av1Review }
            return try encode(master: master, parent: parent, task: task, deckName: nil) { url in
                do {
                    try savedReview.validate(url: url, width: plan.width, height: plan.height, fps: plan.fps,
                                             audioChannels: plan.audioChannels, audioHz: plan.audioHz, task: task)
                } catch Failure.av1Review {
                    throw Failure.savedReviewCheck
                }
            }
        }
        do {
            return try encode(master: master, parent: parent, task: task, deckName: nil, stop: stop)
        } catch VMAFJob.Failure.cancelled {
            throw VMAFJob.Failure.cancelled
        } catch {
            if stop?.deadline != nil { throw Failure.partial }
            throw error
        }
    }

    // Check the private movie before publication. Require positive file
    // duration and a full error-free decode, including any expected AAC.
    private func checkPartial(_ stage: Staged, master: Pick, tool: URL, task: VMAFJob) throws {
        let url = stage.stagedFile
        guard let pick = Pick(url), pick.url == url else { throw Failure.partial }
        let facts = try Self.inspectSaved(pick, format: "mov", task: task)
        let audio = stage.selectedAudio != nil
        guard facts["videoCodec"] as? String == "h264", facts["duration"] is Double,
              facts["audioCodec"] as? String == (audio ? "aac" : ""), pick.current else { throw Failure.partial }
        var args = [tool.path, "-nostdin", "-v", "error", "-xerror", "-abort_on", "empty_output_stream",
                    "-protocol_whitelist", "file", "-err_detect", "explode", "-threads", "2",
                    "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", url.path, "-map", "0:v:0"]
        if audio { args += ["-map", "0:a:0"] }
        try task.invoke(args + ["-f", "null", "-"], ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path,
                        "LC_ALL=C"], stage.path, timeoutSeconds: 300)
        guard master.current, pick.current else { throw Failure.partial }
    }

    // Keep a single language label only. Reject non-ASCII before case folding,
    // including characters that would otherwise fold into an ASCII letter.
    static func languageCode(_ raw: String?) -> String? {
        guard let raw, raw.utf8.count == 3,
              raw.utf8.allSatisfy({ (65...90).contains($0) || (97...122).contains($0) })
        else { return nil }
        let code = raw.lowercased()
        return ["und", "mul", "mis", "zxx"].contains(code) ? nil : code
    }

    // No track and one track with no usable label are different outcomes.
    struct AudioTrack: Equatable {
        let language: String?
        init(_ raw: String?) { language = DeliveryEncode.languageCode(raw) }
    }

    // Follow the exact audio ordinal from the bundled recipe. A label never
    // selects a stream, and the page cannot supply tags or a probe command.
    private func selectedAudioIndex() throws -> Int {
        let maps = zip(arguments, arguments.dropFirst()).compactMap { key, value in
            key == "-map" && value.hasPrefix("0:a:") ? value : nil
        }
        guard maps.count == 1, let map = maps.first,
              let index = Int(map == "0:a:0?" ? "0" : String(map.dropFirst(4))),
              (0...255).contains(index), map == (index == 0 ? "0:a:0?" : "0:a:\(index)")
        else { throw Failure.settings }
        return index
    }

    // Three channels could be L/R plus center or L/R plus LFE. Don't let
    // FFmpeg guess speaker positions from a channel count for a stereo mix.
    static func checkStereoLayout(index: Int?, stereoOutput: Bool, channels: Int?, layout: String?) throws {
        guard stereoOutput, let index, let channels, channels == 3 || channels == 6 else { return }
        let name = layout?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
        guard !["", "unknown", "\(channels) channels", "n/a"].contains(name)
        else { throw Failure.unknownSpeakerLayout(index) }
    }

    // Limit the source probe to the chosen track. Check all audio streams
    // in the staged movie, first TS file or fMP4 initialization file.
    private static func probeAudio(_ url: URL, mov: Bool, index: Int? = nil, stereoOutput: Bool = false,
                                   tool: URL, stage: Staged, task: VMAFJob) throws -> AudioTrack? {
        struct Report: Decodable {
            struct Stream: Decodable {
                let codec_type: String
                let channels: Int?
                let channel_layout: String?
                let tags: [String:String]?
            }
            let streams: [Stream]
        }
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        guard tool.deletingLastPathComponent() == probe.deletingLastPathComponent()
        else { throw VMAFJob.Failure.missing }
        let file = stage.path.appendingPathComponent(UUID().uuidString + ".json")
        defer { unlink(file.path) }
        let format = mov ? ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"] : ["-f", "mpegts"]
        let selector = index.map { "a:\($0)" } ?? "a"
        let args = [probe.path, "-v", "error", "-protocol_whitelist", "file"] + format +
            ["-select_streams", selector, "-show_entries", "stream=codec_type,channels,channel_layout:stream_tags=language",
             "-of", "json", "-o", file.path, "-i", url.path]
        try task.invoke(args, ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path, "LC_ALL=C"],
                        stage.path, timeoutSeconds: 15)
        let (reader, size) = try Self.reviewFile(file)
        defer { try? reader.close() }
        guard size <= 8192, let data = try reader.read(upToCount: size + 1), data.count == size,
              let report = try? JSONDecoder().decode(Report.self, from: data) else { throw Failure.probe }
        if report.streams.isEmpty {
            if let index, index != 0 { throw Failure.missingAudioTrack(index) }
            return nil // The default first track is optional.
        }
        guard report.streams.count == 1, let audio = report.streams.first, audio.codec_type == "audio"
        else { throw Failure.deliveryAudio }
        try checkStereoLayout(index: index, stereoOutput: stereoOutput,
                              channels: audio.channels, layout: audio.channel_layout)
        return AudioTrack(audio.tags?["language"])
    }

    struct AACPacket: Decodable {
        struct Side: Decodable {
            let side_data_type: String
            let skip_samples, discard_padding: Int
        }
        let pts, dts, duration: Int
        let flags: String
        let side_data_list: [Side]?

        func matches(start: Int, first: Bool, last: Bool) -> Bool {
            guard pts == start, dts == start, (1...1024).contains(duration),
                  flags == (first ? "KD_" : "K__"), last || duration == 1024 else { return false }
            guard let side = side_data_list else { return !first }
            guard side.count == 1, side[0].side_data_type == "Skip Samples" else { return false }
            if first { return side[0].skip_samples == 1024 && side[0].discard_padding == 0 }
            // FFprobe 9 can describe the same short tail twice. Duration
            // already excludes the padding, so only check that they agree.
            return last && duration < 1024 && side[0].skip_samples == 0 &&
                side[0].discard_padding == 1024 - duration
        }
    }

    // A short last packet can decode into a whole AAC frame. Require a
    // continuous selected track and charge both probes to one time budget.
    private func aacEnd(_ movie: URL, index: Int, sourceMovieScale: CMTimeScale?, shortOutput: Bool = false,
                        tool: URL, stage: Staged, task: VMAFJob, budget: inout Int) throws -> Int? {
        struct Report: Decodable {
            struct Stream: Decodable {
                let codec_name, profile, sample_rate, channel_layout, time_base, nb_frames: String
                let channels, start_pts, duration_ts: Int
            }
            struct Format: Decodable { let start_time: String }
            let streams: [Stream]
            let packets: [AACPacket]
            let format: Format
        }
        let start = DispatchTime.now()
        guard budget > 0 else { throw VMAFJob.Failure.timeout }
        let deadline = start + .nanoseconds(budget)
        defer { budget -= Int(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) }
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        guard probe.deletingLastPathComponent() == tool.deletingLastPathComponent() else { return nil }
        let file = stage.path.appendingPathComponent(UUID().uuidString + ".json")
        defer { unlink(file.path) }
        // Up to 120 s at 48 kHz, one priming packet and a sentinel.
        let fields = "packet=pts,dts,duration,flags:packet_side_data=side_data_type,skip_samples,discard_padding:" +
            "stream=codec_name,profile,sample_rate,channels,channel_layout,time_base,start_pts,duration_ts,nb_frames:format=start_time"
        let args = [probe.path, "-v", "error", "-threads", "2", "-protocol_whitelist", "file",
                    "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0",
                    "-select_streams", "a:\(index)", "-read_intervals", "%+#5627",
                    "-show_entries", fields, "-of", "json", "-o", file.path, "-i", movie.path]
        try task.invoke(args, ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path, "LC_ALL=C"],
                        stage.path, timeoutSeconds: 5, finishDeadline: { deadline })
        let (reader, size) = try Self.reviewFile(file)
        defer { try? reader.close() }
        guard size <= 2 * 1024 * 1024, let data = try reader.read(upToCount: size + 1), data.count == size,
              let report = try? JSONDecoder().decode(Report.self, from: data), report.format.start_time == "0.000000",
              report.streams.count == 1, let audio = report.streams.first,
              audio.codec_name == "aac", audio.profile == "LC", audio.start_pts == 0,
              let hz = Int(audio.sample_rate), [44100, 48000].contains(hz), option("-ar") == audio.sample_rate,
              audio.time_base == "1/\(hz)", [1, 2].contains(audio.channels), option("-ac") == String(audio.channels),
              audio.channel_layout == (audio.channels == 1 ? "mono" : "stereo"),
              // Keep the input minimum. A verified short cut may leave just
              // the priming packet and one packet of presented audio.
              ((shortOutput ? 2 : 5)...5626).contains(report.packets.count), Int(audio.nb_frames) == report.packets.count,
              (1...hz * 120).contains(audio.duration_ts) else { return nil }
        if let sourceMovieScale {
            // Source fps can select a different movie clock. A rounded edit
            // may still report the right integer sample count. Demand exact time.
            let time = CMTime(value: CMTimeValue(audio.duration_ts), timescale: CMTimeScale(hz))
            guard time.convertScale(sourceMovieScale, method: .default) == time else { return nil }
        } else {
            // Keep the checked AV1 review's millisecond round trip.
            let milliseconds = (audio.duration_ts * 1000 + hz / 2) / hz
            guard (milliseconds * hz + 500) / 1000 == audio.duration_ts else { return nil }
        }
        var end = -1024
        for (i, packet) in report.packets.enumerated() {
            guard packet.matches(start: end, first: i == 0, last: i == report.packets.count - 1) else { return nil }
            end += packet.duration
        }
        guard end == audio.duration_ts else { return nil }
        guard DispatchTime.now() < deadline else { throw VMAFJob.Failure.timeout }
        return end
    }

    private func presentedAACFrames(endingAt end: Int, index: Int) throws -> Int? {
        guard let hz = option("-ar").flatMap(Int.init), [44100, 48000].contains(hz) else { return nil }
        // Compare in thousandths of an audio frame so a fractional sample
        // can still be identified as past the end of the selected track.
        func scaled(_ value: String) -> Int? {
            guard let seconds = Double(value), seconds > 0, seconds <= 86400 else { return nil }
            let ms = Int((seconds * 1000).rounded())
            return Double(ms) / 1000 == seconds ? ms * hz : nil
        }
        var remaining = end * 1000
        if let start = option("-ss") {
            guard let offset = scaled(start) else { return nil }
            guard offset < remaining else { throw Failure.exhaustedAudioTrack(index) }
            remaining -= offset
        }
        // A shorter requested span already stops before any AAC padding.
        if let length = option("-t") {
            guard let span = scaled(length), span > remaining else { return nil }
        }
        guard remaining % 1000 == 0, end % 1024 != 0 else { return nil }
        return remaining / 1000
    }

    // Read sample metadata in display order. The last *coded* packet can be
    // a B-picture before the final displayed picture. A track-average rate,
    // a frame count or even all presentation timestamps miss a changed hold.
    private struct SourceClock {
        let scale: CMTimeScale
        let ticks: [Int64]
        let end: CMTime
        let edit: CMTime

        func matches(_ other: SourceClock) -> Bool {
            // A legacy source edit can be rounded. Our muxer has a clock
            // that represents the full final hold, so accept no rounding there.
            guard ticks.count == other.ticks.count, end == other.end, end == other.edit else { return false }
            if scale == other.scale { return ticks == other.ticks }
            return zip(ticks, other.ticks).allSatisfy {
                CMTime(value: $0, timescale: scale) == CMTime(value: $1, timescale: other.scale)
            }
        }

        // Retain the muxer's default for integral milliseconds. Otherwise
        // represent the actual last picture hold on the source clock.
        var movieScale: CMTimeScale {
            end.convertScale(1000, method: .default) == end ? 1000 : scale
        }

        var options: [String] {
            var args = ["-fps_mode:v", "passthrough", "-enc_time_base:v", "demux"]
            if movieScale != 1000 { args += ["-movie_timescale", String(movieScale)] }
            return args
        }

        static func read(_ url: URL, index: Int, job: VMAFJob) throws -> SourceClock {
            guard !job.isCancelled else { throw VMAFJob.Failure.cancelled }
            let asset = AVURLAsset(url: url, options: [
                AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
                AVURLAssetShouldSupportAliasDataReferencesKey: false,
                AVURLAssetPreferPreciseDurationAndTimingKey: true
            ])
            let done = DispatchSemaphore(value: 0)
            let result = OSAllocatedUnfairLock<SourceClock?>(initialState: nil)
            let worker = Task.detached(priority: .userInitiated) {
                defer { done.signal() }
                let clock = try? await inspect(asset, index: index, job: job)
                result.withLock { $0 = clock }
            }
            let deadline = DispatchTime.now() + .seconds(30)
            while done.wait(timeout: .now() + .milliseconds(100)) != .success {
                if job.isCancelled || DispatchTime.now() >= deadline {
                    worker.cancel()
                    asset.cancelLoading()
                    if job.isCancelled { throw VMAFJob.Failure.cancelled }
                    throw Failure.sourceTiming
                }
            }
            guard !job.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard let clock = result.withLock({ $0 }) else { throw Failure.sourceTiming }
            return clock
        }

        private static func inspect(_ asset: AVURLAsset, index: Int, job: VMAFJob) async throws -> SourceClock {
            let tracks = try await asset.loadTracks(withMediaType: .video)
            guard tracks.indices.contains(index) else { throw Failure.sourceTiming }
            let track = tracks[index]
            let (segments, scale) = try await track.load(.segments, .naturalTimeScale)
            guard segments.count == 1, let segment = segments.first, !segment.isEmpty, scale > 0,
                  let cursor = track.makeSampleCursor(presentationTimeStamp: .negativeInfinity)
            else { throw Failure.sourceTiming }
            let map = segment.timeMapping
            guard map.target.start == .zero, map.source.duration == map.target.duration,
                  map.source.start.isNumeric, map.source.start.epoch == 0,
                  map.target.duration.isNumeric, map.target.duration > .zero else { throw Failure.sourceTiming }

            var ticks = [Int64]()
            // Cap the index at 32 MiB per track. Never decode picture data here.
            repeat {
                let pts = cursor.presentationTimeStamp - map.source.start
                guard !Task.isCancelled, !job.isCancelled, ticks.count < 4_194_304,
                      pts.isNumeric, pts.epoch == 0, !pts.hasBeenRounded, pts.timescale == scale,
                      ticks.last.map({ pts.value > $0 }) ?? (pts.value == 0)
                else { throw Failure.sourceTiming }
                ticks.append(pts.value)
            } while cursor.stepInPresentationOrder(byCount: 1) == 1

            // Do not use outputDuration here. An edit can clip it and mask
            // a different raw packet duration that the encoder will inherit.
            let hold = cursor.currentSampleDuration
            let end = cursor.presentationTimeStamp - map.source.start + hold
            guard hold.isNumeric, hold > .zero, end.isNumeric, end.timescale == scale,
                  !end.hasBeenRounded, let last = ticks.last, end.value > last else { throw Failure.sourceTiming }
            let edit = map.target.duration
            // MP4's default 1 kHz edit can round fractional rates either way.
            // Compare the underlying picture clock exactly even in that case.
            guard edit == end || (edit.timescale == 1000 &&
                CMTimeAbsoluteValue(edit - end) < CMTime(value: 1, timescale: 1000))
            else { throw Failure.sourceTiming }
            return SourceClock(scale: scale, ticks: ticks, end: end, edit: edit)
        }
    }

    // Build the tee destination before inserting stream metadata. Replacing
    // the MP4 suffix afterwards would also discard the chosen audio language.
    private func av1ReviewArguments() -> [String] {
        // Derive the single MP4 configuration from the first encoded key
        // picture. The direct muxer can store an earlier SVT header instead.
        // No paths from the page, picker or user enter the tee expression.
        var output = Array(arguments.dropLast(5))
        if let optional = output.firstIndex(of: "0:a:0?") { output[optional] = "0:a:0" }
        output += ["-svtav1-params","scm=0","-flags:v","-global_header",
                   "-bsf:v","extract_extradata","-f","tee","[f=mp4:movflags=+faststart]review.mp4"]
        return output
    }

    private func encode(master: Pick, parent: URL, task: VMAFJob, deckName: String?,
                        stop: StopAndSave? = nil, reviewToB: Bool = false, checkedAV1: Bool = false,
                        validateSaved: ((URL) throws -> Void)? = nil) throws -> Staged {
        guard Self.supported(master) else { throw Failure.master }
        let tool = try Self.ffmpeg()
        // FFmpeg can silently substitute a different pixel format. Check the
        // actual encoder before making a destination or opening the master.
        let capabilities = try Self.probe(tool, refresh: false)
        guard capabilities.supports(self) else { throw Failure.encoder }
        let av1Review = reviewToB || validateSaved != nil
        if av1Review {
            guard stop == nil, supportsAV1Review, capabilities.av1Review,
                  reviewToB ? deckName != nil : capabilities.av1ReviewFileB,
                  arguments.suffix(5).elementsEqual(["-movflags","+faststart","-f","mp4","output.mp4"])
            else { throw Failure.av1Review }
        }
        guard master.current else { throw Failure.master }
        let stage = try Staged(parent: parent, file: deckName ?? file)
        if file == "output.ts" { stage.savedTransport = SavedTransport(self) }
        var output = av1Review ? av1ReviewArguments() : arguments
        let directMP4 = file == "output.mp4"
        let checkAudio = directMP4 || file == "output.ts" || file == "output.m3u8"
        let stereo = option("-ac") == "2"
        var audioIndex: Int?
        if (checkAudio || stereo) && !arguments.contains("-an") {
            audioIndex = try selectedAudioIndex()
            let audio = try Self.probeAudio(master.url, mov: true, index: audioIndex,
                                            stereoOutput: stereo, tool: tool, stage: stage, task: task)
            guard master.current else { throw Failure.master }
            if checkAudio {
                stage.selectedAudio = audio
                var metadata = ["-map_metadata:s", "-1"]
                if let code = audio?.language { metadata += ["-metadata:s:a:0", "language=" + code] }
                output.insert(contentsOf: metadata, at: output.count - 1)
            }
        }
        if !av1Review, let deckName {
            // A size-limited FFmpeg process may still exit successfully. A
            // one-byte sentinel ensures its truncated movie cannot become B.
            output.removeLast()
            output += ["-fs", String(QuickEncodes.limit + 1), deckName]
        }
        // Force the permitted demuxer, including for a remuxed TS program.
        // Never autodetect playlists or enable external QuickTime data references.
        let command = [tool.path, stop == nil ? "-nostdin" : "-stdin", "-hide_banner", "-n", "-protocol_whitelist", "file",
                       "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", master.url.path]
        // Ordinary complete local files only. Live program remuxes can have
        // a deliberate audio lead. Partial saves have their own stop clock.
        let sourceFolder = sourceCadence && directMP4 && deckName == nil && stop == nil && !av1Review &&
            master.recording == nil && option("-c:v") == "libx264" && option("-t") == nil
        var sourceClock: SourceClock?
        if sourceFolder, option("-ss") == nil {
            guard let map = option("-map"), map.hasPrefix("0:v:"),
                  let index = Int(map.dropFirst(4)), (0...255).contains(index) else { throw Failure.settings }
            let clock = try SourceClock.read(master.url, index: index, job: task)
            guard master.current else { throw Failure.master }
            // Check the actual tool and selected stream, without writing a take.
            let probe = ["-map", map, "-frames:v", "0"] + clock.options + ["-f", "null", "-"]
            do {
                try task.invoke(command + probe, ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path,
                                "LC_ALL=C"], stage.path, timeoutSeconds: 15)
            } catch VMAFJob.Failure.unsupported { throw Failure.sourceTools }
            guard master.current else { throw Failure.master }
            sourceClock = clock
            output.insert(contentsOf: clock.options, at: output.count - 1)
        }
        // Limit only the chosen audio stream, never a longer picture track.
        // The staged MP4 always maps that selection to audio index zero.
        // AV1 folder exports use the ordinary 1 kHz movie clock, as
        // do start-only AVC cuts. Keep checked reviews on their own path.
        let av1Folder = directMP4 && deckName == nil && stop == nil && !av1Review && !checkedAV1 &&
            master.recording == nil && option("-c:v") == "libsvtav1"
        let sourceMovieScale: CMTimeScale? = av1Folder ? 1000 :
            (sourceFolder && !checkedAV1 ? (sourceClock?.movieScale ?? 1000) : nil)
        var expectedEnd: Int?
        var probeBudget = 5_000_000_000
        if directMP4, let audioIndex, stage.selectedAudio != nil,
           sourceMovieScale != nil || (checkedAV1 && audioIndex == 0 && option("-ss") == nil),
           (av1Folder || option("-c:v") == "libx264"), option("-c:a") == "aac", option("-af") == nil,
           av1Folder || option("-t") == nil, option("-c:s") == nil {
            // Uncertain input keeps the ordinary recipe. A corrected output
            // must pass the same timing checks before publication.
            let inputEnd = try? aacEnd(master.url, index: audioIndex, sourceMovieScale: sourceMovieScale,
                                       tool: tool, stage: stage, task: task, budget: &probeBudget)
            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard master.current else { throw Failure.master }
            if let inputEnd, let frames = try presentedAACFrames(endingAt: inputEnd, index: audioIndex),
               probeBudget >= 1_000_000_000 {
                // The audio filter sees the original timestamps. Output-side
                // -ss removes the start once, before we verify the saved span.
                output.insert(contentsOf: ["-af", "atrim=end_pts=\(inputEnd)"], at: output.count - 1)
                expectedEnd = frames
            }
        }
        do {
            stop?.setActive(true)
            defer { stop?.setActive(false) }
            // tee does not enforce the outer -fs. Monitor the private file
            // during encoding and check again after the writer has closed it.
            let review = stage.path.appendingPathComponent("review.mp4")
            let limit = deckName == nil ? SavedReview.limit : QuickEncodes.limit
            let sizeFailure: Failure = deckName == nil ? .savedReviewLimit : .deckLimit
            func tooLarge() -> Bool {
                var info = stat()
                return lstat(review.path, &info) == 0 && info.st_size > limit
            }
            do {
                try task.invoke(command + output, ["HOME=" + stage.path.path, "TMPDIR=" + stage.path.path,
                                "LC_ALL=C"], stage.path, timeoutSeconds: 6 * 60 * 60,
                                standardInput: stop?.input, finishDeadline: {
                                    av1Review && tooLarge() ? .now() : stop?.deadline
                                })
            } catch VMAFJob.Failure.timeout where av1Review && tooLarge() {
                throw sizeFailure
            } catch VMAFJob.Failure.unsupported where av1Review {
                throw Failure.av1Review
            }
            if av1Review {
                guard !tooLarge() else { throw sizeFailure }
                guard master.current,
                      renamex_np(review.path, stage.path.appendingPathComponent(deckName ?? file).path,
                                 UInt32(RENAME_EXCL)) == 0 else { throw Failure.output }
            }
        }
        guard master.current else { throw Failure.master }
        // If q raced the natural end, conservatively identify it as partial.
        let partial = stop?.deadline != nil
        if partial { try stage.markPartial() }
        if let sourceClock {
            try stage.verify { url in
                let saved = try SourceClock.read(url, index: 0, job: task)
                guard sourceClock.matches(saved) else { throw Failure.sourceTiming }
            }
            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard master.current else { throw Failure.master }
        } else {
            try stage.verify(validate: validateSaved)
        }
        if validateSaved != nil {
            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard master.current else { throw Failure.master }
            stage.checkedAV1Audio = stage.selectedAudio != nil
        }
        if partial { try checkPartial(stage, master: master, tool: tool, task: task) }
        if checkAudio {
            // Use the final staged name for both temporary B and Stop and Save.
            let movie = directMP4 ? stage.stagedFile : stage.parts.first
            guard let movie else { throw Failure.output }
            let audio = try Self.probeAudio(movie, mov: directMP4 || movie.lastPathComponent == "output-init.mp4",
                                            tool: tool, stage: stage, task: task)
            guard audio == stage.selectedAudio else { throw Failure.deliveryAudio }
            guard master.current else { throw Failure.master }
        }
        if let expectedEnd {
            let actual = try aacEnd(stage.stagedFile, index: 0, sourceMovieScale: sourceMovieScale,
                                    shortOutput: expectedEnd <= 3 * 1024, tool: tool, stage: stage,
                                    task: task, budget: &probeBudget)
            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard actual == expectedEnd else { throw Failure.aacTiming }
            guard master.current else { throw Failure.master }
        }
        return stage
    }
}

extension DeliveryEncode {
    // Only native, freshly staged HLS or TS output enters this path. Never hand a
    // playlist or a segment URI to FFmpeg, even with a file-only whitelist.
    static func remuxReview(parts: [URL], codec: ReviewCodec, fragmented: Bool,
                            selectedAudio: AudioTrack? = nil,
                            destination: URL, task: VMAFJob) throws {
        func privateFolder(_ url: URL) -> Bool {
            var info = stat()
            return url.isFileURL && lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFDIR &&
                info.st_uid == geteuid() && info.st_mode & 0o077 == 0 && info.st_flags & 0x40000000 == 0 &&
                url.resolvingSymlinksInPath().path == url.standardizedFileURL.path &&
                (try? url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal) == true
        }
        let folder = destination.deletingLastPathComponent()
        var entry = stat()
        guard let source = parts.first?.deletingLastPathComponent(), !fragmented || parts.count >= 2,
              destination.isFileURL, privateFolder(folder), privateFolder(source),
              lstat(destination.path, &entry) != 0, errno == ENOENT else { throw Failure.output }
        let tool = try ffmpeg()
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        guard tool.deletingLastPathComponent() == probe.deletingLastPathComponent()
        else { throw VMAFJob.Failure.missing }

        let joined = folder.appendingPathComponent(UUID().uuidString)
        let fd = open(joined.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw Failure.output }
        defer { unlink(joined.path) }
        let writer = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var remaining = 64 * 1024 * 1024
        for part in parts {
            guard part.isFileURL, part.deletingLastPathComponent().path == source.path
            else { throw Failure.output }
            let (reader, size) = try reviewFile(part)
            defer { try? reader.close() }
            guard size <= remaining else { throw Failure.deckLimit }
            remaining -= size
            var left = size
            while left > 0 {
                guard let chunk = try reader.read(upToCount: min(left, 256 * 1024)), !chunk.isEmpty
                else { throw Failure.output }
                try writer.write(contentsOf: chunk)
                left -= chunk.count
            }
            guard (try reader.read(upToCount: 1))?.isEmpty != false else { throw Failure.output }
        }
        try writer.close()

        // FFprobe opens its own reports. Give the tools a fresh empty
        // directory and publish the movie exclusively after all checks.
        let scratch = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        guard mkdir(scratch.path, 0o700) == 0 else { throw Failure.output }
        defer { try? FileManager.default.removeItem(at: scratch) }
        let output = scratch.appendingPathComponent("review.mp4")
        let env = ["HOME=" + scratch.path, "TMPDIR=" + scratch.path, "LC_ALL=C"]
        func input(_ url: URL, mov: Bool) -> [String] {
            let format = mov ? ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"] : ["-f", "mpegts"]
            return ["-v", "error", "-protocol_whitelist", "file", "-err_detect", "explode", "-threads", "2"] +
                format + ["-i", url.path]
        }
        func inspect(_ url: URL, mov: Bool) throws -> ReviewProbe {
            // One extra packet distinguishes an oversized report from EOF.
            let file = scratch.appendingPathComponent(UUID().uuidString + ".json")
            defer { unlink(file.path) }
            let fields = "stream=index,codec_type,codec_name,width,height,sample_rate,channels,nb_read_frames,nb_read_packets:" +
                "stream_tags=language:stream_side_data=:packet=stream_index,pts_time,dts_time,duration_time,flags:packet_side_data="
            let args = [probe.path, "-read_intervals", "%+#65537", "-count_frames", "-count_packets",
                        "-show_entries", fields, "-of", "json=compact=1", "-o", file.path]
            try task.invoke(args + input(url, mov: mov), env, scratch, timeoutSeconds: 180)
            let (handle, size) = try reviewFile(file)
            defer { try? handle.close() }
            guard size <= 16 * 1024 * 1024, let bytes = try handle.read(upToCount: size + 1),
                  bytes.count == size, let result = try? JSONDecoder().decode(ReviewProbe.self, from: bytes),
                  (1...65536).contains(result.packets.count) else { throw Failure.output }
            return result
        }

        let before = try inspect(joined, mov: fragmented)
        guard before.streams.first?.codec_name == codec.rawValue else { throw Failure.deckFormat }
        guard before.audioTracks == (selectedAudio.map { [$0] } ?? []) else { throw Failure.deliveryAudio }
        guard (1...2).contains(before.streams.count),
              before.streams.count == 1 || before.streams.last?.codec_name == "aac"
        else { throw Failure.deckFormat }
        var args = [tool.path, "-nostdin", "-n", "-xerror", "-copyts", "-start_at_zero"]
        args += input(joined, mov: fragmented)
        args += ["-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_metadata:s", "-1",
                 "-map_chapters", "-1", "-c", "copy"]
        if let code = before.audioTracks.first?.language { args += ["-metadata:s:a:0", "language=" + code] }
        if codec == .hevc { args += ["-tag:v", "hvc1"] }
        if !fragmented && before.streams.count == 2 { args += ["-bsf:a", "aac_adtstoasc"] }
        args += ["-movie_timescale", "90000", "-video_track_timescale", "90000", "-avoid_negative_ts", "disabled",
                 "-movflags", "+faststart", "-fs", String(QuickEncodes.limit + 1), "-f", "mp4", output.path]
        try task.invoke(args, env, scratch, timeoutSeconds: 120)
        let (movie, size) = try reviewFile(output)
        defer { try? movie.close() }
        guard size <= QuickEncodes.limit else { throw Failure.deckLimit }
        let after = try inspect(output, mov: true)
        guard before.matches(after), renamex_np(output.path, destination.path, UInt32(RENAME_EXCL)) == 0
        else { throw Failure.output }
    }

    private static func reviewFile(_ url: URL) throws -> (FileHandle, Int) {
        func safe(_ s: stat) -> Bool {
            s.st_mode & S_IFMT == S_IFREG && s.st_uid == geteuid() && s.st_nlink == 1 &&
                s.st_size > 0 && s.st_flags & 0x40000000 == 0
        }
        var before = stat(), after = stat()
        guard lstat(url.path, &before) == 0, safe(before) else { throw Failure.output }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { throw Failure.output }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        guard fstat(fd, &after) == 0, safe(after), before.st_dev == after.st_dev,
              before.st_ino == after.st_ino, before.st_size == after.st_size else { throw Failure.output }
        return (handle, Int(after.st_size))
    }

    private struct ReviewProbe: Decodable {
        struct Stream: Decodable, Equatable {
            let index: Int
            let codec_type, codec_name, nb_read_frames, nb_read_packets: String
            let width, height, channels: Int?
            let sample_rate: String?
            var tags: [String:String]?
            // MP4 can add 'und' to untagged tracks. Compare the selected
            // audio language separately from codec and sample properties.
            var media: Self {
                var copy = self
                copy.tags = nil
                return copy
            }
        }
        struct Packet: Decodable {
            let stream_index: Int
            let pts_time, dts_time, duration_time, flags: String
        }
        let streams: [Stream]
        let packets: [Packet]
        var audioTracks: [AudioTrack] {
            streams.filter { $0.codec_type == "audio" }.map { AudioTrack($0.tags?["language"]) }
        }

        func matches(_ copy: Self) -> Bool {
            // Compare in decode order within each track, permitting different
            // interleaving. Anchor both tracks to the first video PTS. Allow
            // 100 microseconds for rescaling to video and audio clock ticks.
            guard streams.map(\.media) == copy.streams.map(\.media), audioTracks == copy.audioTracks,
                  packets.count == copy.packets.count,
                  let first = packets.first(where: { $0.stream_index == 0 }), first.flags.contains("K"),
                  let a = Double(first.pts_time),
                  let b = copy.packets.first(where: { $0.stream_index == 0 }).flatMap({ Double($0.pts_time) })
            else { return false }
            let shift = b - a, tolerance = 0.0001
            var count = 0
            for (index, stream) in streams.enumerated() {
                let original = packets.filter { $0.stream_index == index }
                let result = copy.packets.filter { $0.stream_index == index }
                guard stream.index == index, !original.isEmpty, result.count == original.count,
                      Int(stream.nb_read_packets) == original.count, Int(stream.nb_read_frames) == original.count
                else { return false }
                count += original.count
                for (p, q) in zip(original, result) {
                    guard p.flags == q.flags, !p.flags.contains("C"), !p.flags.contains("D"),
                          let pts = Double(p.pts_time), let dts = Double(p.dts_time), let length = Double(p.duration_time),
                          let newPTS = Double(q.pts_time), let newDTS = Double(q.dts_time), let newLength = Double(q.duration_time),
                          abs(newPTS - pts - shift) <= tolerance, abs(newDTS - dts - shift) <= tolerance,
                          length > 0, newLength > 0, abs(newLength - length) <= tolerance
                    else { return false }
                }
            }
            return count == packets.count
        }
    }
}
