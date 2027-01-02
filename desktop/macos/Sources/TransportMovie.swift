// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// The open panel supplies local files. No URL or command from JavaScript is
// accepted. Preserve the selected media streams and leave TS analysis on the original.
final class TransportMovie {
    enum Failure: LocalizedError {
        case input, tracks, remux, decoder, preview, cadence
        var errorDescription: String? {
            switch self {
            case .input: return "Choose a local .ts recording with 188-byte packets. Open recordings over 256 MiB one at a time from disk, with complete packets."
            case .tracks: return "For playback, choose a recording containing an MPEG-2, H.264 or HEVC program with a complete keyframe. Open the original in the MPEG-TS tab for packet analysis."
            case .remux: return "Could not copy the video and audio intact. Check for damaged packets or timing changes in the MPEG-TS tab, or choose a playable MP4."
            case .decoder: return "This Mac could not decode the copied video. Choose an H.264 MP4 or open a recording report in the MPEG-TS tab."
            case .cadence: return "Cannot verify MPEG-2 field timing. Choose progressive video or uniform 25 or 29.97 fps interlaced video. Inspect the original in the MPEG-TS tab."
            case .preview: return "Could not create a playable preview with the same timing. Check FFmpeg for libx264 and bwdif, try a shorter recording, or inspect the original in the MPEG-TS tab."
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
        let id, avg_frame_rate, time_base, sample_aspect_ratio, sample_rate: String?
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
        struct Program: Decodable { let program_id: Int; let pmt_pid: Int?; let streams: [Track]? }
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
        var mpeg2: Bool { video.codec_name == "mpeg2video" }
        var omittedAudio = ""
        var title: String {
            let picture = mpeg2 ? "MPEG-2 → H.264 review" : video.codec_name == "h264" ? "H.264" : "HEVC"
            let sound = audio.map {
                "\(($0.codec_name ?? "").uppercased()) PID \($0.pid!) · Source tag \(language ?? "unknown")"
            } ?? "Video only"
            return "Program \(program) · \(picture) PID \(video.pid!) · \(video.width!)×\(video.height!)\(video.fps) · \(sound)\(omittedAudio)"
        }
    }

    #if TRANSPORT_SMALL_LIMIT
    private static let limit = 32 * 1024
    #else
    private static let limit = 256 * 1024 * 1024
    #endif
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
    struct HLSCopy {
        let duration: Double
        let verifyProgram: (_ service: Int, _ pmt: Int, _ video: Int, _ videoCodec: String,
                            _ audio: Int?, _ audioCodec: String?) throws -> Bool
    }
    static func prepare(_ urls: [URL], task: VMAFJob, demo: Pick? = nil, pair: [Pick]? = nil, recorded: Pick? = nil,
                        packetWindow: Bool = false, hls: HLSCopy? = nil,
                        verifiedCopy: ((Pick) -> Void)? = nil, allowPreview: AllowPreview? = nil,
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
                                                   packetWindow: packetWindow, hls: hls,
                                                   allowPreview: allowPreview, verifiedCopy: verifiedCopy, choose: choose)
        }
    }

    private func copyTracks(_ source: Pick, number: Int, task: VMAFJob, fromPicker: Bool, stopped: Bool,
                            allowLarge: Bool, packetWindow: Bool, hls: HLSCopy?,
                            allowPreview: AllowPreview?, verifiedCopy: ((Pick) -> Void)?,
                            choose: Choose) throws -> Pick {
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        // Complete oversized imports stay on disk and use the full-take checks.
        let fullTake = source.size > Self.limit
        let hlsInterval = hls != nil
        let completeCopy = fullTake || hlsInterval
        guard source.current, source.size >= 3 * 188,
              !hlsInterval || (!packetWindow && source.size % 188 == 0),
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

        guard !completeCopy || leading == 0 else { throw Failure.input }

        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        guard probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent()
        else { throw VMAFJob.Failure.missing }
        let env = ["HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"]
        let probeSize = ["-probesize", "32M", "-analyzeduration", "10000000"]
        // -fs can overshoot while flushing packets and writing MP4 sample tables.
        let reserve = 128 * 1024 * 1024
        func freeBytes() throws -> Int {
            let attributes = try FileManager.default.attributesOfFileSystem(forPath: folder.path)
            guard let free = attributes[.systemFreeSize] as? NSNumber, free.intValue > reserve
            else { throw Failure.remux }
            return free.intValue
        }
        // Long local reads and transcodes can exceed the short job timeout.
        // Check the volume during each pass too, including FFprobe report writes.
        func run(_ args: [String]) throws {
            guard fullTake else { return try task.invoke(args, env, folder) }
            _ = try freeBytes()
            var lowSpace = false
            do {
                try task.invoke(args, env, folder, timeoutSeconds: 24 * 3600, finishDeadline: {
                    if (try? freeBytes()) == nil {
                        lowSpace = true
                        return .now()
                    }
                    return nil
                })
            } catch VMAFJob.Failure.timeout where lowSpace { throw Failure.remux }
            _ = try freeBytes()
            guard source.current else { throw Failure.input }
        }
        func inspect(_ url: URL, format: String) throws -> Probe {
            let name = UUID().uuidString + ".json"
            let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", format] + probeSize
            try run(args + ["-count_packets", "-show_entries",
                "program=program_id,pmt_pid:stream=id,codec_type,codec_name,width,height,avg_frame_rate,nb_read_packets,start_time,time_base,sample_aspect_ratio,sample_rate:stream_tags=language:program_stream_tags=language",
                "-of", "json", "-o", name, "-i", url.path])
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
            if tracks.filter({ $0.codec_type == "video" }).count > 1 { ask = true }
            for video in tracks where video.codec_type == "video" {
                let codecs = ["mpeg2video", "h264"].contains(video.codec_name) ? ["aac","ac3","eac3","mp2"] : ["aac","ac3","eac3"]
                func playable(_ track: Track) -> Bool {
                    track.pid != nil && track.count > 0 && track.start != nil && codecs.contains(track.codec_name ?? "")
                }
                let supported = audio.filter(playable)
                let omitted = audio.filter { !playable($0) }
                if !omitted.isEmpty { ask = true }
                let note = omitted.isEmpty ? "" : " · Unavailable audio: " + omitted.map {
                    ($0.codec_name ?? "unknown").uppercased() + " PID " + ($0.pid.map(String.init) ?? "?")
                }.joined(separator: ", ")
                guard video.pid != nil, (video.width ?? 0) > 0, (video.height ?? 0) > 0,
                      video.start != nil, video.count > 0, ["h264","hevc","mpeg2video"].contains(video.codec_name)
                else { continue }
                if supported.isEmpty {
                    choices.append(Media(video: video, audio: nil, program: program.program_id, language: nil, omittedAudio: note))
                }
                for track in supported {
                    choices.append(Media(video: video, audio: track, program: program.program_id,
                                         language: languages[track.pid!], omittedAudio: note))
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
        var temporary = folder.appendingPathComponent("copy.mp4")
        // Map by PID. FFmpeg and FFprobe can discover tracks in different orders.
        var command = [ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file",
                       "-copyts", "-start_at_zero", "-f", "mpegts"] + probeSize
        let review = before.mpeg2
        let convertAudio = before.audio?.codec_name == "mp2"
        if let hls {
            guard !ask, choices.count == 1, !review, !convertAudio,
                  let pmt = input.programs.first?.pmt_pid, (1...8190).contains(pmt),
                  input.streams.count == (before.audio == nil ? 1 : 2)
            else { throw Failure.tracks }
            guard try hls.verifyProgram(before.program, pmt, before.video.pid!, before.video.codec_name!,
                                       before.audio?.pid, before.audio?.codec_name) else { throw Failure.remux }
        }
        if review {
            guard let allowPreview else { throw Failure.preview }
            guard allowPreview(number, before.program) else { throw VMAFJob.Failure.cancelled }
            command += ["-threads:v", "2"]
        }
        if completeCopy || review {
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
        let report = folder.appendingPathComponent("scan.csv")
        defer { if review { try? FileManager.default.removeItem(at: report) } }
        var frameTicks: Int64?
        if review {
            // Inspect every decoded picture on the selected PID before choosing a field rate.
            guard before.video.time_base == "1/90000",
                  before.video.count <= (try freeBytes() - reserve) / 64 else { throw Failure.remux }
            let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", "mpegts"] + probeSize
            try run(args + ["-threads", "2", "-select_streams", "i:\(before.video.pid!)",
                "-show_frames", "-show_entries", "frame=pts,interlaced_frame,top_field_first,repeat_pict:frame_side_data=",
                "-of", "csv=p=0", "-o", report.path, "-i", source.url.path])
            var frames = try ProbeRows(report)
            var scan: String?
            var previous: Int64?
            var origin: Int64?
            let rate = before.video.avg_frame_rate?.split(separator: "/").compactMap { Double($0) } ?? []
            for i in 0..<before.video.count {
                if i % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                guard let row = try frames.row(), row.count >= 4, let pts = Int64(row[0]),
                      ["0","1"].contains(row[1]), ["0","1"].contains(row[2]), row[3] == "0"
                else { throw Failure.cadence }
                let mode = row[1] == "0" ? "progressive" : row[2] == "1" ? "tff" : "bff"
                guard scan == nil || scan == mode else { throw Failure.cadence }
                scan = mode
                if fullTake && mode == "progressive" {
                    // Reject missing, duplicate or discontinuous pictures. Fractional
                    // frame periods can round either way on the transport clock.
                    if i == 0 { origin = pts }
                    guard let origin, rate.count == 2, rate[1] > 0, (1...60).contains(rate[0] / rate[1]),
                          abs(Double(pts) - Double(origin) - Double(i) * 90000 * rate[1] / rate[0]) <= 1
                    else { throw Failure.cadence }
                }
                if mode != "progressive", let prior = previous {
                    let (step, overflow) = pts.subtractingReportingOverflow(prior)
                    guard !overflow, step == 3600 || step == 3003,
                          frameTicks == nil || frameTicks == step else { throw Failure.cadence }
                    frameTicks = step
                }
                previous = pts
            }
            guard try frames.row() == nil, scan == "progressive" || frameTicks != nil else { throw Failure.cadence }
            if frameTicks != nil {
                command += ["-vf", "bwdif=mode=send_field:parity=auto:deint=all"]
            }
            command += metadata + [
                "-c:v", "libx264", "-threads:v", "2", "-preset", "veryfast", "-crf", "18",
                "-pix_fmt", "yuv420p", "-bf", "0", "-fps_mode:v", "passthrough", "-enc_time_base:v", "1:90000"]
            command += convertAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-c:a", "copy"]
        } else {
            // An open GOP can deliver B pictures from the previous GOP after
            // the first keyframe. Apply just the drop predicate, with no noise.
            command += metadata + ["-c", "copy", "-bsf:v", "noise=drop=lt(pts\\,startpts)"]
            if convertAudio { command += ["-c:a", "aac", "-b:a", "192k"] }
            if before.video.codec_name == "hevc" { command += ["-tag:v", "hvc1"] }
        }
        var room = Self.limit
        if fullTake || review {
            let available = try freeBytes() - reserve
            // The scan already occupies disk. Budget for both packet logs,
            // field doubling, AAC priming/expansion and final MP4 sample tables.
            let sound = before.audio?.count ?? 0
            let packets = max(before.video.count * (frameTicks == nil ? 1 : 2),
                              convertAudio ? (sound * 1152 + 1023) / 1024 + 1 : sound)
            let allowance = fullTake && review ? 192 : 96
            guard packets <= available / allowance else { throw Failure.remux }
            room = min(fullTake ? Int.max : Self.limit, available - packets * allowance)
            guard room > 0 else { throw Failure.remux }
        }
        command += ["-movie_timescale", "90000", "-video_track_timescale", "90000",
                    "-avoid_negative_ts", "disabled", "-movflags", "+faststart",
                    "-fs", String(room), "-f", "mp4", temporary.path]
        do { try run(command) }
        catch VMAFJob.Failure.cancelled { throw VMAFJob.Failure.cancelled }
        catch Failure.remux { throw Failure.remux }
        catch { if review { throw Failure.preview }; throw error }
        guard source.current, var copied = Pick(temporary), copied.size > 0, copied.size <= room
        else { throw Failure.remux }
        if fullTake { _ = try freeBytes() }
        var streams = try inspect(temporary, format: "mov").streams
        var removedTail = 0
        if hlsInterval {
            try run([ffmpeg.path, "-nostdin", "-v", "error", "-xerror", "-abort_on", "empty_output_stream",
                     "-protocol_whitelist", "file", "-err_detect", "explode", "-threads", "2",
                     "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0", "-i", temporary.path,
                     "-map", "0:v:0", "-map", "0:a:0?", "-fps_mode", "passthrough", "-f", "null", "-"])
            guard copied.current else { throw Failure.remux }
        }
        if packetWindow && !review {
            func verifyPictures(_ movie: URL) throws {
                try task.invoke([ffmpeg.path, "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "file",
                    "-err_detect", "explode", "-threads", "2", "-f", "mov", "-i", movie.path,
                    "-map", "0:v:0", "-fps_mode", "passthrough", "-f", "null", "-"], env, folder, timeoutSeconds: 30)
            }
            do { try verifyPictures(temporary) }
            catch VMAFJob.Failure.unsupported {
                // EOF can flush an incomplete access unit in decode order. Accept
                // its omission only if that one change makes a full decode pass.
                guard let count = streams.first(where: { $0.codec_type == "video" })?.count, count > 1,
                      let filter = command.firstIndex(of: "-bsf:v"), source.current, copied.current
                else { throw Failure.remux }
                let repaired = folder.appendingPathComponent("complete.mp4")
                command[filter + 1] += "+eq(n\\,\(before.video.count - 1))"
                command[command.count - 1] = repaired.path
                try run(command)
                try verifyPictures(repaired)
                let repairedStreams = try inspect(repaired, format: "mov").streams
                guard repairedStreams.first(where: { $0.codec_type == "video" })?.count == count - 1,
                      let pick = Pick(repaired), pick.size > 0, pick.size <= room else { throw Failure.remux }
                try FileManager.default.removeItem(at: temporary)
                temporary = repaired
                copied = pick
                streams = repairedStreams
                removedTail = 1
            }
        }
        let audio = streams.first { $0.codec_type == "audio" }
        guard source.current, let video = streams.first(where: { $0.codec_type == "video" }),
              streams.count == (before.audio == nil ? 1 : 2), video.codec_name == (review ? "h264" : before.video.codec_name),
              (audio?.tags?.language ?? "und") == (before.language ?? "und"),
              video.count > 0, audio?.codec_name == (convertAudio ? "aac" : before.audio?.codec_name),
              convertAudio || audio?.count == before.audio?.count,
              let start = video.start, var first = before.video.start else { throw Failure.remux }
        let expectedPictures = before.video.count * (frameTicks == nil ? 1 : 2) - removedTail
        let skipped = expectedPictures - video.count
        // For full takes require a complete copy starting on a keyframe.
        // A successful -fs exit alone does not establish completeness.
        if completeCopy || review {
            if review, let sar = before.video.sample_aspect_ratio, sar != "0:1",
               (video.sample_aspect_ratio ?? "1:1") != sar { throw Failure.preview }
            guard skipped == 0, video.width == before.video.width, video.height == before.video.height,
                  video.time_base == "1/90000", before.video.time_base == video.time_base
            else { throw Failure.remux }
            // Stream copies keep demux order. MPEG-2 reviews have no output B frames.
            // Keep only one selected track's pair of timestamp logs on disk at a time.
            func verify(_ track: Track, selector: String, picture: Bool) throws {
                guard try (freeBytes() - reserve) / 96 >= track.count else { throw Failure.remux }
                let original = folder.appendingPathComponent("source.csv")
                let result = folder.appendingPathComponent("result.csv")
                defer {
                    try? FileManager.default.removeItem(at: original)
                    try? FileManager.default.removeItem(at: result)
                }
                let checkAudio = fullTake && review && !picture && !convertAudio
                func logPackets(_ url: URL, _ format: String, _ stream: String, _ log: URL) throws {
                    let args = [probe.path, "-v", "error", "-protocol_whitelist", "file", "-f", format] + probeSize
                    let fields = hlsInterval ? "pts_time,dts_time,duration_time,flags" :
                        checkAudio && format == "mpegts" ? "pts_time,duration_time,flags" : "pts_time,flags"
                    try run(args + ["-select_streams", stream, "-show_packets",
                        "-show_entries", "packet=\(fields):packet_side_data=", "-of", "csv=p=0",
                        "-o", log.path, "-i", url.path])
                }
                try logPackets(source.url, "mpegts", "i:\(track.pid!)", original)
                try logPackets(temporary, "mov", selector, result)
                var left = try ProbeRows(original, continuousAudio: checkAudio)
                var right = try ProbeRows(result)
                if review && picture {
                    // Decode order can differ for B pictures. Check packet
                    // integrity separately and replay the scan in display order.
                    var frames = try ProbeRows(report)
                    for i in 0..<track.count {
                        if i % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                        guard try left.next(requireKey: i == 0) != nil,
                              let row = try frames.row(), let tick = Int64(row[0]),
                              let out = try right.next(requireKey: i == 0) else { throw Failure.preview }
                        let pts = Double(tick) / 90000
                        guard abs((pts - first) - (out - start)) <= 0.00001 else { throw Failure.preview }
                        if let ticks = frameTicks {
                            // NTSC half frames fall halfway between two 90 kHz ticks.
                            let span = Double(ticks) / 90000
                            guard abs(pts - first - Double(i) * span) < 0.00001,
                                  let field = try right.next(requireKey: false),
                                  abs(field - start - (pts - first) - span / 2) < 0.000008
                            else { throw Failure.cadence }
                        }
                    }
                    guard try frames.row() == nil else { throw Failure.preview }
                } else if convertAudio && !picture {
                    // Layer II carries 1152 samples per frame. AAC adds one priming
                    // packet, which MP4 can hide with an edit at the origin.
                    guard let rate = Double(track.sample_rate ?? ""), rate > 0,
                          audio?.sample_rate == track.sample_rate, let a = track.start,
                          let count = audio?.count, count == (track.count * 1152 + 1023) / 1024 + 1
                    else { throw Failure.preview }
                    for i in 0..<track.count {
                        if i % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                        guard let t = try left.next(requireKey: false),
                              abs(t - a - Double(i * 1152) / rate) < 0.001 else { throw Failure.preview }
                    }
                    for i in 0..<count {
                        if i % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                        guard let t = try right.next(requireKey: false),
                              abs(t - start - (a - first) - Double((i - 1) * 1024) / rate) < 0.001
                        else { throw Failure.preview }
                    }
                } else if let hls {
                    let tolerance = picture ? 0.000012 : 0.001
                    var startPTS = Double.infinity, endPTS = -Double.infinity
                    for index in 0..<track.count {
                        if index % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                        let key = picture && index == 0
                        guard let a = try left.timedPacket(requireKey: key, tolerance: tolerance),
                              let b = try right.timedPacket(requireKey: key, tolerance: tolerance),
                              abs((a.pts - first) - (b.pts - start)) <= tolerance,
                              abs((a.dts - first) - (b.dts - start)) <= tolerance,
                              abs(a.duration - b.duration) <= tolerance
                        else { throw Failure.remux }
                        startPTS = min(startPTS, a.pts)
                        endPTS = max(endPTS, a.pts + a.duration)
                    }
                    guard try left.row() == nil, try right.row() == nil else { throw Failure.remux }
                    // A packet-aligned truncation can still decode cleanly.
                    guard !picture || abs(endPTS - startPTS - hls.duration) <= 0.002 else { throw Failure.remux }
                    guard source.current, copied.current else { throw Failure.remux }
                    return
                } else {
                    for index in 0..<track.count {
                        if index % 1024 == 0 && task.isCancelled { throw VMAFJob.Failure.cancelled }
                        let key = picture && index == 0
                        guard let a = try left.next(requireKey: key), let b = try right.next(requireKey: key),
                              abs((a - first) - (b - start)) <= (picture ? 0.00001 : 0.001)
                        else { throw Failure.remux }
                    }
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
            try run(args + ["-select_streams", "i:\(before.video.pid!)", "-show_packets",
                "-show_entries", "packet=pts_time,flags:packet_side_data=", "-of", "csv=p=0",
                "-read_intervals", "%+#\(skipped+17)",
                "-o", "prefix.csv", "-i", source.url.path])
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
        if !convertAudio, let a = before.audio?.start {
            guard let b = audio?.start, abs((a - first) - (b - start)) <= 0.001 else { throw Failure.remux }
        }
        let base = source.url.deletingPathExtension().lastPathComponent
        let title = base.utf8.count <= 180 ? base : "Recording"
        let label = "TS copy \(number) · P\(before.program)" + (before.audio == nil ? " · video only" : "")
        let sound = before.audio == nil ? " · video only" : convertAudio ? " · MP2 → AAC" : ""
        let reviewName = "\(title) · \(number) · P\(before.program) MPEG-2 → H.264\(sound) (TS preview).mp4"
        let output = folder.appendingPathComponent(review ? reviewName : "\(title) (\(label)).mp4")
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
                    try run(args + ["-select_streams", selector, "-show_packets",
                        "-show_entries", "packet=pts,pos:packet_side_data=", "-read_intervals", "%+#\(count+1)",
                        "-of", "csv=p=0", "-o", report.path, "-i", url.path])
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
                // Only the first field of each pair has an original PES timestamp.
                anchors = try Self.packetMap(original: original,
                    copy: frameTicks == nil ? copy : stride(from: 0, to: copy.count, by: 2).map { copy[$0] }, file: file, size: source.size,
                    leading: leading, pid: before.video.pid!, first: first, start: start)
            } catch VMAFJob.Failure.cancelled { throw VMAFJob.Failure.cancelled }
            catch { anchors = [] }
        }
        guard source.current else { throw Failure.input }
        let recording = TransportRecording(source, program: before.program, pid: before.video.pid!,
            audioPID: before.audio?.pid, leadingBytes: leading, picturePackets: anchors,
            fromPicker: fromPicker, stoppedTake: stopped)
        guard let pick = Pick(output, retaining: self, recording: recording, original: review ? source : nil), pick.size == copied.size
        else { throw Failure.remux }
        // Live review can use a playback proxy and still encode from this remux.
        if let verifiedCopy, !review, !convertAudio, skipped == 0, removedTail == 0, pick.current, !task.isCancelled {
            verifiedCopy(pick)
        }
        // Leave every readable stream copy untouched. A proxy is playback-only.
        let readable = Self.readable(output)
        if task.isCancelled { throw VMAFJob.Failure.cancelled }
        guard source.current, !(completeCopy || review) || pick.current else { throw Failure.input }
        if readable { return pick }
        if review { throw Failure.preview }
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

    private struct ProbeRows {
        private let file: FileHandle
        private var buffer = Data()

        private let continuousAudio: Bool
        private var nextAudioTime: Double?
        private var nextDecodeTime: Double?

        init(_ url: URL, continuousAudio: Bool = false) throws {
            file = try FileHandle(forReadingFrom: url)
            self.continuousAudio = continuousAudio
        }

        mutating func next(requireKey: Bool) throws -> Double? {
            guard let fields = try row() else { return nil }
            let flags = continuousAudio ? 2 : 1
            guard fields.count > flags, let time = Double(fields[0]), time.isFinite,
                  !fields[flags].contains("C"), !requireKey || fields[flags].contains("K")
            else { throw Failure.remux }
            if continuousAudio {
                guard let duration = Double(fields[1]), duration.isFinite, duration > 0,
                      abs(time - (nextAudioTime ?? time)) <= 0.001 else { throw Failure.remux }
                nextAudioTime = time + duration
            }
            return time
        }

        mutating func timedPacket(requireKey: Bool, tolerance: Double) throws -> (pts: Double, dts: Double, duration: Double)? {
            guard let fields = try row() else { return nil }
            guard fields.count >= 4, fields.dropFirst(4).allSatisfy(\.isEmpty),
                  let pts = Double(fields[0]), pts.isFinite,
                  let dts = Double(fields[1]), dts.isFinite,
                  let duration = Double(fields[2]), duration.isFinite, duration > 0,
                  !fields[3].contains("C"), !requireKey || fields[3].contains("K"),
                  abs(dts - (nextDecodeTime ?? dts)) <= tolerance else { throw Failure.remux }
            nextDecodeTime = dts + duration
            return (pts, dts, duration)
        }

        mutating func row() throws -> [Substring]? {
            while true {
                if let end = buffer.firstIndex(of: 10) {
                    let line = buffer[..<end]
                    buffer = buffer[buffer.index(after: end)...]
                    if line.isEmpty { continue }
                    return String(decoding: line, as: UTF8.self).split(separator: ",", omittingEmptySubsequences: false)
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
