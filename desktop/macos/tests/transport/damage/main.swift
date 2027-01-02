// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// Service 1 is a moving test pattern. Service 2 is color bars.
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true).resolvingSymlinksInPath()
let cases = ["clean", "packet-drop", "duplicate-burst", "continuity-only", "bad-sync", "tei", "truncated-gop"]
var clean = [Int: Data]()
var failures = 0

func report(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

func distance(_ a: Data, _ b: Data) -> Int {
    precondition(a.count == b.count)
    return zip(a, b).reduce(0) { $0 + abs(Int($1.0) - Int($1.1)) }
}

for name in cases {
    let url = root.appendingPathComponent(name + ".ts")
    let original = try Data(contentsOf: url)
    let source = Pick(url)!
    for program in 1...2 {
        let context = "\(name) program \(program)"
        let pid = 255 + program
        let mustPlay = name == "clean" || (program == 2 && name != "truncated-gop")
        let mustReject = name != "clean" && program == 1
        var requested = false
        var approved = false
        report("Checking " + context)
        do {
            let pick = try TransportMovie.prepare([url], task: VMAFJob(), allowPreview: { number, selected in
                precondition(number == 1 && requested && selected == program, context)
                approved = true
                return true
            }, choose: { number, choices in
                precondition(number == 1, context)
                let prefix = "Program \(program) · MPEG-2 → H.264 review PID \(pid) · 320×180"
                let matches = choices.indices.filter { choices[$0].hasPrefix(prefix) }
                precondition(matches.count == 1, "\(context): \(choices)")
                requested = true
                return matches[0]
            })[0]
            precondition(requested && approved && pick.isPreviewProxy && pick.offersOriginalTS, context)
            precondition(pick.source.identity == source.identity && pick.recording?.program == program &&
                         pick.recording?.pid == pid && pick.recording?.audioPID == nil, context)
            let recording = pick.recording!
            precondition(recording.size == original.count && recording.leadingBytes == 0, context)
            for offset in stride(from: 0, to: original.count, by: TransportRecording.chunkSize) {
                let bytes = try recording.read(at: offset)
                let end = min(offset + TransportRecording.chunkSize, original.count)
                precondition(bytes.elementsEqual(original[offset..<end]), context)
            }

            let reader = try MovieReader(url: pick.url, startUs: 0, endUs: 1_000_000, width: 64, height: 36)
            defer { reader.cancel() }
            guard let picture = try reader.next()?.rgba else {
                report("FAIL \(context): preview has no first picture")
                failures += 1
                continue
            }
            if name == "clean" {
                clean[program] = picture
            } else if let expected = clean[program], let other = clean[3 - program] {
                precondition(distance(picture, expected) < distance(picture, other), "\(context): wrong service picture")
            }
            if mustReject {
                report("FAIL \(context): damaged selected service unexpectedly played")
                failures += 1
            } else {
                report("PASS \(context): selected preview and original packet bytes")
            }
        } catch {
            if !mustPlay, requested, approved, let failure = error as? TransportMovie.Failure,
               [.preview, .cadence, .remux].contains(failure) {
                report("PASS \(context): selected preview rejected (\(failure))")
            } else {
                report("FAIL \(context): \(error)")
                failures += 1
            }
        }
    }
    let after = try Data(contentsOf: url)
    precondition(source.current && after == original, "\(name): source changed")
    if name == "clean" {
        guard let first = clean[1], let second = clean[2], first != second else { exit(1) }
    }
}
exit(failures == 0 ? 0 : 1)
