// SPDX-License-Identifier: LGPL-2.1-or-later
import AVFoundation
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1])
func file(_ side: Int, _ ext: String) -> URL { root.appendingPathComponent("\(side).\(ext)") }
func start(_ side: Int, _ pid: String) throws -> Int {
    let times = try String(contentsOf: file(side, pid), encoding: .utf8)
        .split(whereSeparator: { $0 == "," || $0.isWhitespace }).compactMap { Double($0) }
    precondition(times.count == 1)
    return Int((times[0] * 1e6).rounded())
}

let urls = [file(0, "ts"), file(1, "ts")]
let originals = urls.map { Pick($0)! }
let bytes = try urls.map { try Data(contentsOf: $0) }
let fields = try urls.indices.map { try Data(contentsOf: file($0, "gray")) }
// The selected tracks share a new origin at the earlier of their two starts.
let offsets = try urls.indices.map { try start($0, "514") - start($0, "512") }
let origins = offsets.map { max(0, -$0) }
precondition(offsets[0] > 0 && offsets[1] < 0)
let picks = try TransportMovie.prepare(urls, task: VMAFJob(), allowPreview: { _, p in p == 202 },
    choose: { _, options in options.firstIndex { $0.hasPrefix("Program 202 ·") && $0.contains("MP2 PID 514 ·") } })
precondition(picks.count == 2 && picks[0].identity != picks[1].identity)
for (side, pick) in picks.enumerated() {
    let recording = Pick.Download(pick)!.recording
    precondition(pick.isPreviewProxy && pick.source.identity == originals[side].identity)
    precondition(recording.program == 202 && recording.pid == 512 && recording.audioPID == 514)
    let info = try MovieReader.inspect(url: pick.url)
    let asset = AVURLAsset(url: pick.url)
    for type in [AVMediaType.video, .audio] {
        let tracks = try await asset.loadTracks(withMediaType: type)
        precondition(tracks.count == 1)
        let segments = try await tracks[0].load(.segments)
        let range = segments.first { !$0.isEmpty }!.timeMapping.target
        let first = Int((range.start.seconds * 1e6).rounded())
        print(side, type.rawValue, "start", first, "length", range.duration.seconds, "asset us", info.durationUs)
        if type == .video {
            precondition(abs(first - origins[side]) <= 1 && abs(info.durationUs - first - 2_000_000) < 1000)
        } else {
            // An empty edit exposes the AAC priming packet. At zero MP4 trims it.
            let expected = max(0, offsets[side] - 21_333)
            precondition(abs(first - expected) < 1000)
        }
    }
    try FileManager.default.copyItem(at: pick.url, to: file(side, "mp4"))
}

// Reopen on nonmonotonic seeks. Step both readers on a local 50 Hz clock.
// Read the visible half of each deck against independently separated TS fields.
for run in [49..<52, 73..<76, 48..<49, 50..<51, 46..<55] {
    let readers = try picks.indices.map { i in
        try MovieReader(url: picks[i].url, startUs: origins[i] + run.lowerBound * 20_000,
                        endUs: origins[i] + run.upperBound * 20_000, width: 180, height: 96)
    }
    for n in run {
        for (side, reader) in readers.enumerated() {
            guard let frame = try reader.next() else { fatalError("Missing \(side) field \(n)") }
            precondition(abs(frame.timeUs - origins[side] - n * 20_000) <= 1)
            let code = (n ^ (n >> 1)) | (side << 7) | (n >= 50 ? 256 : 0)
            let cut = fields[side][(n * 48 + 6) * 180 + side * 90 + 45] > 128
            precondition(cut == (n >= 50))
            precondition((frame.rgba[(12 * 180 + side * 90 + 45) * 4] > 128) == cut)
            for bit in 0..<9 {
                let x = side * 90 + bit * 10 + 5
                let source = fields[side][(n * 48 + 24) * 180 + x] > 128
                precondition(source == (code & (1 << bit) != 0), "TS \(side) field \(n) bit \(bit)")
                precondition((frame.rgba[(48 * 180 + x) * 4] > 128) == source,
                             "Wipe \(side) field \(n) bit \(bit)")
            }
        }
    }
    for reader in readers {
        let extra = try reader.next()
        precondition(extra == nil)
        reader.cancel()
    }
}
for i in picks.indices {
    let disk = try Data(contentsOf: urls[i])
    var saved = Data()
    while saved.count < disk.count { saved += try picks[i].recording!.read(at: saved.count) }
    precondition(disk == bytes[i] && saved == disk)
}
