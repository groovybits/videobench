// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// The open panel supplies local files. No URL or command from JavaScript is
// accepted. Preserve the selected media streams and leave TS analysis on the original.
final class TransportMovie {
    enum Failure: LocalizedError {
        case input, tracks, remux, decoder, preview
        var errorDescription: String? {
            switch self {
            case .input: return "Choose a local .ts recording with 188-byte packets. Open recordings over 256 MiB one at a time from disk, with complete packets."
            case .tracks: return "For playback, choose a recording containing an H.264 or HEVC program with a complete keyframe. Use the MPEG-TS tab for packet analysis."
            case .remux: return "Could not copy the video and audio intact. Check for damaged packets or timing changes, or choose a playable MP4."
            case .decoder: return "This Mac could not decode the copied video. Choose an H.264 MP4 or open a recording report in the MPEG-TS tab."
            case .preview: return "Could not create a playable preview with the same timing. Try a shorter recording or open a recording report in the MPEG-TS tab."
            }
        }
    }

    // The program and stream views are one FFprobe snapshot of a source tag.
    // Agreement here cannot establish continuity across PMT changes.
    // FFprobe can report a comma-separated list for a multilingual descriptor.
    static func audioLanguage(programTags: [String?], streamTags: [String?]) -> String? {
        func code(_ value: String?) -> String? {
            guard let value, value.utf8.count == 3,
                  value.utf8.allSatisfy({ (65...90).contains($0) || (97...122).contains($0) })
            else { return nil }
            let language = value.lowercased()
            return ["und", "mul", "mis", "zxx"].contains(language) ? nil : language
        }
        guard programTags.count == 1, streamTags.count == 1,
              let language = code(programTags[0]), language == code(streamTags[0]) else { return nil }
        return language
    }

    private struct Track: Decodable {
        struct Tags: Decodable { let language: String? }
        let tags: Tags?
        let id, avg_frame_rate, time_base: String?
        let width, height: Int?
        var pid: Int? {
            guard let id, id.hasPrefix("0x"), let value = Int(id.dropFirst(2), radix:16),
                  (1...8190).contains(value) else { return nil }
            return value
        }
        var fps: String {
            guard let text = avg_frame_rate else { return "" }
            let parts = text.split(separator: "/").compactMap { Double($0) }
            guard parts.count == 2, parts[1] > 0 else { return "" }
            return String(format:" · %.2f fps", parts[0] / parts[1])
        }
        let codec_type, codec_name, nb_read_packets, start_time: String?
        var count: Int { Int(nb_read_packets ?? "") ?? 0 }
        var start: Double? { Double(start_time ?? "") }
    }
    private struct Probe: Decodable {
        struct Program: Decodable { let program_id: Int; let streams: [Track]? }
        let programs: [Program]
        let streams: [Track]

        // Index once, since a program may offer many video/audio combinations.
        var audioLanguages: [Int: String] {
            let members = Dictionary(grouping: programs.flatMap { $0.streams ?? [] }, by: \.pid)
            let tracks = Dictionary(grouping: streams, by: \.pid)
            var labels = [Int: String]()
            for (id, rows) in members {
                guard let pid = id, rows.first?.codec_type == "audio",
                      let global = tracks[pid], global.first?.codec_type == "audio" else { continue }
                labels[pid] = TransportMovie.audioLanguage(programTags: rows.map { $0.tags?.language },
                                                           streamTags: global.map { $0.tags?.language })
            }
            return labels
        }
    }
    private struct Media {
        let video: Track
        let audio: Track?
        let program: Int
        let language: String?
        var title: String {
            let picture = video.codec_name == "h264" ? "H.264" : "HEVC"
            let sound = audio.map {
                "\(($0.codec_name ?? "").uppercased()) PID \($0.pid!) · Source tag \(language ?? "unknown")"
            } ?? "Video only"
            return "Program \(program) · \(picture) PID \(video.pid!) · \(video.width!)×\(video.height!)\(video.fps) · \(sound)"
        }
    }

    private static let limit = 256 * 1024 * 1024
    private let folder: URL

    private init() throws {
        folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("VideoBench-TS-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                               attributes: [.posixPermissions: 0o700])
    }
    deinit { try? FileManager.default.removeItem(at: folder) }

    typealias Choose = (_ fileNumber: Int, _ choices: [String]) -> Int?
    typealias AllowPreview = (_ fileNumber: Int, _ program: Int) -> Bool
    static func prepare(_ urls: [URL], task: VMAFJob, demo: Pick? = nil, pair: [Pick]? = nil, recorded: Pick? = nil, allowPreview: AllowPreview? = nil,
                        choose: Choose = { _,_ in nil }) throws -> [Pick] {
        guard (1...6).contains(urls.count) else { throw Failure.input }
        // The built-in TS grant keeps its private source alive for later packet reads.
        if let recorded, demo != nil || pair != nil || urls != [recorded.url] ||
            recorded.url.pathExtension.lowercased() != "ts" || !recorded.current { throw Failure.input }
        if let demo, urls != [demo.url] { throw Failure.input }
        if let pair, demo != nil || pair.count != 2 || pair.map({ $0.url }) != urls { throw Failure.input }
        // The bridge passes a demo, pair or recorded grant for every route
        // except its immediate open-panel selection.
        let fromPicker = demo == nil && pair == nil
        let allowLarge = recorded != nil || (fromPicker && urls.count == 1)
        return try urls.enumerated().map { index, url in
            guard url.isFileURL, let source = pair?[index] ?? recorded ?? demo ?? Pick(url) else { throw Failure.input }
            guard url.pathExtension.lowercased() == "ts" else { return source }
            return try TransportMovie().copyTracks(source, number: index + 1, task: task,
                                                   fromPicker: fromPicker, stopped: recorded != nil, allowLarge: allowLarge,
                                                   allowPreview: allowPreview, choose: choose)
        }
    }

    private func copyTracks(_ source: Pick, number: Int, task: VMAFJob, fromPicker: Bool, stopped: Bool,
                            allowLarge: Bool, allowPreview: AllowPreview?, choose: Choose) throws -> Pick {
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        // Complete oversized imports stay on disk and use the full-take checks.
        let fullTake = source.size > Self.limit
        guard source.current, source.size >= 3 * 188,
              !fullTake || (allowLarge && source.size % 188 == 0),
              try source.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true
        else { throw Failure.input }
        let file = try FileHandle(forReadingFrom: source.url)
        defer { try? file.close() }
        // A file cut from a recording may start or end in a partial packet.
        guard let header = try file.read(upToCount: 4 * 188), header.count >= 3 * 188,
              let leading = (0..<188).first(where: {
                  header[$0] == 0x47 && header[$0+188] == 0x47 && header[$0+376] == 0x47
              })
        else { throw Failure.input }

        guard !fullTake || leading == 0 else { throw Failure.input }

        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        guard probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent()
        else { throw VMAFJob.Failure.missing }
        let env = ["HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"]
        let probeSize = ["-probesize", "32M", "-analyzeduration", "10000000"]
        func inspect(_ url: URL, format: String) throws -> Probe {
            let name = UUID().uuidString + ".json"
            let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", format] + probeSize
            try task.invoke(args + ["-count_packets", "-show_entries",
                "program=program_id:stream=id,codec_type,codec_name,width,height,avg_frame_rate,nb_read_packets,start_time,time_base:stream_tags=language:program_stream_tags=language",
                "-of", "json", "-o", name, "-i", url.path], env, folder)
            let report = try FileHandle(forReadingFrom: folder.appendingPathComponent(name))
            defer { try? report.close() }
            guard let data = try report.read(upToCount: 262145), data.count <= 262144,
                  let info = try? JSONDecoder().decode(Probe.self, from: data) else { throw Failure.tracks }
            return info
        }

        let input = try inspect(source.url, format: "mpegts")
        let languages = input.audioLanguages
        var choices = [Media]()
        var ask = input.programs.count != 1
        for program in input.programs {
            guard let tracks = program.streams else { continue }
            let audio = tracks.filter { $0.codec_type == "audio" }
            let supported = audio.filter { $0.pid != nil && $0.count > 0 && $0.start != nil &&
                ["aac","ac3","eac3"].contains($0.codec_name) }
            if audio.count != supported.count { ask = true }
            for video in tracks where video.codec_type == "video" {
                guard video.pid != nil, (video.width ?? 0) > 0, (video.height ?? 0) > 0,
                      video.start != nil, video.count > 0, ["h264","hevc"].contains(video.codec_name)
                else { continue }
                if supported.isEmpty {
                    choices.append(Media(video: video, audio: nil, program: program.program_id, language: nil))
                }
                for track in supported {
                    choices.append(Media(video: video, audio: track, program: program.program_id,
                                         language: languages[track.pid!]))
                }
            }
        }
        guard (1...128).contains(choices.count) else { throw Failure.tracks }
        let before: Media
        if ask || choices.count > 1 {
            guard let i = choose(number, choices.map { $0.title }), choices.indices.contains(i)
            else { throw VMAFJob.Failure.cancelled }
            before = choices[i]
        } else { before = choices[0] }
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        guard source.current else { throw Failure.input }
        let temporary = folder.appendingPathComponent("copy.mp4")
        // Map by PID. FFmpeg and FFprobe can discover tracks in different orders.
        var command = [ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file",
                       "-copyts", "-start_at_zero", "-f", "mpegts"] + probeSize
        if fullTake {
            // PID mapping must identify exactly the tracks in the chosen program.
            guard input.programs.filter({ $0.program_id == before.program }).count == 1
            else { throw Failure.tracks }
            for track in [before.video, before.audio].compactMap({ $0 }) {
                let matches = input.streams.filter { $0.pid == track.pid }
                guard matches.count == 1, matches[0].codec_type == track.codec_type,
                      matches[0].codec_name == track.codec_name, matches[0].count == track.count
                else { throw Failure.tracks }
            }
            command += ["-xerror"]
        }
        command += ["-i", source.url.path, "-map", "0:i:\(before.video.pid!)"]
        if let audio = before.audio { command += ["-map", "0:i:\(audio.pid!)"] }
        // Strip all source metadata, restoring only the checked label of the mapped audio.
        let metadata = ["-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1"] +
            (before.language.map { ["-metadata:s:a:0", "language=\($0)"] } ?? [])
        // An open GOP can deliver B pictures from the previous GOP after
        // the first keyframe. Apply just the drop predicate, with no noise.
        command += metadata + ["-c", "copy", "-bsf:v", "noise=drop=lt(pts\\,startpts)"]
        if before.video.codec_name == "hevc" { command += ["-tag:v", "hvc1"] }
        // -fs can overshoot while flushing packets and writing MP4 sample tables.
        let reserve = 128 * 1024 * 1024
        func freeBytes() throws -> Int {
            let attributes = try FileManager.default.attributesOfFileSystem(forPath: folder.path)
            guard let free = attributes[.systemFreeSize] as? NSNumber, free.intValue > reserve
            else { throw Failure.remux }
            return free.intValue
        }
        var room = Self.limit
        if fullTake {
            let available = try freeBytes() - reserve
            // Two CSV rows per packet, including flags and trailing side-data fields.
            let packets = max(before.video.count, before.audio?.count ?? 0)
            guard packets <= available / 96 else { throw Failure.remux }
            room = available - packets * 96
            guard room > 0 else { throw Failure.remux }
        }
        command += ["-movie_timescale", "90000", "-video_track_timescale", "90000",
                    "-avoid_negative_ts", "disabled", "-movflags", "+faststart",
                    "-fs", String(room), "-f", "mp4", temporary.path]
        try task.invoke(command, env, folder)
        guard source.current, let copied = Pick(temporary), copied.size > 0, copied.size <= room
        else { throw Failure.remux }
        if fullTake { _ = try freeBytes() }
        let streams = try inspect(temporary, format: "mov").streams
        let audio = streams.first { $0.codec_type == "audio" }
        guard source.current, let video = streams.first(where: { $0.codec_type == "video" }),
              streams.count == (before.audio == nil ? 1 : 2), video.codec_name == before.video.codec_name,
              (audio?.tags?.language ?? "und") == (before.language ?? "und"),
              video.count > 0, audio?.codec_name == before.audio?.codec_name, audio?.count == before.audio?.count,
              let start = video.start, var first = before.video.start else { throw Failure.remux }
        let skipped = before.video.count - video.count
        // For full takes require a complete copy starting on a keyframe.
        // A successful -fs exit alone does not establish completeness.
        if fullTake {
            guard skipped == 0, video.width == before.video.width, video.height == before.video.height,
                  video.time_base == "1/90000", before.video.time_base == video.time_base
            else { throw Failure.remux }
            // Compare presentation times in demux order, including reordered pictures.
            // Keep only one selected track's pair of timestamp logs on disk at a time.
            func verify(_ track: Track, selector: String, picture: Bool) throws {
                guard try (freeBytes() - reserve) / 96 >= track.count else { throw Failure.remux }
                let original = folder.appendingPathComponent("source.csv")
                let result = folder.appendingPathComponent("result.csv")
                defer {
                    try? FileManager.default.removeItem(at: original)
                    try? FileManager.default.removeItem(at: result)
                }
                func logPackets(_ url: URL, _ format: String, _ stream: String, _ log: URL) throws {
                    let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", format] + probeSize
                    try task.invoke(args + ["-select_streams", stream, "-show_packets",
                        "-show_entries", "packet=pts_time,flags:packet_side_data=", "-of", "csv=p=0",
                        "-o", log.path, "-i", url.path], env, folder)
                }
                try logPackets(source.url, "mpegts", "i:\(track.pid!)", original)
                try logPackets(temporary, "mov", selector, result)
                var left = try PacketTimes(original)
                var right = try PacketTimes(result)
                for index in 0..<track.count {
                    if index % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                    let key = picture && index == 0
                    guard let a = try left.next(requireKey: key), let b = try right.next(requireKey: key),
                          abs((a - first) - (b - start)) <= (picture ? 0.00001 : 0.001)
                    else { throw Failure.remux }
                }
                guard try left.next(requireKey: false) == nil, try right.next(requireKey: false) == nil,
                      source.current, copied.current else { throw Failure.remux }
            }
            try verify(before.video, selector: "v:0", picture: true)
            if let sound = before.audio { try verify(sound, selector: "a:0", picture: false) }
        } else if skipped != 0 {
            // Verify the undecodable prefix including any reordered B pictures.
            guard (1...4095).contains(skipped) else { throw Failure.remux }
            let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts"] + probeSize
            try task.invoke(args + ["-select_streams", "i:\(before.video.pid!)", "-show_packets",
                "-show_entries", "packet=pts_time,flags:packet_side_data=", "-of", "csv=p=0",
                "-read_intervals", "%+#\(skipped+17)",
                "-o", "prefix.csv", "-i", source.url.path], env, folder)
            let prefix = try FileHandle(forReadingFrom: folder.appendingPathComponent("prefix.csv"))
            defer { try? prefix.close() }
            guard let data = try prefix.read(upToCount: 524289), data.count <= 524288,
                  let csv = String(data: data, encoding: .utf8) else { throw Failure.remux }
            let rows = csv.split(separator:"\n").map { $0.split(separator:",") }
            guard let key = rows.firstIndex(where: { $0.count >= 2 && $0[1].contains("K") }),
                  let pts = Double(rows[key][0]) else { throw Failure.remux }
            let following = rows.dropFirst(key + 1)
            let times = following.compactMap { $0.first.flatMap { Double($0) } }
            guard times.count == following.count, key + times.filter({ $0 < pts }).count == skipped
            else { throw Failure.remux }
            first = pts
        }
        if let a = before.audio?.start {
            guard let b = audio?.start, abs((a - first) - (b - start)) <= 0.001 else { throw Failure.remux }
        }
        let base = source.url.deletingPathExtension().lastPathComponent
        let title = base.utf8.count <= 180 ? base : "Recording"
        let label = "TS copy \(number) · P\(before.program)" + (before.audio == nil ? " · video only" : "")
        let output = folder.appendingPathComponent("\(title) (\(label)).mp4")
        guard source.current, copied.current else { throw Failure.remux }
        try FileManager.default.moveItem(at: temporary, to: output)
        // A missing clock or unsupported packet layout must never block playback.
        var anchors = [[Int]]()
        if before.video.time_base == "1/90000", video.time_base == "1/90000",
           before.video.count <= 4096, video.count <= 4096 {
            do {
                func packets(_ url: URL, format: String, selector: String, count: Int) throws -> [[Int?]] {
                    let report = folder.appendingPathComponent(UUID().uuidString + ".csv")
                    defer { try? FileManager.default.removeItem(at: report) }
                    let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", format] + probeSize
                    try task.invoke(args + ["-select_streams", selector, "-show_packets",
                        "-show_entries", "packet=pts,pos:packet_side_data=", "-read_intervals", "%+#\(count+1)",
                        "-of", "csv=p=0", "-o", report.path, "-i", url.path], env, folder)
                    let handle = try FileHandle(forReadingFrom: report)
                    defer { try? handle.close() }
                    guard let bytes = try handle.read(upToCount: 262145), bytes.count <= 262144,
                          let csv = String(data: bytes, encoding: .utf8) else { throw Failure.tracks }
                    let rows = csv.split(separator: "\n")
                    guard rows.count == count else { throw Failure.tracks }
                    return rows.map { $0.split(separator: ",", omittingEmptySubsequences: false).prefix(2).map { Int($0) } }
                }
                let original = try packets(source.url, format: "mpegts", selector: "i:\(before.video.pid!)",
                                           count: before.video.count)
                let copy = try packets(output, format: "mov", selector: "v:0", count: video.count)
                anchors = try Self.packetMap(original: original, copy: copy, file: file, size: source.size,
                    leading: leading, pid: before.video.pid!, first: first, start: start)
            } catch VMAFJob.Failure.cancelled { throw VMAFJob.Failure.cancelled }
            catch { anchors = [] }
        }
        guard source.current else { throw Failure.input }
        let recording = TransportRecording(source, program: before.program, pid: before.video.pid!,
            audioPID: before.audio?.pid, leadingBytes: leading, picturePackets: anchors,
            fromPicker: fromPicker, stoppedTake: stopped)
        guard let pick = Pick(output, retaining: self, recording: recording), pick.size == copied.size
        else { throw Failure.remux }
        // Leave every readable stream copy untouched. A proxy is playback-only.
        let readable = Self.readable(output)
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        guard source.current, !fullTake || pick.current else { throw Failure.input }
        if readable { return pick }
        guard !fullTake, pick.size <= Self.limit else { throw Failure.decoder }
        guard let allowPreview else { throw Failure.decoder }
        guard allowPreview(number, before.program) else { throw VMAFJob.Failure.cancelled }
        let name = "\(title) · \(number) · P\(before.program) (TS preview).mp4"
        let proxy = folder.appendingPathComponent(name)
        do {
            let free = try FileManager.default.attributesOfFileSystem(forPath: folder.path)[.systemFreeSize] as? NSNumber
            let room = min(Self.limit, (free?.intValue ?? 0) - 64 * 1024 * 1024)
            guard room > 0, video.count <= 300_000, (audio?.count ?? 0) <= 300_000 else { throw Failure.preview }
            try task.invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file",
                "-copyts", "-threads", "2", "-f", "mov", "-i", output.path, "-map", "0:v:0", "-map", "0:a:0?"] +
                metadata + ["-c:v", "libx264", "-threads:v", "2",
                "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", "-bf", "0",
                "-fps_mode", "passthrough", "-enc_time_base", "1:90000", "-c:a", "copy",
                "-movie_timescale", "90000", "-video_track_timescale", "90000", "-avoid_negative_ts", "disabled",
                "-movflags", "+faststart", "-fs", String(room), "-f", "mp4", proxy.path], env, folder)
            guard let preview = Pick(proxy, retaining: self, recording: recording), preview.size <= room, preview.isPreviewProxy,
                  source.current, pick.current else { throw Failure.preview }
            let copied = try inspect(proxy, format: "mov").streams
            let previewAudio = copied.first { $0.codec_type == "audio" }
            guard copied.count == streams.count, copied.first?.codec_name == "h264",
                  (previewAudio?.tags?.language ?? "und") == (before.language ?? "und"),
                  previewAudio?.codec_name == audio?.codec_name
            else { throw Failure.preview }

            // A changed cadence or lost gap would make even a preview misleading.
            func timestamps(_ url: URL, _ index: Int, _ count: Int, decode: Bool = false) throws -> [Int64] {
                let path = folder.appendingPathComponent(UUID().uuidString + ".csv")
                defer { try? FileManager.default.removeItem(at: path) }
                let item = decode ? "frame" : "packet"
                try task.invoke([probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", "mov",
                    "-select_streams", String(index), "-show_" + item + "s", "-show_entries", item + "=pts:" + item + "_side_data=",
                    "-of", "csv=p=0", "-o", path.path, "-i", url.path], env, folder)
                let handle = try FileHandle(forReadingFrom: path)
                defer { try? handle.close() }
                guard let bytes = try handle.read(upToCount: count * 24 + 1), bytes.count <= count * 24,
                      let text = String(data: bytes, encoding: .utf8) else { throw Failure.preview }
                let rows = text.split(separator: "\n")
                // FFprobe can add trailing empty CSV fields for omitted side data.
                let pts = rows.compactMap { Int64($0.prefix { $0 != "," }) }
                guard pts.count == count, rows.count == count else { throw Failure.preview }
                return decode ? pts : pts.sorted()
            }
            for (i, track) in streams.enumerated() {
                let count = copied[i].count
                guard count > 0, count <= track.count, let timeBase = track.time_base,
                      timeBase == copied[i].time_base, track.codec_type == copied[i].codec_type
                else { throw Failure.preview }
                let packets = try timestamps(output, i, track.count)
                let result = try timestamps(proxy, i, count)
                if track.codec_type == "video" {
                    let decoded = try timestamps(output, i, count, decode: true)
                    guard Self.validPreviewTimes(packets: packets, decoded: decoded, result: result)
                    else { throw Failure.preview }
                } else if packets != result { throw Failure.preview }
            }
            guard Self.readable(proxy) else { throw Failure.preview }
            try FileManager.default.removeItem(at: output)
            return preview
        } catch VMAFJob.Failure.cancelled { throw VMAFJob.Failure.cancelled }
        catch { throw Failure.preview }
    }

    private struct PacketTimes {
        private let file: FileHandle
        private var buffer = Data()

        init(_ url: URL) throws { file = try FileHandle(forReadingFrom: url) }

        mutating func next(requireKey: Bool) throws -> Double? {
            while true {
                if let end = buffer.firstIndex(of: 10) {
                    let line = buffer[..<end]
                    buffer = buffer[buffer.index(after: end)...]
                    if line.isEmpty { continue }
                    let fields = String(decoding: line, as: UTF8.self).split(separator: ",", omittingEmptySubsequences: false)
                    guard fields.count >= 2, let time = Double(fields[0]), time.isFinite,
                          !fields[1].contains("C"), !requireKey || fields[1].contains("K")
                    else { throw Failure.remux }
                    return time
                }
                guard buffer.count <= 128 else { throw Failure.remux }
                guard let chunk = try file.read(upToCount: 65536), !chunk.isEmpty else {
                    guard buffer.isEmpty else { throw Failure.remux }
                    return nil
                }
                buffer.append(chunk)
            }
        }
    }

    // FFprobe locates candidate packets on the selected video PID. Validate
    // each location against the original PES header, including the 33-bit PTS.
    // The stream copy is allowed one clock translation and no rate change.
    static func packetMap(original: [[Int?]], copy: [[Int?]], file: FileHandle, size: Int,
                          leading: Int, pid: Int, first: Double, start: Double) throws -> [[Int]] {
        let cycle = 1 << 33
        guard abs(first) < 1e9, abs(start) < 1e9, (1...4096).contains(original.count),
              (1...original.count).contains(copy.count) else { return [] }
        let offset = Int((first * 90000).rounded()) - Int((start * 90000).rounded())
        var locations = [Int:Int]()
        for row in original {
            guard row.count == 2, let pts = row[0], let pos = row[1], pos >= leading, pos <= size-188,
                  pos % 188 == leading, (-1_000_000_000_000...1_000_000_000_000).contains(pts),
                  locations.updateValue(pos, forKey: pts) == nil else { return [] }
        }
        var rows = [[Int]](), seen = Set<Int>()
        for item in copy {
            guard let tick = item.first ?? nil, (-1_000_000_000_000...1_000_000_000_000).contains(tick),
                  seen.insert(tick).inserted else { return [] }
            let pts = tick + offset
            guard let pos = locations[pts] else { return [] }
            try file.seek(toOffset: UInt64(pos))
            guard let bytes = try file.read(upToCount: 188), bytes.count == 188,
                  bytes[0] == 0x47, bytes[1] & 0xc0 == 0x40,
                  (Int(bytes[1] & 31) << 8 | Int(bytes[2])) == pid,
                  bytes[3] & 0xd0 == 0x10 else { continue }
            let i = bytes[3] & 32 == 0 ? 4 : 5 + Int(bytes[4])
            guard i + 14 <= 188, bytes[i] == 0, bytes[i+1] == 0, bytes[i+2] == 1,
                  bytes[i+3] & 0xf0 == 0xe0, bytes[i+6] & 0xf0 == 0x80,
                  bytes[i+7] & 128 != 0, bytes[i+8] >= 5,
                  bytes[i+9] >> 4 == bytes[i+7] >> 6,
                  bytes[i+9] & bytes[i+11] & bytes[i+13] & 1 == 1 else { continue }
            let high = Int(bytes[i+9] >> 1 & 7) << 30 | Int(bytes[i+10]) << 22
            let low = Int(bytes[i+11] >> 1) << 15 | Int(bytes[i+12]) << 7 | Int(bytes[i+13] >> 1)
            if (high | low) == (pts & (cycle-1)) { rows.append([tick, pts, pos]) }
        }
        return rows
    }

    // A sliced recording can start with an undecodable GOP. Only that prefix
    // may be absent. Keep every decodable picture on the same clock.
    static func validPreviewTimes(packets: [Int64], decoded: [Int64], result: [Int64]) -> Bool {
        !decoded.isEmpty && decoded == result && packets.suffix(decoded.count).elementsEqual(decoded)
    }

    private static func readable(_ url: URL) -> Bool {
        do {
            let reader = try MovieReader(url: url, startUs: 0, endUs: 7 * 24 * 3600 * 1_000_000,
                                         width: 64, height: 36)
            defer { reader.cancel() }
            return try reader.next() != nil
        } catch { return false }
    }
}
