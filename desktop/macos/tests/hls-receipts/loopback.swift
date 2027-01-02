// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let directory = URL(fileURLWithPath: CommandLine.arguments[1])
let capture = try HLSReceiptCapture(
    python: URL(fileURLWithPath: CommandLine.arguments[2]),
    script: URL(fileURLWithPath: CommandLine.arguments[3]),
    endpoint: CommandLine.arguments[4], seconds: 3, directory: directory, monitor: true)
let window = capture.rolling!
let destination = directory.appendingPathComponent("archive.ts")
let archive = try HLSArchive(destination: destination)
var first: HLSRollingWindow.Selection?
var updates = 0
_ = try capture.receiveRolling(archive: archive) { _, _ in
    updates += 1
    if updates == 1 { first = window.selections().first! }
    if updates == 8 {
        precondition(!window.contains(first!))
        capture.stop()
    }
}
precondition(updates == 8)
let size = try archive.finish()
// Open a fresh file handle after stop and archive finalization.
let reopened = try FileHandle(forReadingFrom: destination)
let data = try reopened.readToEnd()!
try reopened.close()
precondition(Int64(data.count) == size && size > 0)
print("Loopback capture stopped and reopened: \(updates) segments, \(size) bytes")
