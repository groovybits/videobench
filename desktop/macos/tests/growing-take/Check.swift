// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

func soundAndPicture(_ url: URL, _ folder: URL, _ name: String) throws {
    let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
    let frames = folder.appendingPathComponent("\(name).md5")
    let pcm = folder.appendingPathComponent("\(name).pcm")
    for (map, format, output) in [("0:v:0", "framemd5", frames), ("0:a:0", "s16le", pcm)] {
        try VMAFJob().invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file", "-i", url.path, "-map", map, "-f", format, output.path], [], folder, timeoutSeconds: 60)
    }
    let hashes = try String(contentsOf: frames, encoding: .utf8)
    precondition(hashes.split(separator: "\n").filter { !$0.hasPrefix("#") }.count > 20)
    let sound = try Data(contentsOf: pcm)
    precondition(sound.count > 96000 && sound.contains { $0 != 0 })
}

func check() throws {
    let args = CommandLine.arguments
    let folder = URL(fileURLWithPath: args[1])
    let target = folder.appendingPathComponent("full.ts")
    if args[2] == "live" {
        let watermark = Int(args[3])!
        guard let take = OpenLiveTake(destination: target) else { fatalError("partial unavailable") }
        let interval = try take.copy(completeBytes: watermark, position: 0) { false }
        precondition(interval.packets.upperBound * 188 < watermark)
        let before = try Data(contentsOf: interval.url)
        let partial = target.appendingPathExtension("partial")
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
            let size = (try FileManager.default.attributesOfItem(atPath: partial.path)[.size] as! NSNumber).intValue
            if size >= watermark + 500_000 { break }
            Thread.sleep(forTimeInterval: 0.1)
        }
        let size = (try FileManager.default.attributesOfItem(atPath: partial.path)[.size] as! NSNumber).intValue
        precondition(size >= watermark + 500_000, "writer did not advance")
        let current = try Data(contentsOf: interval.url)
        precondition(current == before)
        let movie = try interval.playback(task: VMAFJob())
        try soundAndPicture(movie.file.url, folder, "interval")
        let after = try Data(contentsOf: interval.url)
        precondition(after == before)
    } else {
        let source = Pick(target)!
        let movie = try TransportMovie.prepare([source.url], task: VMAFJob(), recorded: source, choose: { _, _ in 0 })[0]
        try soundAndPicture(movie.url, folder, "reopened")
    }
}
do { try check() } catch { FileHandle.standardError.write(Data("\(error)\n".utf8)); exit(1) }
