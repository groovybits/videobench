// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let source = dir.appendingPathComponent("deck.ts")
let original = try Data(contentsOf: source)
let regular = dir.appendingPathComponent("other.mp4")
let bad = dir.appendingPathComponent("invalid.ts")

func check() throws -> URL {
    let picks = try TransportMovie.prepare([source, regular], task: VMAFJob(), allowPreview: { _,_ in
        fatalError("A playable stream copy must not prompt for a proxy")
    })
    precondition(picks.count == 2 && picks.allSatisfy { $0.current })
    precondition(picks[1].url == regular.resolvingSymlinksInPath())
    let clip = picks[0]
    precondition(clip.url.pathExtension == "mp4" && clip.url != source && clip.label.contains("TS copy"))
    let folder = clip.url.deletingLastPathComponent()
    let attributes = try FileManager.default.attributesOfItem(atPath: folder.path)
    precondition(attributes[.posixPermissions] as? Int == 0o700)
    let reader = try MovieReader(url: clip.url, startUs: 0, endUs: 2_000_000, width: 64, height: 36)
    var frames = 0
    while let _ = try reader.next() { frames += 1 }
    precondition(frames == 24)
    let payload: [String:Any] = ["name":clip.label, "size":clip.size,
                                 "modified":clip.modified.timeIntervalSince1970 * 1000]
    precondition(clip.current && clip.matches(payload))
    return folder
}

let cancelled = VMAFJob()
cancelled.cancel()
do {
    _ = try TransportMovie.prepare([source], task: cancelled)
    fatalError("Cancelled import accepted")
} catch VMAFJob.Failure.cancelled {}
for url in [bad, dir.appendingPathComponent("unsupported.ts"), URL(string:"https://example.invalid/movie.ts")!] {
    precondition((try? TransportMovie.prepare([url], task: VMAFJob())) == nil)
}
let folder = try check()
precondition(!FileManager.default.fileExists(atPath: folder.path))
let after = try Data(contentsOf: source)
precondition(after == original)
print("PASS 24 TS pictures decoded from MP4, mixed B picks, original bytes preserved, cleanup, unsupported tracks, cancellation and URL rejection")
let cut = dir.appendingPathComponent("cut.ts")
precondition((try? TransportMovie.prepare([cut], task: VMAFJob())) == nil)
for number in [101,102,103] {
    let picked = try TransportMovie.prepare([cut], task: VMAFJob(), choose: { _, choices in
        precondition(choices.count == 3)
        let index = choices.firstIndex { $0.hasPrefix("Program \(number) ") }!
        precondition(choices[index].contains(["AAC", "AC3", "Video only"][number-101]))
        return index
    })
    precondition(picked.first?.label.contains("P\(number)") == true)
    let reader = try MovieReader(url: picked[0].url, startUs: 0, endUs: 4_000_000, width: 64, height: 36)
    var frames = 0
    while let _ = try reader.next() { frames += 1 }
    precondition(frames == 48)
    print("PASS program", number, "mid-GOP start, decoded", frames, "pictures from first keyframe")
}

let pts: [Int64] = [10, 20, 35, 45, 80]
precondition(TransportMovie.validPreviewTimes(packets: pts, decoded: [35,45,80], result: [35,45,80]))
precondition(!TransportMovie.validPreviewTimes(packets: pts, decoded: [20,45,80], result: [20,45,80]))
precondition(!TransportMovie.validPreviewTimes(packets: pts, decoded: [35,45,80], result: [35,45,55]))
precondition(!TransportMovie.validPreviewTimes(packets: pts, decoded: [35,45,80], result: [45,80]))
print("PASS only an undecodable prefix may be absent, decoded timestamps and gaps must match")

// A Mac that can decode 12-bit HEVC 4:4:4 should still keep its stream copy.
func checkVFR() throws -> URL {
    let vfr = dir.appendingPathComponent("vfr.ts")
    var requested = false
    let vfrPick = try TransportMovie.prepare([vfr], task: VMAFJob(), allowPreview: { number, program in
        precondition(number == 1 && program == 1)
        requested = true
        return true
    })[0]
    precondition(vfrPick.isPreviewProxy == requested)
    if requested {
        precondition(vfrPick.label.hasSuffix(" (TS preview).mp4"))
        do {
            _ = try TransportMovie.prepare([vfr], task: VMAFJob(), allowPreview: { _,_ in false })
            fatalError("Declined proxy was returned")
        } catch VMAFJob.Failure.cancelled {}
    }
    let reader = try MovieReader(url: vfrPick.url, startUs: 0, endUs: 2_000_000, width: 64, height: 36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    precondition(times.count == 21 && times[7] - times[6] > 160_000)
    print("PASS", requested ? "approved and declined proxy" : "supported stream copy", "kept VFR gap and 21 pictures")
    return vfrPick.url.deletingLastPathComponent()
}
let proxyFolder = try checkVFR()
precondition(!FileManager.default.fileExists(atPath: proxyFolder.path))
