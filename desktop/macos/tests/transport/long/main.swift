// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

#if TRANSPORT_SMALL_LIMIT
// Only replace the final native decode check. Probe, transcode and verify on disk.
struct MovieReader {
    init(url: URL, startUs: Int, endUs: Int, width: Int, height: Int) throws {}
    func cancel() {}
    func next() throws -> Bool? { true }
}
let threshold = 32 * 1024
#else
let threshold = 256 * 1024 * 1024
#endif

let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let ts = dir.appendingPathComponent("take.ts")
let source = Pick(ts)!
precondition(source.size > threshold && source.size % 188 == 0)
let pick = try TransportMovie.prepare([ts], task: VMAFJob(), allowPreview: { $0 == 1 && $1 == 202 })[0]
let ticket = Pick.Download(pick)!
let recording = ticket.recording
precondition(recording.program == 202 && recording.pid == 512 && recording.audioPID == 513)
precondition(pick.isPreviewProxy && pick.source.identity == source.identity && recording.size == source.size)
precondition(ticket.accepts(pick, token: ticket.token) && pick.isCurrentTake(pick))
let rebound = Pick(pick.url, recording: recording, original: source)!
precondition(!ticket.accepts(rebound, token: ticket.token) && !pick.isCurrentTake(rebound))
let slot: [String: Any] = ["name": pick.url.lastPathComponent, "size": pick.size,
                           "modified": pick.modified.timeIntervalSince1970 * 1000]
precondition(Pick.restored([pick], at: 0, for: slot)?.ticket?.recording === recording)
precondition(!Pick.canRetainForDelivery([pick], at: 0, before: slot, replacingWith: [:]))
let input = try FileHandle(forReadingFrom: ts)
for offset in [0, source.size - 188] {
    try input.seek(toOffset: UInt64(offset))
    let chunk = try recording.read(at: offset)
    let expected = try input.read(upToCount: chunk.count)
    precondition(chunk == expected)
}
try input.close()
do {
    _ = try TransportMovie.prepare([ts, ts], task: VMAFJob())
    fatalError("accepted oversized group")
} catch TransportMovie.Failure.input {}
#if TRANSPORT_SMALL_LIMIT
precondition(pick.size > threshold)
let job = VMAFJob()
do {
    _ = try TransportMovie.prepare([ts], task: job, allowPreview: { _,_ in job.cancel(); return true })
    fatalError("ignored cancellation")
} catch VMAFJob.Failure.cancelled {}
for name in ["fields", "gap", "aac", "audio-gap", "partial"] {
    let url = dir.appendingPathComponent(name + ".ts")
    precondition(Pick(url)!.size > threshold)
    do {
        let copy = try TransportMovie.prepare([url], task: VMAFJob(), allowPreview: { _,_ in true })[0]
        precondition(["fields", "aac"].contains(name) && copy.isPreviewProxy)
    } catch TransportMovie.Failure.cadence where name == "gap" {}
      catch TransportMovie.Failure.input where name == "partial" {}
      catch TransportMovie.Failure.remux where name == "audio-gap" {}
}
#else
let duration = Int(CommandLine.arguments[2])!
let reader = try MovieReader(url: pick.url, startUs: 0, endUs: (duration + 1) * 1_000_000, width: 64, height: 36)
var count = 0
var origin = 0
while let frame = try reader.next() {
    if count == 0 { origin = frame.timeUs }
    precondition(abs(frame.timeUs - origin - count * 40_000) < 20)
    count += 1
}
precondition(count == duration * 25)
#endif
try FileManager.default.moveItem(at: ts, to: dir.appendingPathComponent("removed.ts"))
precondition(!ticket.accepts(pick, token: ticket.token) && !pick.isCurrentTake(pick))
print("Verified MPEG-2 playback, original and take identity for", source.size, "bytes")
