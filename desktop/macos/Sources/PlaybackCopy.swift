// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import CryptoKit

// Run prepare on VMAFJob's cancellable worker. WebKit receives only the
// playback file. The native grant keeps the original for scoring and encoding.
final class PlaybackCopy {
    enum Failure: LocalizedError {
        case changed, tools, size, playback
        var errorDescription: String? {
            switch self {
            case .changed: return "The selected MP4 changed or is unavailable. Choose it again."
            case .tools: return "This Mac needs Homebrew FFmpeg and FFprobe to play this AV1 MP4."
            case .size: return "Choose a shorter AV1 clip and check free space. The source and playback copy can each be up to 256 MiB."
            case .playback: return "Could not make a playable H.264 copy with the same frame and audio timing. Check the AV1 file and FFmpeg installation."
            }
        }
    }

    private static let limit = 256 * 1024 * 1024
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

    // FFmpeg delivery files include the av01 compatible brand. Also look for
    // the sample entry near either end for other muxers. This is a cheap hint
    // only. FFprobe must confirm the video codec before any conversion.
    static func isCandidate(_ source: Pick) -> Bool {
        guard source.url.pathExtension.lowercased() == "mp4", source.recording == nil,
              let file = try? openSource(source) else { return false }
        defer { try? file.close() }
        let window = 32 * 1024, marker = Data("av01".utf8)
        guard let head = try? file.read(upToCount: window), head.count >= 16,
              head[4..<8].elementsEqual("ftyp".utf8) else { return false }
        if head.range(of: marker) != nil { return true }
        guard source.size > window, (try? file.seek(toOffset: UInt64(source.size - window))) != nil,
              let tail = try? file.read(upToCount: window) else { return false }
        return tail.range(of: marker) != nil
    }

    private static func playable(_ url: URL) -> Bool {
        do {
            let reader = try MovieReader(url: url, startUs: 0, endUs: 7 * 24 * 3600 * 1_000_000,
                                         width: 64, height: 36)
            defer { reader.cancel() }
            return try reader.next() != nil
        } catch { return false }
    }

    static func prepare(_ source: Pick, task: VMAFJob) throws -> Pick {
        guard source.current else { throw Failure.changed }
        guard isCandidate(source), !playable(source.url) else {
            guard source.current else { throw Failure.changed }
            return source
        }
        guard source.size <= limit else { throw Failure.size }
        do { return try PlaybackCopy().convert(source, task: task) }
        catch VMAFJob.Failure.cancelled { throw VMAFJob.Failure.cancelled }
        catch VMAFJob.Failure.missing { throw Failure.tools }
        catch let error as Failure { throw error }
        catch { throw Failure.playback }
    }

    private static func read(_ source: Pick, consume: (Data) throws -> Void) throws {
        guard (1...limit).contains(source.size) else { throw Failure.size }
        let input = try openSource(source)
        defer { try? input.close() }
        var remaining = source.size
        while remaining > 0 {
            guard let data = try? input.read(upToCount: min(remaining, 1024 * 1024)), !data.isEmpty
            else { throw Failure.changed }
            try consume(data)
            remaining -= data.count
        }
        guard source.current else { throw Failure.changed }
    }

    // Only a native playback grant binds these two files. The score belongs
    // to the original, while the file the player can hash is the H.264 copy.
    static func hashes(_ file: Pick) throws -> [String] {
        guard let original = file.original, original.original == nil, file.recording == nil,
              file.url.lastPathComponent.hasSuffix(" (AV1 playback).mp4"),
              original.identity != file.identity, file.current else { throw Failure.changed }
        let result = try [original, file].map { pick in
            var hash = SHA256()
            try read(pick) { hash.update(data: $0) }
            return hash.finalize().map { String(format: "%02x", $0) }.joined()
        }
        guard original.current, file.current else { throw Failure.changed }
        return result
    }

    // Both tools read the same private bytes. Never reopen a replaceable
    // user pathname in a subprocess or let an MP4 reference another file.
    static func snapshot(_ source: Pick, to destination: URL) throws {
        let fd = open(destination.path, O_WRONLY | O_EXCL | O_CREAT | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw Failure.size }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? output.close() }
        try Self.read(source) { try output.write(contentsOf: $0) }
    }

    private struct Probe: Decodable {
        struct Stream: Decodable {
            let index: Int
            let codec_type, codec_name, time_base: String
            let width, height: Int?
        }
        struct Packet: Decodable { let stream_index: Int; let pts: Int64 }
        let streams: [Stream]
        let packets: [Packet]
        var video: [Stream] { streams.filter { $0.codec_type == "video" } }
        var audio: [Stream] { streams.filter { $0.codec_type == "audio" } }
        func times(_ track: Stream) -> [Int64] {
            packets.compactMap { $0.stream_index == track.index ? $0.pts : nil }.sorted()
        }
    }

    private func convert(_ source: Pick, task: VMAFJob) throws -> Pick {
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        guard probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent() else { throw Failure.tools }
        let free = try FileManager.default.attributesOfFileSystem(forPath: folder.path)[.systemFreeSize] as? NSNumber
        let room = min(Self.limit, (free?.intValue ?? 0) - source.size - 64 * 1024 * 1024)
        guard room > 0 else { throw Failure.size }
        try Self.snapshot(source, to: folder.appendingPathComponent("input.mp4"))
        let env = ["HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"]
        let input = ["-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-max_streams", "32",
                     "-enable_drefs", "0", "-use_absolute_path", "0"]
        func inspect(_ name: String) throws -> Probe {
            let report = folder.appendingPathComponent(UUID().uuidString + ".json")
            defer { try? FileManager.default.removeItem(at: report) }
            try task.invoke([probe.path] + input + ["-show_packets", "-read_intervals", "%+#300001",
                "-show_entries", "stream=index,codec_type,codec_name,time_base,width,height:packet=stream_index,pts:packet_side_data=",
                "-of", "json=compact=1", "-o", report.path, "-i", name], env, folder)
            let file = try FileHandle(forReadingFrom: report)
            defer { try? file.close() }
            let bound = 16 * 1024 * 1024
            guard let bytes = try file.read(upToCount: bound + 1), bytes.count <= bound else { throw Failure.size }
            let info = try JSONDecoder().decode(Probe.self, from: bytes)
            guard info.packets.count <= 300000 else { throw Failure.size }
            return info
        }
        let before = try inspect("input.mp4")
        guard source.current else { throw Failure.changed }
        guard before.video.count == 1, let video = before.video.first, video.codec_name == "av1" else { return source }
        guard let w = video.width, let h = video.height, (32...3840).contains(w), (32...3840).contains(h),
              w * h <= 3840 * 2160, video.time_base.hasPrefix("1/"),
              let scale = Int32(video.time_base.dropFirst(2)), scale > 0, !before.times(video).isEmpty,
              before.audio.allSatisfy({ ["aac", "ac3", "eac3"].contains($0.codec_name) }) else { throw Failure.playback }
        try task.invoke([ffmpeg.path, "-nostdin", "-n", "-xerror", "-copyts", "-threads", "2"] + input + [
            "-i", "input.mp4", "-map", "0:v:0", "-map", "0:a?", "-map_metadata", "-1", "-map_chapters", "-1",
            "-c:v", "libx264", "-threads:v", "2", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p",
            "-bf", "0", "-fps_mode:v", "passthrough", "-enc_time_base:v", "demux", "-c:a", "copy",
            "-movie_timescale", "1000000", "-video_track_timescale", String(scale), "-avoid_negative_ts", "disabled",
            "-movflags", "+faststart", "-fs", String(room), "-f", "mp4", "playback.mp4"], env, folder)
        try FileManager.default.removeItem(at: folder.appendingPathComponent("input.mp4"))
        let after = try inspect("playback.mp4")
        guard after.video.count == 1, let picture = after.video.first, picture.codec_name == "h264",
              picture.width == w, picture.height == h, picture.time_base == video.time_base,
              before.times(video) == after.times(picture), before.audio.count == after.audio.count,
              zip(before.audio, after.audio).allSatisfy({ a, b in
                  a.codec_name == b.codec_name && a.time_base == b.time_base && before.times(a) == after.times(b)
              }) else { throw Failure.playback }
        // Keep even the original filename out of the helper command line.
        let name = source.url.deletingPathExtension().lastPathComponent
        let output = folder.appendingPathComponent((name.utf8.count <= 200 ? name : "Video") + " (AV1 playback).mp4")
        try FileManager.default.moveItem(at: folder.appendingPathComponent("playback.mp4"), to: output)
        guard let copy = Pick(output, retaining: self, original: source), copy.size <= room else { throw Failure.size }
        guard Self.playable(output) else { throw Failure.playback }
        guard source.current, copy.current else { throw Failure.changed }
        return copy
    }
}
