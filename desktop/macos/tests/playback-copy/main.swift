// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import AVFoundation

let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let source = Pick(folder.appendingPathComponent("delivery.mp4"))!
let ordinary = Pick(folder.appendingPathComponent("ordinary.mp4"))!
// The candidate hint should inspect sample descriptions outside both 32 KiB
// edge windows, without treating padding as a codec. No decode is involved.
func checkCandidateHints() throws {
    func box(_ type: String, _ body: Data) -> Data {
        let size = UInt32(8 + body.count).bigEndian
        return withUnsafeBytes(of: size) { Data($0) } + Data(type.utf8) + body
    }
    func verify(_ name: String, _ bytes: Data, _ expected: Bool) throws {
        let url = folder.appendingPathComponent(name + ".mp4")
        try bytes.write(to: url, options: .withoutOverwriting)
        precondition(PlaybackCopy.isCandidate(Pick(url)!) == expected, name)
    }
    let ftyp = box("ftyp", Data("isom".utf8) + Data(count: 4))
    let padding = box("free", Data(count: 40 * 1024))
    let entry = box("av01", Data(count: 78))
    let stsd = box("stsd", Data(count: 7) + Data([1]) + entry)
    let movie = ["stbl", "minf", "mdia", "trak", "moov"].reduce(stsd) { box($1, $0) }
    try verify("middle", ftyp + padding + movie + padding, true)
    try verify("misplaced", ftyp + box("free", movie), false)
    let h264 = try Data(contentsOf: ordinary.url)
    try verify("padded-avc", h264 + box("free", Data("av01".utf8)), false)
    let huge = Data([0,0,0,1]) + Data("mdat".utf8) + Data(repeating: 255, count: 8)
    try verify("overrun", ftyp + huge + movie, false)
    try verify("truncated", ftyp + movie.dropLast(), false)
    print("PASS AV1 sample descriptions, unrelated padding and invalid box bounds")
}
try checkCandidateHints()

let control = try PlaybackCopy.prepare(ordinary, task: VMAFJob())
precondition(control.identity == ordinary.identity && control.original == nil)
precondition(PlaybackCopy.isCandidate(source))
precondition((try? PlaybackCopy.hashes(control)) == nil && (try? PlaybackCopy.hashes(source)) == nil)
print("PASS H.264 stays on the original grant")

func times(_ pick: Pick) throws -> [Int] {
    let reader = try MovieReader(url: pick.url, startUs: 0, endUs: 3_000_000, width: 64, height: 36)
    defer { reader.cancel() }
    var pts = [Int]()
    while let frame = try reader.next() { pts.append(frame.timeUs) }
    return pts
}

func check() throws -> URL? {
    let native = (try? times(source).isEmpty) == false
    let pick = try PlaybackCopy.prepare(source, task: VMAFJob())
    let pts = try times(pick)
    let expected = (0..<24).filter { $0 != 8 }.map { Int((Double($0) * 1001000 / 24).rounded()) }
    precondition(pts == expected && pick.current && pick.source.identity == source.identity)
    if native {
        precondition(pick.identity == source.identity && pick.original == nil)
        print("PASS natively decodable AV1 stays on the original grant")
        return nil
    }
    precondition(pick.identity != source.identity && pick.original?.identity == source.identity)
    precondition(pick.label == "delivery (AV1 playback).mp4")
    let manager = FileManager.default
    try manager.copyItem(at: pick.url, to: folder.appendingPathComponent("verified.mp4"))
    let binding = try PlaybackCopy.hashes(pick)
    try (binding.joined(separator: "\n") + "\n").write(to: folder.appendingPathComponent("hashes"),
                                                       atomically: true, encoding: .utf8)
    let task = VMAFJob()
    task.cancel()
    do {
        _ = try PlaybackCopy.prepare(source, task: task)
        preconditionFailure("Cancelled import produced a file")
    } catch VMAFJob.Failure.cancelled {}
    try manager.setAttributes([.modificationDate: Date(timeIntervalSince1970: 1)], ofItemAtPath: source.url.path)
    precondition(!source.current && !pick.current)
    precondition((try? PlaybackCopy.hashes(pick)) == nil)
    do {
        _ = try PlaybackCopy.prepare(source, task: VMAFJob())
        preconditionFailure("Stale source was reused")
    } catch PlaybackCopy.Failure.changed {}
    print("PASS AV1 playback copy, 23 native picture times including gap, original grant, cancellation and stale source")
    return pick.url
}

// Packet timestamps alone miss changes at the last decoded frame.
func stereoFrames(_ pick: Pick) async throws -> [Int] {
    let asset = AVURLAsset(url: pick.url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let tracks = try await asset.loadTracks(withMediaType: .audio)
    precondition(tracks.count == 2)
    var counts = [Int]()
    for track in tracks {
        let reader = try AVAssetReader(asset: asset)
        // An unbounded reader can finish early with .completed when audio
        // outlasts picture. The asset duration can also end before the track.
        reader.timeRange = try await track.load(.timeRange)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ])
        reader.add(output)
        precondition(reader.startReading())
        var count = 0
        while let sample = output.copyNextSampleBuffer() {
            if sample.numSamples == 0 { continue }
            guard let type = sample.formatDescription,
                  let audio = CMAudioFormatDescriptionGetStreamBasicDescription(type),
                  audio.pointee.mChannelsPerFrame == 2 else { preconditionFailure("Expected stereo PCM") }
            count += sample.numSamples
        }
        precondition(reader.status == .completed && count > 0)
        counts.append(count)
    }
    return counts
}

// Keep the grant alive until both the playback bytes and their binding are saved.
func checkAudioPair(_ name: String, converted: Bool) async throws {
    let input = Pick(folder.appendingPathComponent(name + ".mp4"))!
    let pick = try PlaybackCopy.prepare(input, task: VMAFJob())
    precondition(pick.current && pick.source.identity == input.identity)
    if name == "split-aac" {
        // Check absolute counts even on a Mac that plays the AV1 original.
        let original = try await stereoFrames(input)
        precondition(original == [42_720, 110_880], "Unexpected AAC track lengths")
        if converted {
            let copy = try await stereoFrames(pick)
            precondition(copy == original, "Playback copy changed an AAC track length")
        }
        print("PASS split AAC stereo frames", original)
    }
    if !converted {
        precondition(pick.identity == input.identity && pick.original == nil)
        return
    }
    if ["ac3-first", "eac3-first", "aac-first", "delayed", "fine-clock"].contains(name) {
        let original = try await stereoFrames(input)
        let copy = try await stereoFrames(pick)
        precondition(copy == original, "Decoded frame counts changed for " + name)
        print("PASS", name, "stereo frames", original, copy)
    }
    let binding = try PlaybackCopy.hashes(pick)
    try FileManager.default.copyItem(at: pick.url, to: folder.appendingPathComponent(name + "-copy.mp4"))
    try binding.joined(separator: "\n").write(to: folder.appendingPathComponent(name + ".sha256"),
                                           atomically: true, encoding: .utf8)
}

do {
    let playback = try check()
    if let path = playback {
        precondition(!FileManager.default.fileExists(atPath: path.deletingLastPathComponent().path))
        print("PASS private playback folder removed after release")
    }
    for name in CommandLine.arguments.dropFirst(2) {
        try await checkAudioPair(name, converted: playback != nil)
    }
} catch {
    print("Playback check failed", error)
    exit(1)
}
