// SPDX-License-Identifier: LGPL-2.1-or-later
import CoreMedia
import Foundation

// Field preparation is opt-in. Work on the selected playable deck (including
// a lossless TS remux). In a field comparison use the same FFmpeg renderer on
// both decks. AVFoundation's display conversion can otherwise change even the
// same colors before matching. Progressive and Off inputs skip BWDIF entirely.
final class FieldReader {
    enum Failure: LocalizedError {
        case source, scan, repeatPicture, timing, size, range, changed, verification
        var errorDescription: String? {
            switch self {
            case .source: return "Choose a local MP4 or MOV, or a playable TS stream copy. Preview proxies cannot supply fields."
            case .scan: return "Mixed, rotated or unknown field structure. Choose a uniform clip or turn field processing off."
            case .repeatPicture: return "Repeated fields require a separate telecine check. Turn field processing off."
            case .timing: return "Cannot verify the field clock. For gaps, use one picture per frame or turn field processing off."
            case .size: return "Field preparation needs a shorter clip or more temporary disk space. Try a shorter export."
            case .range: return "No field pictures in this range. Change the start or length."
            case .changed: return "The selected file changed during field preparation. Choose it again."
            case .verification: return "Could not verify every prepared field and timestamp. Try a uniform interlaced clip or turn field processing off."
            }
        }
    }

    enum Mode: String {
        case original = "off"
        case topFrame = "tff-frame", topField = "tff-field"
        case bottomFrame = "bff-frame", bottomField = "bff-field"
        var top: Bool { self == .topFrame || self == .topField }
        var double: Bool { self == .topField || self == .bottomField }
        var filter: String {
            "bwdif=mode=send_\(double ? "field" : "frame"):parity=\(top ? "tff" : "bff"):deint=interlaced"
        }
    }

    // The optional planner receives the probe in the private work directory.
    // Only this reader holds the native grant and opens the movie.
    protocol PicturePlanner {
        func prepare(in root: URL, environment: [String], task: VMAFJob,
                     scan: Mode, spanUs: Int) throws -> Picture
    }
    struct Picture {
        let filter, summary: String
        let target: [Int]
        let width, height: Int
    }

    private struct Probe: Decodable {
        struct Stream: Decodable {
            struct SideData: Decodable { let rotation: Int? }
            let side_data_list: [SideData]?
            let time_base: String
            let nb_frames: String?
        }
        struct Frame: Decodable {
            let pts, duration, top_field_first, interlaced_frame, repeat_pict: Int?
            let width, height: Int
            let pix_fmt: String
        }
        let streams: [Stream]
        let frames: [Frame]
    }
    private struct Marker {
        let index, sourcePts, ticks, us: Int
        let top: Bool
    }
    private let file: FileHandle
    private let stride: Int
    private let markers: [Marker]
    private var cursor = 0
    let timeBase: String
    let override: Bool
    let active: Bool
    let picture: Picture?

    private init(file: FileHandle, stride: Int, markers: [Marker], timeBase: String, override: Bool,
                 active: Bool, picture: Picture?) {
        self.file = file
        self.stride = stride
        self.markers = markers
        self.timeBase = timeBase
        self.override = override
        self.active = active
        self.picture = picture
    }

    func next() throws -> [String: Any]? {
        guard cursor < markers.count else { return nil }
        let m = markers[cursor]
        guard let pixels = try file.read(upToCount: stride), pixels.count == stride else { throw Failure.verification }
        cursor += 1
        var row: [String: Any] = ["us": m.us, "pixels": pixels.base64EncodedString(),
                                  "sourceIndex": m.index, "sourcePts": m.sourcePts]
        if active { row["field"] = m.top ? "top" : "bottom" }
        return row
    }

    static func open(_ source: Pick, mode requested: Mode, startUs: Int, endUs: Int,
                     width: Int, height: Int, task: VMAFJob, picture: PicturePlanner? = nil) throws -> FieldReader {
        guard startUs >= 0, endUs > startUs, (1...480).contains(width), (1...480).contains(height),
              width * height <= 320 * 180 else { throw Failure.range }
        guard !source.isPreviewProxy, source.current,
              ["mp4", "mov", "m4v"].contains(source.url.pathExtension.lowercased()),
              try source.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true
        else { throw Failure.source }
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        guard probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent() else { throw VMAFJob.Failure.missing }
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: root, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        // Unlink even on success. Only the reader's private descriptor survives.
        defer { try? fm.removeItem(at: root) }
        let env = ["HOME=" + root.path, "TMPDIR=" + root.path, "LC_ALL=C"]
        let input = ["-v", "error", "-protocol_whitelist", "file", "-max_pixels", "8294400", "-threads", "2", "-f", "mov",
                     "-enable_drefs", "0", "-use_absolute_path", "0"]
        let limit = 32_000
        let geometry = picture == nil ? "" : ",sample_aspect_ratio,color_range,color_space,color_transfer,color_primaries"
        let fields = "stream=time_base,nb_frames" + (picture == nil ? "" : ",width,height,pix_fmt" + geometry)
            + ":stream_side_data=rotation:frame=pts,duration,interlaced_frame,top_field_first,repeat_pict,width,height,pix_fmt"
            + geometry + ":frame_side_data="
        // Keep the larger per-picture records within the same probe byte budget.
        let format = picture == nil ? "json" : "json=compact=1"
        try task.invoke([probe.path] + input + ["-select_streams", "V:0", "-show_entries", fields,
            "-read_intervals", "%+#\(limit+1)", "-of", format, "-o", "source.json", "-i", source.url.path], env, root)
        guard source.current else { throw Failure.changed }
        let json = try FileHandle(forReadingFrom: root.appendingPathComponent("source.json"))
        defer { try? json.close() }
        guard let bytes = try json.read(upToCount: 16_777_217), bytes.count <= 16_777_216 else { throw Failure.size }
        let info = try JSONDecoder().decode(Probe.self, from: bytes)
        let frames = info.frames
        guard frames.count <= limit else { throw Failure.size }
        guard let stream = info.streams.first, info.streams.count == 1, let first = frames.first,
              let count = stream.nb_frames, Int(count) == frames.count else { throw Failure.timing }
        guard !(stream.side_data_list ?? []).contains(where: { ($0.rotation ?? 0) != 0 }),
              frames.allSatisfy({ $0.width == first.width && $0.height == first.height && $0.pix_fmt == first.pix_fmt })
        else { throw Failure.scan }
        if requested != .original && !frames.allSatisfy({ $0.repeat_pict == 0 }) { throw Failure.repeatPicture }
        let mode: Mode = frames.allSatisfy({ $0.interlaced_frame == 0 }) ? .original : requested
        let active = mode != .original
        let top = first.top_field_first ?? -1
        if active {
            guard (0...1).contains(top),
                  frames.allSatisfy({ $0.interlaced_frame == 1 && $0.top_field_first == top })
            else { throw Failure.scan }
        }
        let multiplier = active ? 2 : 1

        // MOV uses a 1/timescale clock. Keep doubled ticks until the final
        // conversion so a 3003-tick frame at 90 kHz retains its half tick.
        let parts = stream.time_base.split(separator: "/")
        guard parts.count == 2, parts[0] == "1", let scale = Int32(parts[1]),
              (1...Int32.max/2).contains(scale) else { throw Failure.timing }
        // A single retained field uses the original PTS even across gaps.
        // The second field must never be placed midway through a dropout.
        let duration = first.duration ?? 0
        if mode.double && (frames.count < 2 || !(1...Int(scale)).contains(duration)) { throw Failure.timing }
        let copies = mode.double ? 2 : 1
        var markers: [Marker] = []
        var previous = Int.min
        for (i, frame) in frames.enumerated() {
            guard let pts = frame.pts, (-9_007_199_254_740_991...9_007_199_254_740_991).contains(pts), pts > previous,
                  !mode.double || (frame.duration == duration && (i == 0 || previous == pts - duration))
            else { throw Failure.timing }
            previous = pts
            for k in 0..<copies {
                let ticks = pts * multiplier + k * duration
                let time = CMTime(value: Int64(ticks), timescale: scale * Int32(multiplier))
                    .convertScale(1_000_000, method: .roundHalfAwayFromZero)
                guard time.isNumeric else { throw Failure.timing }
                let us = Int(time.value)
                if us < startUs || us >= endUs { continue }
                guard us > (markers.last?.us ?? -1) else { throw Failure.timing }
                markers.append(Marker(index: i, sourcePts: pts, ticks: ticks, us: us, top: mode.top == (k == 0)))
            }
        }
        guard let firstMarker = markers.first else { throw Failure.range }
        let planned = try picture?.prepare(in: root, environment: env, task: task, scan: requested,
                                           spanUs: endUs - startUs)
        if planned != nil && !source.current { throw Failure.changed }
        let width = planned?.width ?? width, height = planned?.height ?? height
        let stride = width * height * 4
        let size = markers.count * stride
        let free = try fm.attributesOfFileSystem(forPath: root.path)[.systemFreeSize] as? NSNumber
        guard size <= 256 * 1024 * 1024, size + 64 * 1024 * 1024 <= (free?.intValue ?? 0) else { throw Failure.size }

        // Trim after BWDIF so a cut can start on a second field, with real
        // temporal neighbours. Check the timestamps FFmpeg actually delivered.
        let offset = firstMarker.index * copies + (firstMarker.top == mode.top ? 0 : 1)
        let trim = "trim=start_frame=\(offset):end_frame=\(offset + markers.count)"
        let vf = [active ? mode.filter : nil, trim, planned?.filter, "scale=\(width):\(height)"]
            .compactMap { $0 }.joined(separator: ",")
        let args = [ffmpeg.path, "-nostdin", "-n", "-xerror", "-copyts", "-filter_threads", "1"] + input
        try task.invoke(args + ["-i", source.url.path, "-map", "0:V:0", "-an", "-sn", "-dn", "-vf", vf,
            "-enc_time_base", "filter", "-fps_mode", "passthrough", "-stats_enc_pre", "clock",
            "-stats_enc_pre_fmt", "{pts} {tb}", "-c:v", "rawvideo", "-threads:v", "1", "-pix_fmt", "rgba",
            "-fs", String(size + 1), "-f", "rawvideo", "pixels"], env, root)
        guard source.current else { throw Failure.changed }
        let clock = try FileHandle(forReadingFrom: root.appendingPathComponent("clock"))
        defer { try? clock.close() }
        let pixels = try FileHandle(forReadingFrom: root.appendingPathComponent("pixels"))
        guard try pixels.seekToEnd() == UInt64(size),
              let raw = try clock.read(upToCount: markers.count * 48 + 1),
              let text = String(data: raw, encoding: .utf8) else { throw Failure.verification }
        let stamps = text.split(separator: "\n")
        guard stamps.count == markers.count else { throw Failure.verification }
        for (stamp, m) in zip(stamps, markers) {
            guard stamp == "\(m.ticks) 1/\(scale * Int32(multiplier))" else { throw Failure.verification }
        }
        try pixels.seek(toOffset: 0)
        return FieldReader(file: pixels, stride: stride, markers: markers,
                           timeBase: stream.time_base, override: active && ((top == 1) != mode.top),
                           active: active, picture: planned)
    }
}
