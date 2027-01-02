// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

func runInflight(_ folder: URL, _ sourceURL: URL) throws {
    let packet = OpenLiveTake.packetSize
    let source = try Data(contentsOf: sourceURL)
    precondition(source.count.isMultiple(of: packet))
    let target = folder.appendingPathComponent("Take.ts")
    let partial = target.appendingPathExtension("partial")
    // The initial watermark leaves a sizeable genuine media tail to append.
    let watermark = (source.count * 4 / 5 / packet) * packet
    try source.prefix(watermark).write(to: partial)
    let writer = try FileHandle(forWritingTo: partial)
    defer { try? writer.close() }
    try writer.seekToEnd()
    let take = OpenLiveTake(destination: target)!
    let position = 800
    let expected = OpenLiveTake.reviewPackets(completeBytes: watermark, position: position)!
    precondition(expected.lowerBound * packet > 8 * 1024 * 1024)
    precondition(expected.upperBound * packet < watermark)

    var cursor = watermark
    var calls = 0
    let interval = try take.copy(completeBytes: watermark, position: position) {
        calls += 1
        // Multiple differently sized, packet-aligned writes occur inside the copy.
        if calls == 3 || calls == 8 || calls == 13 {
            let count = min((calls * 37 + 1) * packet, source.count - cursor)
            try! writer.write(contentsOf: source[cursor..<(cursor + count)])
            cursor += count
        }
        return false
    }
    precondition(calls >= 13 && cursor > watermark && interval.packets == expected)
    let exact = try Data(contentsOf: interval.url)
    precondition(exact == source[(expected.lowerBound * packet)..<(expected.upperBound * packet)])
    var cancellationChecks = 0
    do {
        _ = try take.copy(completeBytes: watermark, position: position) {
            cancellationChecks += 1
            return cancellationChecks == 3
        }
        preconditionFailure("copy did not cancel")
    } catch let error as CocoaError where error.code == .userCancelled {}
    precondition(cancellationChecks == 3)
    let movie = try interval.playback(task: VMAFJob())
    precondition(movie.file.current && movie.program == 1)
    try FileManager.default.copyItem(at: movie.file.url, to: folder.appendingPathComponent("playback.mp4"))
    let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
    // Independently decode picture and sound. PCM must contain actual sound.
    let frames = folder.appendingPathComponent("frames.md5")
    let pcm = folder.appendingPathComponent("sound.pcm")
    try VMAFJob().invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file", "-i", movie.file.url.path, "-map", "0:v:0", "-f", "framemd5", frames.path], [], folder, timeoutSeconds: 30)
    try VMAFJob().invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file", "-i", movie.file.url.path, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "s16le", pcm.path], [], folder, timeoutSeconds: 30)
    let hashes = try String(contentsOf: frames, encoding: .utf8)
    precondition(hashes.split(separator: "\n").filter { !$0.hasPrefix("#") }.count > 20)
    let sound = try Data(contentsOf: pcm)
    precondition(sound.count > 96000 && sound.contains { $0 != 0 })
    while cursor < source.count {
        let end = min(cursor + 997 * packet, source.count)
        try writer.write(contentsOf: source[cursor..<end])
        cursor = end
    }
    try writer.synchronize()
    let finalBytes = try Data(contentsOf: partial)
    precondition(finalBytes == source)
    print("PASS \(sourceURL.lastPathComponent): non-tail offset \(expected.lowerBound * packet), staggered writes, playback, audio, cancellation, final bytes")
}

let args = CommandLine.arguments
 do { try runInflight(URL(fileURLWithPath: args[1]), URL(fileURLWithPath: args[2])) }
catch { FileHandle.standardError.write(Data("\(error)\n".utf8)); exit(1) }
