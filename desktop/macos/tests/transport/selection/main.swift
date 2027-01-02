// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let cases: [(String, Int?, String)] = [
    ("mp2", 514, "MP2 PID 514 · Source tag eng"),
    ("ac3", 513, "AC3 PID 513 · Source tag spa"),
    ("silent", nil, "Video only")
]
var variants = [Pick?]()
for (name, pid, suffix) in cases {
    FileHandle.standardError.write(Data("Checking program 202 · \(suffix)\n".utf8))
    let source = root.appendingPathComponent(pid == nil ? "silent.ts" : "both.ts")
    let pick = try TransportMovie.prepare([source], task: VMAFJob(), allowPreview: { number, program in
        number == 1 && program == 202
    }, choose: { number, options in
        precondition(number == 1 && options.first?.hasPrefix("Program 101 ·") == true)
        let selected = options.indices.filter { options[$0].hasPrefix("Program 202 · MPEG-2 → H.264 review PID 512 ·")
            && options[$0].hasSuffix(" · " + suffix) }
        precondition(selected.count == 1, "\(options)")
        return selected[0]
    })[0]
    precondition(pick.isPreviewProxy && pick.offersOriginalTS && pick.source.identity == Pick(source)!.identity)
    precondition(pick.label.contains("P202 MPEG-2 → H.264"))
    precondition(pick.label.contains("video only") == (pid == nil))
    precondition(pick.label.contains("MP2 → AAC") == (name == "mp2"))
    variants.append(pick)
    try FileManager.default.copyItem(at: pick.url, to: root.appendingPathComponent(name + ".mp4"))
}
func restore(_ slot: Int) -> (pick: Pick, ticket: Pick.Download) {
    let pick = variants[slot]!
    let payload: [String: Any] = ["name": pick.url.lastPathComponent, "size": pick.size,
                                  "modified": pick.modified.timeIntervalSince1970 * 1000]
    let restored = Pick.restored(variants, at: slot, for: payload)!
    return (restored.pick, restored.ticket!)
}

for (slot, variant) in variants.enumerated() {
    let pick = variant!
    let restored = restore(slot)
    let recording = restored.ticket.recording
    precondition(restored.pick.isCurrentTake(pick) && restored.pick.isPreviewProxy && recording.program == 202)
    precondition(recording.pid == 512 && recording.audioPID == cases[slot].1)
}

let first = restore(0)
let switched = restore(2)
let recalled = restore(0)
precondition(!first.ticket.accepts(switched.pick, token: first.ticket.token))
precondition(!switched.ticket.accepts(switched.pick, token: first.ticket.token))
precondition(!recalled.ticket.accepts(recalled.pick, token: first.ticket.token))
precondition(!recalled.ticket.accepts(recalled.pick, token: switched.ticket.token))

let original = root.appendingPathComponent("both.ts")
let bytes = try Data(contentsOf: original)
var offset = 0
while offset < bytes.count {
    let chunk = try recalled.ticket.recording.read(at: offset)
    precondition(chunk.elementsEqual(bytes[offset..<offset + chunk.count]))
    offset += chunk.count
}
let folder = root.appendingPathComponent("recalled-download", isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
let staged = try recalled.ticket.stage(into: folder, canceled: { false })
try recalled.ticket.publish(staged, selected: recalled.pick, canceled: false)
let saved = try Data(contentsOf: folder.appendingPathComponent(original.lastPathComponent))
precondition(saved == bytes)
print("PASS program 202 MP2 recall, fresh ticket and original TS bytes")
