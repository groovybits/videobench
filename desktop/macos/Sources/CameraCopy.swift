// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// Only the native File menu can request a new file. Never reinterpret either
// deck in place, infer the range from content or change an existing score.
enum CameraCopy {
    static let name = "Camera - user confirmed limited sRGB.mp4"

    enum Failure: LocalizedError {
        case source, profile, tools, verify, save
        var errorDescription: String? {
            switch self {
            case .source: return "Choose a local H.264 camera MP4 on A, up to 256 MiB."
            case .profile: return "This command only handles full-range sRGB MP4 tags with uniformly limited H.264 pictures, up to 4,096 frames and optional AAC audio. Check the recording’s color settings. No copy was saved."
            case .tools: return "Install Homebrew FFmpeg with FFprobe to prepare a camera copy."
            case .verify: return "The camera copy could not be verified. Check the original format, timestamps and free space. No copy was saved."
            case .save: return "Could not save the copy. Choose a writable local folder outside the tape and check free space."
            }
        }
    }

    private struct Probe: Decodable {
        struct Picture: Decodable {
            let width, height: Int
            let pix_fmt, color_range: String
            let color_space, color_primaries, color_transfer: String?
            let pts: Int64?
            let interlaced_frame, repeat_pict: Int?
            let codec_name, codec_tag_string, time_base: String?
            let side_data_list: [[String:String]]?

            var srgb: Bool {
                color_space == "bt709" && color_primaries == "bt709" && color_transfer == "iec61966-2-1"
            }
            var unspecified: Bool {
                [color_space, color_primaries, color_transfer].allSatisfy { $0 == nil || $0 == "unknown" }
            }
        }
        let streams, frames: [Picture]

        // Only the specific WebKit conflict is eligible. Mixed tags, changed
        // formats, other transfers and extra display transforms stay blocked.
        func timescale(original: Bool) throws -> Int32 {
            let pts = frames.compactMap(\.pts)
            guard streams.count == 1, let video = streams.first, video.codec_name == "h264",
                  video.codec_tag_string == "avc1", video.pix_fmt == "yuv420p", video.srgb,
                  video.color_range == (original ? "pc" : "tv"), video.side_data_list?.isEmpty != false,
                  let clock = video.time_base, clock.hasPrefix("1/"), let scale = Int32(clock.dropFirst(2)), scale > 0,
                  (1...4096).contains(frames.count), frames.allSatisfy({ f in
                      f.width == video.width && f.height == video.height && f.pix_fmt == video.pix_fmt &&
                      f.pts != nil && f.interlaced_frame == 0 && f.repeat_pict == 0 && f.color_range == "tv" &&
                      (original ? f.unspecified : f.srgb) &&
                      (f.side_data_list ?? []).allSatisfy {
                          $0["side_data_type"] == "H.26[45] User Data Unregistered SEI message"
                      }
                  }), zip(pts, pts.dropFirst()).allSatisfy(<)
            else { throw Failure.profile }
            return scale
        }
    }

    // Use an immutable private snapshot for probing, remuxing and hashing.
    // The output stays in the staging directory until the active job returns.
    static func prepare(_ source: Pick, inside parent: URL, task: VMAFJob) throws -> DeliveryEncode.Staged {
        guard DeliveryEncode.supported(source), source.url.pathExtension.lowercased() == "mp4",
              source.recording == nil, source.size <= 256 * 1024 * 1024 else { throw Failure.source }
        guard let probe = try? VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg"),
              let ffmpeg = try? VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg"),
              probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent()
        else { throw Failure.tools }
        let fm = FileManager.default
        let temp = fm.temporaryDirectory.resolvingSymlinksInPath().appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at:temp, withIntermediateDirectories:false, attributes:[.posixPermissions:0o700])
        defer { try? fm.removeItem(at:temp) }
        let env = ["HOME=" + temp.path, "TMPDIR=" + temp.path, "LC_ALL=C"]
        let input = ["-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-threads", "2",
                     "-max_streams", "2", "-max_pixels", "8294400", "-enable_drefs", "0", "-use_absolute_path", "0"]
        let original = "source.mp4", output = "copy.mp4"
        try PlaybackCopy.snapshot(source, to:temp.appendingPathComponent(original))
        func data(_ name: String) throws -> Data {
            let file = try FileHandle(forReadingFrom:temp.appendingPathComponent(name))
            defer { try? file.close() }
            let limit = 4 * 1024 * 1024
            guard let bytes = try file.read(upToCount:limit), bytes.count < limit else { throw Failure.verify }
            return bytes
        }
        func inspect(_ file: String) throws -> Probe {
            let color = "width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries"
            let fields = "stream=codec_name,codec_tag_string,time_base," + color +
                ":frame=pts,interlaced_frame,repeat_pict," + color +
                ":stream_side_data=side_data_type:frame_side_data=side_data_type"
            try task.invoke([probe.path] + input + ["-select_streams", "v", "-read_intervals", "%+#4097",
                "-show_entries", fields, "-of", "json=compact=1", "-o", file + ".json", "-i", file], env, temp)
            return try JSONDecoder().decode(Probe.self, from:data(file + ".json"))
        }
        // Refuse extra tracks before creating a copy. The picture probe
        // selects video only, so it cannot rule out an unrelated data track.
        try task.invoke([probe.path] + input + ["-show_entries", "stream=codec_type,codec_name",
            "-of", "json", "-o", "tracks.json", "-i", original], env, temp)
        struct Tracks: Decodable {
            struct Stream: Decodable { let codec_type, codec_name: String }
            let streams: [Stream]
        }
        let codecs = try JSONDecoder().decode(Tracks.self, from:data("tracks.json")).streams
            .map { $0.codec_type + "/" + $0.codec_name }.sorted()
        guard codecs == ["video/h264"] || codecs == ["audio/aac","video/h264"] else { throw Failure.profile }
        let before = try inspect(original)
        let scale = try before.timescale(original:true)
        let command = [ffmpeg.path, "-nostdin", "-n", "-xerror", "-copyts"] + input
        try task.invoke(command + ["-i", original, "-map", "0", "-map_metadata", "-1", "-map_chapters", "-1",
            "-c", "copy", "-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=13:matrix_coefficients=1:video_full_range_flag=0",
            "-color_range", "tv", "-color_primaries", "bt709", "-colorspace", "bt709", "-color_trc", "iec61966-2-1",
            "-metadata", "comment=User confirmed limited-range sRGB with BT.709 primaries and matrix. Original MP4 and H.264 range tags disagreed.",
            "-video_track_timescale", String(scale), "-movie_timescale", "1000000", "-avoid_negative_ts", "disabled",
            "-fs", "268435457", output], env, temp)
        let after = try inspect(output)
        guard try after.timescale(original:false) == scale, before.frames.map(\.pts) == after.frames.map(\.pts)
        else { throw Failure.verify }

        // Check decoded samples, PTS and durations, and each compressed audio
        // packet. Interleaving across tracks may legitimately change in MP4.
        func hashes(_ file: String) throws -> [[Substring]] {
            try task.invoke(command + ["-i", file, "-map", "0:v:0", "-map", "0:a?", "-fps_mode:v", "passthrough",
                "-enc_time_base:v", "demux", "-c:v", "rawvideo", "-threads:v", "1", "-c:a", "copy",
                "-f", "framehash", "-hash", "sha256", "-fs", "4194304", file + ".hash"], env, temp)
            let lines = String(decoding:try data(file + ".hash"), as:UTF8.self).split(separator:"\n")
            let video = lines.filter { $0.hasPrefix("0,") }, audio = lines.filter { $0.hasPrefix("1,") }
            guard video.count == before.frames.count, audio.isEmpty == (codecs.count == 1)
            else { throw Failure.verify }
            return [lines.filter { $0.hasPrefix("#") }, video, audio]
        }
        guard try hashes(original) == hashes(output), source.current,
              let copy = Pick(temp.appendingPathComponent(output)) else { throw Failure.verify }
        do {
            let stage = try DeliveryEncode.Staged(parent:parent, file:name)
            try PlaybackCopy.snapshot(copy, to:stage.path.appendingPathComponent(name))
            try stage.verify()
            return stage
        } catch { throw Failure.save }
    }
}
