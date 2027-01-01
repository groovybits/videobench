// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import CryptoKit

// Run prepare on VMAFJob's cancellable worker. WebKit receives only the
// playback file. The native grant keeps the original for scoring and encoding.
final class PlaybackCopy {
    enum Failure: LocalizedError {
        case changed, tools, size, playback, audioTiming
        case largeDeliverySpace
        var errorDescription: String? {
            switch self {
            case .changed: return "The selected MP4 changed or is unavailable. Choose it again."
            case .tools: return "This Mac needs Homebrew FFmpeg and FFprobe to play this AV1 MP4."
            case .size: return "Choose a shorter AV1 clip and check free space. The source and playback copy can each be up to 256 MiB."
            case .largeDeliverySpace: return "There is insufficient free space for the H.264 playback copy for B."
            case .audioTiming: return "Could not preserve AC-3 or E-AC-3 timing in the playback copy. The original file is unchanged."
            case .playback: return "Could not make a playable H.264 copy with the same frame and audio timing. Check the AV1 file and FFmpeg installation."
            }
        }
    }

    static let limit = 256 * 1024 * 1024
    static let reviewReserve = 64 * 1024 * 1024

    enum PrecisionCodec: String {
        case h264, hevc

        var reportedProfile: String { self == .h264 ? "High 4:2:2" : "Rext" }
    }

    static let av1Suffix = " (AV1 playback).mp4"
    static let precisionSuffix = " (4-2-2 playback).mp4"

    static func isCopyName(_ name: String) -> Bool {
        name.hasSuffix(av1Suffix) || name.hasSuffix(precisionSuffix)
    }

    static func availableCapacity(at folder: URL) -> Int? {
        let attributes = try? FileManager.default.attributesOfFileSystem(forPath: folder.path)
        return (attributes?[.systemFreeSize] as? NSNumber)?.intValue
    }

    #if VB_LIBAV_CHECK
    // File offsets must round-trip exactly through the JS validator and handoff.
    static let largeDeliveryLimit = (1 << 53) - 1
    static let largeDeliveryReserve = 128 * 1024 * 1024

    // Before encoding, budget for two copies of the original. Once staged,
    // charge only the pending snapshot and give playback the remaining space.
    static func deliveryRoom(free: Int?, snapshot: Int? = nil) throws -> Int {
        guard let free, free > largeDeliveryReserve else { throw Failure.largeDeliverySpace }
        let usable = free - largeDeliveryReserve
        if let snapshot {
            guard snapshot >= 0, snapshot < usable else { throw Failure.largeDeliverySpace }
            return min(largeDeliveryLimit, usable - snapshot)
        }
        guard usable > 2 else { throw Failure.largeDeliverySpace }
        return min(largeDeliveryLimit, (usable - 1) / 2)
    }

    // Only verified direct B can fall back to disk. A small AV1 original
    // can exceed the ordinary limit when converted to H.264.
    static func boundedDelivery<T>(originalSize: Int, prepare: () throws -> T) throws -> T? {
        guard originalSize <= limit else { return nil }
        do { return try prepare() }
        catch Failure.size { return nil }
    }

    static func prepareLargeDelivery(_ source: Pick, task: VMAFJob) throws -> Pick {
        guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
        guard source.size <= largeDeliveryLimit else { throw Failure.playback }
        guard source.size > 0 else { throw Failure.size }
        guard source.current, isCandidate(source) else { throw Failure.changed }
        let copy = try PlaybackCopy().convert(source, task: task, requireMovieReader: false,
                                              largeDelivery: true)
        guard copy.original?.identity == source.identity else { throw Failure.playback }
        return copy
    }
    #endif
    private let folder: URL
    private init() throws {
        folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("VideoBench-Playback-" + UUID().uuidString, isDirectory: true)
        guard mkdir(folder.path, 0o700) == 0 else { throw Failure.size }
    }
    deinit { try? FileManager.default.removeItem(at: folder) }

    private static func openSource(_ source: Pick) throws -> FileHandle {
        var st = stat()
        guard source.url.isFileURL, source.current,
              (try? source.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal) == true,
              lstat(source.url.path, &st) == 0, st.st_flags & 0x40000000 == 0 else { throw Failure.changed }
        let fd = open(source.url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { throw Failure.changed }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        guard fstat(fd, &st) == 0, st.st_mode & S_IFMT == S_IFREG, st.st_dev == source.device,
              st.st_ino == source.inode, st.st_size == source.size else { throw Failure.changed }
        return file
    }

    // This is only a hint for the playback fallback. FFprobe still confirms
    // the codec before conversion. Never search media bytes or padding.
    static func isCandidate(_ source: Pick) -> Bool {
        guard source.url.pathExtension.lowercased() == "mp4", source.recording == nil,
              let file = try? openSource(source) else { return false }
        defer { try? file.close() }
        return (try? hintsAV1(file, size: source.size)) == true && source.current
    }

    // Bound each pass independently. Read headers and small fixed fields
    // only, even when the movie box follows a large media payload.
    private final class Boxes {
        private let file: FileHandle
        private(set) var remaining = 512

        init(_ file: FileHandle) { self.file = file }

        func read(_ offset: Int, _ length: Int) throws -> Data {
            try file.seek(toOffset: UInt64(offset))
            guard let bytes = try file.read(upToCount: length), bytes.count == length else { throw Failure.playback }
            return bytes
        }
        func box(_ start: Int, _ end: Int, top: Bool) throws -> (type: String, body: Range<Int>) {
            guard remaining > 0, end - start >= 8 else { throw Failure.playback }
            remaining -= 1
            let head = try read(start, 8)
            var length = head.prefix(4).reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
            var header = 8
            if length == 1 {
                guard end - start >= 16 else { throw Failure.playback }
                header = 16
                length = try read(start + 8, 8).reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
            } else if length == 0 && top {
                length = UInt64(end - start)
            }
            guard length >= header, length <= end - start else { throw Failure.playback }
            return (String(decoding: head.suffix(4), as: UTF8.self), (start + header)..<(start + Int(length)))
        }

        func children(_ range: Range<Int>, top: Bool = false) throws -> [String:[Range<Int>]] {
            var result = [String:[Range<Int>]]()
            var cursor = range.lowerBound
            while cursor < range.upperBound {
                let child = try box(cursor, range.upperBound, top: top)
                result[child.type, default: []].append(child.body)
                cursor = child.body.upperBound
            }
            return result
        }
    }

    private static func hintsAV1(_ file: FileHandle, size: Int) throws -> Bool {
        let boxes = Boxes(file)
        let first = try boxes.box(0, size, top: true)
        guard first.type == "ftyp", size - first.body.upperBound >= 8,
              (8...32768).contains(first.body.count), first.body.count % 4 == 0 else { return false }
        let brands = try boxes.read(first.body.lowerBound, first.body.count)
        // Offset 4 is the minor version, not a compatible brand.
        for offset in stride(from: 0, to: brands.count, by: 4) where offset != 4 {
            if brands[offset..<(offset + 4)].elementsEqual("av01".utf8) { return true }
        }

        let path = ["moov", "trak", "mdia", "minf", "stbl", "stsd"]
        func search(_ range: Range<Int>, depth: Int) throws -> Bool {
            var cursor = range.lowerBound
            if depth == path.count {
                guard range.count >= 8 else { throw Failure.playback }
                let info = try boxes.read(cursor, 8)
                let count = info.suffix(4).reduce(0) { ($0 << 8) | Int($1) }
                guard info.prefix(4).allSatisfy({ $0 == 0 }), count <= boxes.remaining else { throw Failure.playback }
                cursor += 8
                var found = false
                for _ in 0..<count {
                    let entry = try boxes.box(cursor, range.upperBound, top: false)
                    // A VisualSampleEntry has 78 fixed bytes before child boxes.
                    if entry.type == "av01" {
                        guard entry.body.count >= 78 else { throw Failure.playback }
                        found = true
                    }
                    cursor = entry.body.upperBound
                }
                guard cursor == range.upperBound else { throw Failure.playback }
                return found
            }
            while cursor < range.upperBound {
                let child = try boxes.box(cursor, range.upperBound, top: depth == 0)
                if child.type == path[depth], try search(child.body, depth: depth + 1) { return true }
                cursor = child.body.upperBound
            }
            return false
        }
        return try search(first.body.upperBound..<size, depth: 0)
    }

    private static func playable(_ url: URL) -> Bool {
        do {
            let reader = try MovieReader(url: url, startUs: 0, endUs: 7 * 24 * 3600 * 1_000_000,
                                         width: 64, height: 36)
            defer { reader.cancel() }
            return try reader.next() != nil
        } catch { return false }
    }

    static func prepare(_ source: Pick, task: VMAFJob, requireMovieReader: Bool = true) throws -> Pick {
        guard source.current else { throw Failure.changed }
        guard isCandidate(source), !playable(source.url) else {
            guard source.current else { throw Failure.changed }
            return source
        }
        return try prepareBounded(source, task: task, requireMovieReader: requireMovieReader, precision: nil)
    }

    // The delivered original remains untouched. A portable proxy is needed
    // because native decoding alone does not establish WebKit compatibility.
    static func preparePrecisionDelivery(_ source: Pick, codec: PrecisionCodec, task: VMAFJob) throws -> Pick {
        #if VB_LIBAV_CHECK
        guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
        guard (1...largeDeliveryLimit).contains(source.size), source.current else { throw Failure.changed }
        let copy = try PlaybackCopy().convert(source, task: task, requireMovieReader: false,
                                              largeDelivery: true, precision: codec)
        guard copy.original?.identity == source.identity else { throw Failure.playback }
        return copy
        #else
        try prepareBounded(source, task: task, requireMovieReader: false, precision: codec)
        #endif
    }

    private static func prepareBounded(_ source: Pick, task: VMAFJob, requireMovieReader: Bool,
                                       precision: PrecisionCodec?) throws -> Pick {
        guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
        guard (1...limit).contains(source.size) else { throw Failure.size }
        do {
            return try PlaybackCopy().convert(source, task: task, requireMovieReader: requireMovieReader,
                                              precision: precision)
        }
        catch VMAFJob.Failure.cancelled { throw VMAFJob.Failure.cancelled }
        catch VMAFJob.Failure.missing { throw Failure.tools }
        catch let error as Failure { throw error }
        catch { throw Failure.playback }
    }

    private static func read(_ source: Pick, limit: Int = PlaybackCopy.limit,
                             consume: (Data) throws -> Void) throws {
        guard (1...limit).contains(source.size) else { throw Failure.size }
        let input = try openSource(source)
        defer { try? input.close() }
        var remaining = source.size
        while remaining > 0 {
            try autoreleasepool {
                guard let data = try? input.read(upToCount: min(remaining, 1024 * 1024)), !data.isEmpty
                else { throw Failure.changed }
                try consume(data)
                remaining -= data.count
            }
        }
        guard source.current else { throw Failure.changed }
    }

    static func digest(_ pick: Pick) throws -> String {
        var hash = SHA256()
        try read(pick) { hash.update(data: $0) }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    // Only a native playback grant binds these two files. The score belongs
    // to the original, while the file the player can hash is the H.264 copy.
    static func hashes(_ file: Pick) throws -> [String] {
        guard let original = file.original, original.original == nil, file.recording == nil,
              isCopyName(file.url.lastPathComponent),
              original.identity != file.identity, file.current else { throw Failure.changed }
        let result = try [original, file].map(digest)
        guard original.current, file.current else { throw Failure.changed }
        return result
    }

    // Both tools read the same private bytes. Never reopen a replaceable
    // user pathname in a subprocess or let an MP4 reference another file.
    static func snapshot(_ source: Pick, to destination: URL) throws {
        try snapshot(source, to: destination, limit: limit, task: nil)
    }

    private static func snapshot(_ source: Pick, to destination: URL, limit: Int, task: VMAFJob?, reserve: Int = 0) throws {
        let fd = open(destination.path, O_WRONLY | O_EXCL | O_CREAT | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw Failure.size }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? output.close() }
        try Self.read(source, limit: limit) {
            if task?.isCancelled == true { throw VMAFJob.Failure.cancelled }
            if reserve > 0 {
                let free = availableCapacity(at: destination.deletingLastPathComponent()) ?? 0
                guard free >= reserve + $0.count else { throw Failure.largeDeliverySpace }
            }
            try output.write(contentsOf: $0)
        }
    }

    private struct Probe: Decodable {
        struct Stream: Decodable {
            let index: Int
            let codec_type, codec_name, time_base: String
            let profile, pix_fmt, field_order: String?
            let width, height: Int?
            let start_pts, duration_ts: Int64?
            let id: String?
            let tags: [String:String]?

            var dolby: Bool { codec_name == "ac3" || codec_name == "eac3" }

            // MOV rounds a leading empty edit to the nearest audio sample on
            // input, then floors that sample back to movie ticks on output.
            // If the input rounded down, the muxer needs the upper sample
            // to reproduce the same edit. Inspect the original gap on fine clocks.
            func roundedDownStart(movieScale: Int, movie: Movie?) -> Bool {
                guard let first = start_pts, first > 0, time_base.hasPrefix("1/"),
                      let rate = Int32(time_base.dropFirst(2)), rate > 0 else { return false }
                let samples = Int(first % Int64(rate))
                let remainder = samples * movieScale % Int(rate)
                if rate > movieScale {
                    // Only one movie tick can round to this audio sample.
                    return 2 * (Int(rate) - remainder) < movieScale
                }
                // Two different empty edits can yield the same first sample.
                // Use the upper sample only if it restores the actual edit.
                guard let id = trackID, let gap = movie?.emptyEdits[id],
                      movieScale < 2 * Int(rate) else { return false }
                let (ticks, overflow) = first.multipliedReportingOverflow(by: Int64(movieScale))
                guard !overflow, ticks <= Int64.max - Int64(movieScale) else { return false }
                return ticks / Int64(rate) < gap &&
                    (ticks + Int64(movieScale)) / Int64(rate) == gap
            }

            var trackID: UInt32? {
                guard let id, id.hasPrefix("0x") else { return nil }
                return UInt32(id.dropFirst(2), radix: 16)
            }
        }
        struct Packet: Decodable {
            let stream_index: Int
            let pts: Int64
            let duration: Int64?
        }
        let streams: [Stream]
        let packets: [Packet]
        var video: [Stream] { streams.filter { $0.codec_type == "video" } }
        var audio: [Stream] { streams.filter { $0.codec_type == "audio" } }
        func times(_ track: Stream) -> [Int64] {
            packets.compactMap { $0.stream_index == track.index ? $0.pts : nil }.sorted()
        }
    }

    private struct Movie {
        var scale: Int?
        var labels = [UInt32:String]()
        var durations = [UInt32:UInt64]()
        var emptyEdits = [UInt32:Int64]()
    }

    // Recognize a leading gap followed by media starting at zero. Leave
    // other edit lists alone. Each entry has two time fields and a 1.0 rate.
    private static func emptyEdit(_ boxes: Boxes, _ edits: [Range<Int>]?) throws -> Int64? {
        guard let edits, edits.count == 1,
              let lists = try boxes.children(edits[0])["elst"], lists.count == 1,
              [32, 48].contains(lists[0].count) else { return nil }
        let data = try boxes.read(lists[0].lowerBound, lists[0].count)
        let width = data.count == 32 ? 4 : 8
        guard data[0] == (width == 4 ? 0 : 1),
              data[1..<8].elementsEqual([0, 0, 0, 0, 0, 0, 2]),
              data[(8 + width)..<(8 + 2 * width)].allSatisfy({ $0 == 255 }),
              data[(8 + 2 * width)..<(12 + 2 * width)].elementsEqual([0, 1, 0, 0]),
              data[(12 + 3 * width)..<(12 + 4 * width)].allSatisfy({ $0 == 0 }),
              data.suffix(4).elementsEqual([0, 1, 0, 0]) else { return nil }
        let gap = data[8..<(8 + width)].reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
        return Int64(exactly: gap)
    }

    // FFprobe can expose only one language even when an extended declaration
    // conflicts with mdhd. Require agreement by track ID on the private snapshot.
    // As in the player, an ambiguous or absent label stays unknown.
    private static func movieInfo(_ url: URL, size: Int) throws -> Movie {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let boxes = Boxes(file)
        let top = try boxes.children(0..<size, top: true)
        guard let movies = top["moov"], movies.count == 1 else { throw Failure.playback }
        let movie = try boxes.children(movies[0])
        var ids = Set<UInt32>()
        var info = Movie()
        if let headers = movie["mvhd"], headers.count == 1, let header = headers.first, header.count >= 4 {
            let version = try boxes.read(header.lowerBound, 1)[0]
            let offset = version == 0 ? 12 : 20
            if version <= 1, header.count >= offset + 4 {
                let scale = try boxes.read(header.lowerBound + offset, 4).reduce(0) { ($0 << 8) | Int($1) }
                if (1...Int(Int32.max)).contains(scale) { info.scale = scale }
            }
        }
        for track in movie["trak"] ?? [] {
            let entry = try boxes.children(track)
            guard let headers = entry["tkhd"], headers.count == 1, headers[0].count >= 4 else { throw Failure.playback }
            let start = headers[0].lowerBound
            let version = try boxes.read(start, 1)[0]
            let offset = version == 0 ? 12 : 20
            guard version <= 1, headers[0].count >= offset + 4 else { throw Failure.playback }
            let id = try boxes.read(start + offset, 4).reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
            guard id != 0, ids.insert(id).inserted else { throw Failure.playback }
            guard let media = entry["mdia"], media.count == 1 else { continue }
            let fields = try boxes.children(media[0])
            guard let handlers = fields["hdlr"], handlers.count == 1, handlers[0].count >= 12,
                  try boxes.read(handlers[0].lowerBound + 8, 4).elementsEqual("soun".utf8),
                  let clocks = fields["mdhd"], clocks.count == 1, clocks[0].count >= 24 else { continue }
            let clock = clocks[0]
            let v = try boxes.read(clock.lowerBound, 1)[0]
            guard v <= 1, v == 0 || clock.count >= 36 else { continue }
            // The codec parser can report a full last frame even when the
            // actual MP4 sample ends earlier. Retain the media duration too.
            let duration = try boxes.read(clock.lowerBound + (v == 0 ? 16 : 24), v == 0 ? 4 : 8)
                .reduce(UInt64(0)) { ($0 << 8) | UInt64($1) }
            if duration > 0 { info.durations[id] = duration }
            if let gap = try emptyEdit(boxes, entry["edts"]), gap > 0 { info.emptyEdits[id] = gap }
            guard fields["elng"] == nil else { continue }
            let word = try boxes.read(clock.lowerBound + (v == 0 ? 20 : 32), 2)
                .reduce(0) { ($0 << 8) | Int($1) }
            let letters = [10, 5, 0].map { UInt8((word >> $0) & 31) + 96 }
            guard word < 0x8000, letters.allSatisfy({ (97...122).contains($0) }) else { continue }
            let code = String(decoding: letters, as: UTF8.self)
            if !["und", "mul", "mis", "zxx"].contains(code) { info.labels[id] = code }
        }
        return info
    }

    private func convert(_ source: Pick, task: VMAFJob, requireMovieReader: Bool,
                         largeDelivery: Bool = false, precision: PrecisionCodec? = nil) throws -> Pick {
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        guard probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent() else { throw Failure.tools }
        var limit = Self.limit
        var reserve = Self.reviewReserve
        let free = Self.availableCapacity(at: folder)
        var room = min(limit, max(0, (free ?? 0) - reserve) - source.size)
        #if VB_LIBAV_CHECK
        if largeDelivery {
            limit = Self.largeDeliveryLimit
            reserve = Self.largeDeliveryReserve
            room = try Self.deliveryRoom(free: free, snapshot: source.size)
        }
        #endif
        func lowOnDisk() -> Bool {
            (Self.availableCapacity(at: folder) ?? 0) < reserve
        }
        guard room > 0 else { throw Failure.size }
        let copySizeFailure: Failure = largeDelivery ? .largeDeliverySpace : .size
        do {
            try Self.snapshot(source, to: folder.appendingPathComponent("input.mp4"), limit: limit, task: task,
                              reserve: largeDelivery ? reserve : 0)
        } catch let error as NSError where largeDelivery && error.domain == NSCocoaErrorDomain &&
            error.code == NSFileWriteOutOfSpaceError {
            throw Failure.largeDeliverySpace
        } catch Failure.size where largeDelivery && lowOnDisk() {
            throw Failure.largeDeliverySpace
        }
        let env = ["HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"]
        let input = ["-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-max_streams", "32",
                     "-enable_drefs", "0", "-use_absolute_path", "0"]
        func inspect(_ name: String) throws -> Probe {
            let report = folder.appendingPathComponent(UUID().uuidString + ".json")
            defer { try? FileManager.default.removeItem(at: report) }
            let fields = "stream=index,codec_type,codec_name,time_base,width,height,id,start_pts,duration_ts" +
                (precision == nil ? "" : ",profile,pix_fmt,field_order") +
                ":stream_tags=language:packet=stream_index,pts" +
                (precision == nil ? "" : ",duration") + ":packet_side_data="
            try task.invoke([probe.path] + input + ["-show_packets", "-read_intervals", "%+#300001",
                "-show_entries", fields,
                "-of", "json=compact=1", "-o", report.path, "-i", name], env, folder)
            let file = try FileHandle(forReadingFrom: report)
            defer { try? file.close() }
            let bound = 16 * 1024 * 1024
            guard let bytes = try file.read(upToCount: bound + 1), bytes.count <= bound else { throw Failure.size }
            let info = try JSONDecoder().decode(Probe.self, from: bytes)
            guard info.packets.count <= 300000 else { throw Failure.size }
            return info
        }
        if largeDelivery && lowOnDisk() { throw Failure.largeDeliverySpace }
        let before = try inspect("input.mp4")
        guard source.current else { throw Failure.changed }
        guard before.video.count == 1, let video = before.video.first,
              video.codec_name == (precision?.rawValue ?? "av1") else {
            if precision != nil { throw Failure.playback }
            return source
        }
        if let precision {
            guard video.profile == precision.reportedProfile, video.pix_fmt == "yuv422p10le",
                  video.field_order == "progressive", before.audio.count <= 1,
                  before.audio.allSatisfy({ $0.codec_name == "aac" }) else { throw Failure.playback }
        }
        guard let w = video.width, let h = video.height, (32...3840).contains(w), (32...3840).contains(h),
              w * h <= 3840 * 2160, video.time_base.hasPrefix("1/"),
              let scale = Int32(video.time_base.dropFirst(2)), scale > 0, !before.times(video).isEmpty,
              before.audio.allSatisfy({ ["aac", "ac3", "eac3"].contains($0.codec_name) }) else { throw Failure.playback }
        let info = try? Self.movieInfo(folder.appendingPathComponent("input.mp4"), size: source.size)
        let hasDolby = before.audio.contains { $0.dolby }
        var movieScale = 1_000_000
        var inputs = input + ["-i", "input.mp4"]
        var maps = ["-map", "0:v:0"]
        if hasDolby {
            // Use the MOV sample durations for AC-3 and E-AC-3 only. Reopen
            // the same restricted snapshot and preserve the edit-list clock.
            guard let clock = info?.scale else { throw Failure.audioTiming }
            movieScale = clock
            inputs += ["-threads", "2"] + input + ["-fflags", "+noparse+nofillin", "-i", "input.mp4"]
        }
        var audioOptions = [String]()
        var expected = [String]()
        for (index, track) in before.audio.enumerated() {
            maps += ["-map", (track.dolby ? "1:a:" : "0:a:") + String(index)]
            if precision != nil {
                // The MOV demuxer may expose a full AAC packet at a trimmed
                // end. Carry the original presentation end into the new mux.
                guard let start = track.start_pts, let duration = track.duration_ts, duration > 0,
                      let last = before.packets.last(where: { $0.stream_index == track.index }) else {
                    throw Failure.audioTiming
                }
                let (end, endOverflow) = start.addingReportingOverflow(duration)
                let (tail, tailOverflow) = end.subtractingReportingOverflow(last.pts)
                guard !endOverflow, !tailOverflow, tail > 0, let complete = last.duration, tail <= complete else {
                    throw Failure.audioTiming
                }
                if tail < complete {
                    audioOptions += ["-bsf:a:" + String(index),
                                     "setts=duration=if(eq(PTS\\,\(last.pts))\\,\(tail)\\,DURATION)"]
                }
            }
            if hasDolby, track.roundedDownStart(movieScale: movieScale, movie: info) {
                // This is a muxing adjustment only. The reopened copy must
                // still have every original packet timestamp.
                audioOptions += ["-bsf:a:" + String(index), "setts=pts=PTS+1:dts=DTS+1"]
            }
            guard let id = track.trackID, let code = info?.labels[id], track.tags?["language"] == code,
                  before.streams.filter({ $0.trackID == id }).count == 1 else {
                expected.append("und")
                continue
            }
            audioOptions += ["-metadata:s:a:" + String(index), "language=" + code]
            expected.append(code)
        }
        #if VB_LIBAV_CHECK
        if largeDelivery {
            room = min(room, try Self.deliveryRoom(free: Self.availableCapacity(at: folder), snapshot: 0))
        }
        #endif
        var args = [ffmpeg.path, "-nostdin", "-n", "-xerror", "-copyts", "-threads", "2"]
        if precision != nil { args += ["-err_detect", "explode"] }
        args += inputs
        args += maps
        args += [
            "-map_metadata", "-1", "-map_chapters", "-1",
            "-map_metadata:s", "-1",
            "-c:v", "libx264", "-threads:v", "2", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
            "-bf", "0", "-fps_mode:v", "passthrough", "-enc_time_base:v", "demux", "-c:a", "copy",
            "-movie_timescale", String(movieScale), "-video_track_timescale", String(scale), "-avoid_negative_ts", "disabled",
            "-movflags", "+faststart", "-fs", String(room + 1), "-f", "mp4"
        ]
        var stoppedForSpace = false
        do {
            try task.invoke(args + audioOptions + ["playback.mp4"], env, folder,
                            timeoutSeconds: largeDelivery ? 1800 : 300, finishDeadline: {
                guard largeDelivery, lowOnDisk() else { return nil }
                stoppedForSpace = true
                return .now()
            })
        } catch VMAFJob.Failure.timeout where stoppedForSpace {
            throw Failure.largeDeliverySpace
        } catch VMAFJob.Failure.unsupported where largeDelivery {
            if lowOnDisk() { throw Failure.largeDeliverySpace }
            throw Failure.playback
        }
        if largeDelivery && lowOnDisk() { throw Failure.largeDeliverySpace }
        try FileManager.default.removeItem(at: folder.appendingPathComponent("input.mp4"))
        // FFmpeg can exit successfully at -fs. Reject the oversized copy before
        // comparing timestamps so a truncated mux reports the limiting bound.
        let playbackURL = folder.appendingPathComponent("playback.mp4")
        guard let size = try playbackURL.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              size > 0 else { throw Failure.playback }
        guard size <= room else { throw copySizeFailure }
        let after = try inspect("playback.mp4")
        guard after.video.count == 1, let picture = after.video.first, picture.codec_name == "h264",
              picture.width == w, picture.height == h, picture.time_base == video.time_base,
              before.times(video) == after.times(picture), before.audio.count == after.audio.count,
              after.audio.map({ $0.tags?["language"] ?? "und" }) == expected,
              zip(before.audio, after.audio).allSatisfy({ a, b in
                  a.codec_name == b.codec_name && a.time_base == b.time_base && before.times(a) == after.times(b)
              }) else { throw Failure.playback }
        if hasDolby {
            guard let written = try? Self.movieInfo(playbackURL, size: size),
                  written.scale == movieScale else { throw Failure.audioTiming }
            for (a, b) in zip(before.audio, after.audio) {
                let hasGap = a.trackID.flatMap { info?.emptyEdits[$0] } != nil
                guard a.dolby || hasGap || a.roundedDownStart(movieScale: movieScale, movie: info)
                else { continue }
                guard let start = a.start_pts, start == b.start_pts,
                      let duration = a.duration_ts, duration > 0, duration == b.duration_ts,
                      let oldID = a.trackID, let newID = b.trackID,
                      let ticks = info?.durations[oldID], ticks == written.durations[newID],
                      info?.emptyEdits[oldID] == written.emptyEdits[newID]
                else { throw Failure.audioTiming }
            }
        }
        // Keep even the original filename out of the helper command line.
        let name = source.url.deletingPathExtension().lastPathComponent
        let suffix = precision == nil ? Self.av1Suffix : Self.precisionSuffix
        let output = folder.appendingPathComponent((name.utf8.count <= 200 ? name : "Video") + suffix)
        try FileManager.default.moveItem(at: playbackURL, to: output)
        guard let copy = Pick(output, retaining: self, original: source) else { throw Failure.playback }
        guard copy.size <= room else { throw copySizeFailure }
        if largeDelivery || precision != nil {
            guard let duration = video.duration_ts, duration > 0, duration == picture.duration_ts,
                  video.start_pts == picture.start_pts,
                  zip(before.audio, after.audio).allSatisfy({ a, b in
                      guard let duration = a.duration_ts, duration > 0 else { return false }
                      return a.start_pts == b.start_pts && duration == b.duration_ts && !before.times(a).isEmpty
                  }) else { throw Failure.playback }
            if precision != nil {
                guard picture.pix_fmt == "yuv420p", picture.field_order == "progressive" else { throw Failure.playback }
                try task.invoke([ffmpeg.path, "-nostdin", "-xerror", "-abort_on", "empty_output_stream"] + input +
                                ["-threads", "2", "-err_detect", "explode", "-i", output.lastPathComponent,
                                 "-map", "0:v:0", "-map", "0:a:0?", "-f", "null", "-"],
                                env, folder, timeoutSeconds: 120)
            } else if !after.audio.isEmpty {
                try task.invoke([ffmpeg.path, "-nostdin", "-xerror", "-abort_on", "empty_output_stream"] + input +
                                ["-err_detect", "explode", "-i", output.lastPathComponent,
                                 "-map", "0:a:0", "-f", "null", "-"], env, folder, timeoutSeconds: 120)
            }
        }
        guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
        if largeDelivery && lowOnDisk() { throw Failure.largeDeliverySpace }
        guard !requireMovieReader || Self.playable(output) else { throw Failure.playback }
        guard source.current, copy.current else { throw Failure.changed }
        return copy
    }
}
