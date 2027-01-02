// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let source = dir.appendingPathComponent("deck.ts")
let original = try Data(contentsOf: source)
let regular = dir.appendingPathComponent("other.mp4")
let bad = dir.appendingPathComponent("invalid.ts")
let programReply = ["selected": true, "transportProgram": true]

func verifyMap(_ recording: TransportRecording, _ times: [Int], _ packets: Data) {
    let anchors = recording.picturePackets
    let stamps = anchors.map { Int((Double($0[0])*100/9).rounded()) }.sorted()
    print("Mapped", stamps.count, "of", times.count, "on", recording.program, "start", stamps.first ?? -1, times.first ?? -1)
    precondition(stamps == times, "Missing or incorrect displayed timestamps for service \(recording.program)")
    precondition(Set(anchors.map { $0[2] }).count == times.count)
    precondition(Set(anchors.map { $0[1]-$0[0] }).count == 1)
    for row in anchors {
        let p = row[2]
        precondition(p % 188 == recording.leadingBytes && packets[p] == 0x47)
        precondition(Int(packets[p+1] & 31) * 256 + Int(packets[p+2]) == recording.pid)
    }
}

func check() throws -> URL {
    let picks = try TransportMovie.prepare([source, regular], task: VMAFJob(), allowPreview: { _,_ in
        fatalError("A playable stream copy must not prompt for a proxy")
    })
    precondition(picks.count == 2 && picks.allSatisfy { $0.current })
    precondition(picks[1].url == regular.resolvingSymlinksInPath())
    precondition(picks[1].recording == nil)
    precondition(picks[1].selectionReply as? Bool == true)
    let clip = picks[0]
    precondition(clip.selectionReply as? [String: Bool] == programReply)
    precondition(Pick(clip.url, label: clip.label)!.selectionReply as? Bool == true)
    // Exercise the exclusion even if this Mac can play every test format.
    let proxy = Pick(clip.url, label: "Program (TS preview).mp4", recording: clip.recording)!
    precondition(proxy.selectionReply as? Bool == true)
    let packetBytes = try clip.recording!.read(at: 0)
    precondition(packetBytes == original)
    precondition(clip.url.pathExtension == "mp4" && clip.url != source && clip.label.contains("TS copy"))
    let folder = clip.url.deletingLastPathComponent()
    let attributes = try FileManager.default.attributesOfItem(atPath: folder.path)
    precondition(attributes[.posixPermissions] as? Int == 0o700)
    let reader = try MovieReader(url: clip.url, startUs: 0, endUs: 2_000_000, width: 64, height: 36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    precondition(times.count == 24)
    verifyMap(clip.recording!, times, original)
    precondition(clip.recording!.audioPID == 257)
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
let mpeg = dir.appendingPathComponent("mpeg2.ts")
for pid in [258, 259] {
    let review = try TransportMovie.prepare([regular, mpeg], task: VMAFJob(), allowPreview: { number, service in
        number == 2 && service == 92
    }, choose: { _, options in
        options.firstIndex { $0.contains("MPEG-2") && $0.contains("PID 257") && $0.contains("PID \(pid)") }
    })[1]
    let recording = review.recording!
    precondition(review.isPreviewProxy && review.source.identity == Pick(mpeg)!.identity)
    precondition(recording.program == 92 && recording.pid == 257 && recording.audioPID == pid)
    precondition(Pick.Download(review) != nil && Pick.Download(Pick(review.url)!) == nil)
    let bytes = try Data(contentsOf: mpeg)
    let read = try recording.read(at: 0)
    precondition(bytes == read)
    let reader = try MovieReader(url: review.url, startUs: 0, endUs: 2_000_000, width: 64, height: 36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    precondition(times.count == 50)
    verifyMap(recording, stride(from: 0, to: times.count, by: 2).map { times[$0] }, bytes)
    if pid == 259 { try FileManager.default.copyItem(at: review.url, to: dir.appendingPathComponent("review.mp4")) }
}
for url in [bad, dir.appendingPathComponent("unsupported.ts"), URL(string:"https://example.invalid/movie.ts")!] {
    precondition((try? TransportMovie.prepare([url], task: VMAFJob())) == nil)
}
let folder = try check()
precondition(!FileManager.default.fileExists(atPath: folder.path))
let after = try Data(contentsOf: source)
precondition(after == original)
print("PASS 24 TS pictures decoded from MP4, mixed B picks, original bytes preserved, cleanup, unsupported tracks, cancellation and URL rejection")

// A tag describes a chosen PID. It must never choose the PID for us.
func checkLanguageSelection() throws {
    for tag in [nil, "", "fr", "eng ", "a1b", "en\n", "éo", "Kor", "UnD", "mul", "mis", "zxx", "eng,spa"] {
        precondition(TransportMovie.audioLanguage(programTags: [tag], streamTags: [tag]) == nil)
    }
    precondition(TransportMovie.audioLanguage(programTags: ["ENG"], streamTags: ["eng"]) == "eng")
    precondition(TransportMovie.audioLanguage(programTags: ["eng"], streamTags: ["spa"]) == nil)
    precondition(TransportMovie.audioLanguage(programTags: ["eng"], streamTags: []) == nil)
    precondition(TransportMovie.audioLanguage(programTags: ["eng"], streamTags: ["eng", "eng"]) == nil)
    precondition(TransportMovie.audioLanguage(programTags: ["eng", "spa"], streamTags: ["eng"]) == nil)

    for (name, languages) in [("forward", ["eng", "spa"]), ("reverse", ["spa", "eng"]),
                              ("ambiguous", ["unknown", "unknown"])] {
        let url = dir.appendingPathComponent(name + ".ts")
        let master = try Data(contentsOf: url)
        do {
            _ = try TransportMovie.prepare([url], task: VMAFJob())
            fatalError("Multiple audio PIDs require a choice")
        } catch VMAFJob.Failure.cancelled {}
        for (i, language) in languages.enumerated() {
            let pid = 257 + i
            let clip = try TransportMovie.prepare([url], task: VMAFJob(), choose: { _, choices in
                precondition(choices.count == 2)
                return choices.firstIndex {
                    $0.hasPrefix("Program 101 · H.264 PID 256 · ") && $0.hasSuffix("AAC PID \(pid) · Source tag \(language)")
                }
            })[0]
            precondition(clip.recording?.audioPID == pid && clip.recording?.program == 101)
            precondition(clip.label == "\(name) (TS copy 1 · P101).mp4")
            precondition(clip.selectionReply as? [String: Bool] == programReply)
            try FileManager.default.copyItem(at: clip.url, to: dir.appendingPathComponent("\(name)-\(pid).mp4"))
        }
        let unchanged = try Data(contentsOf: url)
        precondition(unchanged == master)
    }
    print("PASS source tag labels on explicit PIDs in both orders, cancelled choice, unknown language and unchanged master")
}
try checkLanguageSelection()

// All four tracks say eng. Only the program and PIDs identify the requested pair.
func checkProgramAudio() throws {
    for name in ["programs", "programs-reversed"] {
        let url = dir.appendingPathComponent(name + ".ts")
        let original = try Data(contentsOf: url)
        do {
            _ = try TransportMovie.prepare([url], task: VMAFJob(), choose: { _, choices in
                precondition(choices.count == 4)
                return choices.endIndex
            })
            fatalError("An invalid choice must not fall back to another track")
        } catch VMAFJob.Failure.cancelled {}
        for (program, video) in [(101, 300), (202, 600)] {
            for audio in [video + 1, video + 2] {
                let clip = try TransportMovie.prepare([url], task: VMAFJob(), choose: { _, choices in
                    precondition(choices.count == 4)
                    return choices.firstIndex {
                        $0.hasPrefix("Program \(program) · H.264 PID \(video) · ") &&
                        $0.hasSuffix("AAC PID \(audio) · Source tag eng")
                    }
                })[0]
                precondition(clip.recording?.program == program && clip.recording?.pid == video)
                precondition(clip.recording?.audioPID == audio && clip.current)
                precondition(clip.selectionReply as? [String: Bool] == programReply)
                try FileManager.default.copyItem(at: clip.url, to: dir.appendingPathComponent("\(name)-\(audio).mp4"))
            }
        }
        let after = try Data(contentsOf: url)
        precondition(after == original)
    }
    print("PASS program and PID choices, invalid selection refusal and unchanged sources in both orders")
}
try checkProgramAudio()

// The player verifies the receipt. Native code grants only explicitly selected
// filenames, and the same file identity must survive through the remux.
func checkDeliverySelection() throws {
    let receipt = dir.appendingPathComponent("receipt.json")
    try Data("{}".utf8).write(to: receipt)
    let streams = (1...6).map { dir.appendingPathComponent("VB0\($0).ts") }
    for url in streams { try original.write(to: url) }
    let selection = DeliverySelection(streams + [receipt])!
    let a = selection.stream(for: "delivery-a-VB01", multiple: false)!
    let b = selection.stream(for: "delivery-b-VB06", multiple: true)!
    precondition(a.url == streams[0].resolvingSymlinksInPath() && b.url == streams[5].resolvingSymlinksInPath())
    precondition(selection.stream(for: "delivery-a-VB01", multiple: true) == nil)
    precondition(selection.stream(for: "delivery-b-VB06", multiple: false) == nil)
    precondition(selection.stream(for: "delivery-a-../VB01", multiple: false) == nil)
    let one = DeliverySelection([receipt, streams[0]])!
    precondition(one.stream(for: "delivery-b-VB02", multiple: true) == nil)
    for invalid in [[receipt], streams, [receipt, source], [receipt, streams[0], streams[0]], streams + [receipt, bad]] {
        precondition(DeliverySelection(invalid) == nil)
    }
    let links = dir.appendingPathComponent("links", isDirectory: true)
    try FileManager.default.createDirectory(at: links, withIntermediateDirectories: false)
    let link = links.appendingPathComponent("VB01.ts")
    try FileManager.default.createSymbolicLink(at: link, withDestinationURL: streams[0])
    precondition(DeliverySelection([receipt, link]) == nil)
    let playback = try TransportMovie.prepare([b.url], task: VMAFJob(), demo: b)
    precondition(playback[0].selectionReply as? Bool == true)
    let live = try TransportMovie.prepare([a.url, b.url], task: VMAFJob(), pair: [a, b])
    precondition(live.allSatisfy { $0.selectionReply as? Bool == true })
    let read = try playback[0].recording!.read(at: 0)
    precondition(read == original)
    try original.write(to: streams[0], options: .atomic)
    precondition(selection.stream(for: "delivery-a-VB01", multiple: false) == nil)
    precondition((try? TransportMovie.prepare([a.url], task: VMAFJob(), demo: a)) == nil)
    try Data("{}".utf8).write(to: receipt, options: .atomic)
    precondition(selection.stream(for: "delivery-b-VB06", multiple: true) == nil)
    print("PASS delivery grants, A/B routing, remux, invalid selections and stale replacements")
}
try checkDeliverySelection()
let cut = dir.appendingPathComponent("cut.ts")
let recorded = try Data(contentsOf: cut)
precondition((try? TransportMovie.prepare([cut], task: VMAFJob())) == nil)
for number in [101,102,103] {
    let picked = try TransportMovie.prepare([cut], task: VMAFJob(), choose: { _, choices in
        precondition(choices.count == 3)
        let index = choices.firstIndex { $0.hasPrefix("Program \(number) ") }!
        precondition(choices[index].contains(["AAC", "AC3", "Video only"][number-101]))
        return index
    })
    precondition(picked.first?.label.contains("P\(number)") == true)
    precondition(picked[0].selectionReply as? [String: Bool] == programReply)
    let recording = picked[0].recording!
    precondition(recording.program == number && recording.pid == 256 + (number-101)*2)
    var bytes = Data()
    while bytes.count < recording.size {
        let chunk = try recording.read(at: bytes.count)
        precondition(!chunk.isEmpty && chunk.count <= 512*1024)
        bytes.append(chunk)
    }
    precondition(bytes == recorded)
    let reader = try MovieReader(url: picked[0].url, startUs: 0, endUs: 4_000_000, width: 64, height: 36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    precondition(times.count == 48)
    verifyMap(recording, times, recorded)
    precondition(recording.audioPID == (number == 103 ? nil : recording.pid+1))
    print("PASS program", number, "mid-GOP start, decoded", times.count, "pictures from first keyframe")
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
    if requested { precondition(vfrPick.selectionReply as? Bool == true) }
    else { precondition(vfrPick.selectionReply as? [String: Bool] == programReply) }
    let vfrOriginal = try Data(contentsOf: vfr)
    let vfrBytes = try vfrPick.recording!.read(at: 0)
    precondition(vfrBytes == vfrOriginal.prefix(512*1024))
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
    verifyMap(vfrPick.recording!, times, vfrOriginal)
    print("PASS", requested ? "approved and declined proxy" : "supported stream copy", "kept VFR gap and 21 pictures")
    return vfrPick.url.deletingLastPathComponent()
}
let proxyFolder = try checkVFR()
precondition(!FileManager.default.fileExists(atPath: proxyFolder.path))

let large = dir.appendingPathComponent("large.ts")
let data = Data(repeating: 0x47, count: 512*1024+33)
try data.write(to: large)
let recording = TransportRecording(Pick(large)!, program: 1, pid: 256)
let first = try recording.read(at: 0)
let last = try recording.read(at: first.count)
precondition(first.count == 512*1024 && last.count == 33 && first + last == data)
precondition((try? recording.read(at: -1)) == nil && (try? recording.read(at: recording.size)) == nil)
try data.write(to: large, options: .atomic)
precondition((try? recording.read(at: 0)) == nil)
print("PASS selected program and PID, original packet bytes, bounded chunks and replacement rejection")
