// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

do {
let source = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2])
// Reject an unavailable choice before attempting preview decoding, so a decoder
// failure cannot hide a regression in the selection boundary.
var denied = false
var checkedOptions = false
do {
    _ = try TransportMovie.prepare([source], task: VMAFJob(), allowPreview: { _, _ in true }, choose: { _, options in
        precondition(options.contains { $0.hasPrefix("Program 202 ·") && $0.contains("MP2 PID 514") })
        precondition(!options.contains { $0.hasPrefix("Program 202 ·") && $0.contains("MP2 PID 999") })
        checkedOptions = true
        return options.count // outside the offered selection range
    })
} catch VMAFJob.Failure.cancelled { denied = true }
precondition(checkedOptions && denied, "Unavailable choice must be rejected")
print("PASS unavailable PID is not offered and out-of-range choice is rejected: \(source.lastPathComponent)")
var sawChoice = false
let pick = try TransportMovie.prepare([source], task: VMAFJob(), allowPreview: { _, program in
    program == 202
}, choose: { number, options in
    precondition(number == 1)
    precondition(options.contains { $0.hasPrefix("Program 101 ·") && $0.contains("MP2 PID 257") })
    let matches = options.indices.filter { options[$0].hasPrefix("Program 202 ·") &&
        options[$0].contains("PID 512") && options[$0].contains("MP2 PID 514") }
    precondition(matches.count == 1, "\(options)")
    sawChoice = true
    return matches[0]
})[0]
precondition(sawChoice)
let payload: [String: Any] = ["name": pick.url.lastPathComponent, "size": pick.size,
                              "modified": pick.modified.timeIntervalSince1970 * 1000]
let restored = Pick.restored([pick], at: 0, for: payload)!
precondition(restored.pick.isCurrentTake(pick))
let recording = restored.ticket!.recording
precondition(recording.program == 202 && recording.pid == 512 && recording.audioPID == 514)
try FileManager.default.copyItem(at: pick.url, to: output)
print("PASS selected program 202 and restored PIDs: \(source.lastPathComponent)")

} catch {
    FileHandle.standardError.write(Data("FAIL native selection: \(error)\n".utf8))
    exit(1)
}
