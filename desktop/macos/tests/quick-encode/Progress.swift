// SPDX-License-Identifier: LGPL-2.1-or-later
// Build separately from main.swift with the Sources files in check.sh.
import Foundation
import Darwin

@main
struct ProgressChecks {
    static func main() throws {
        let fm = FileManager.default
        let folder = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try fm.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: folder) }
        let path = folder.appendingPathComponent("progress.json")
        let progress = EncodeProgress(folder: folder, requestID: 19, count: 2)
        let invalid: [Any] = [true, false, "1", 1.5, 0, -1, 9_007_199_254_740_992, NSNull()]
        for id in invalid { precondition(EncodeProgress.integer(id) == nil) }
        precondition(EncodeProgress.integer(19.0) == progress.requestID)
        precondition(EncodeProgress.integer(20) != progress.requestID)
        precondition(progress.snapshot() == nil)
        var row: [String:Any] = ["stage":"reading", "variant":1, "variants":2, "frame":0,
                                 "elapsedUs":0, "durationUs":NSNull()]
        func write(_ event: [String:Any]) throws {
            try JSONSerialization.data(withJSONObject: event).write(to: path, options: .atomic)
        }
        try write(row)
        precondition(progress.snapshot()?["durationUs"] is NSNull)
        row["frame"] = 5
        row["elapsedUs"] = 208_333
        row["durationUs"] = 500_000
        for stage in ["encoding", "checking", "loading"] {
            row["stage"] = stage
            row["variant"] = 2
            try write(row)
            precondition(NSDictionary(dictionary: progress.snapshot()!).isEqual(to: row))
        }
        for (field, value) in ["stage":"error", "path":"secret", "variant":3, "variants":1,
                               "frame":true, "elapsedUs":-1, "durationUs":0] as [String:Any] {
            var bad = row
            bad[field] = value
            try write(bad)
            precondition(progress.snapshot() == nil)
        }
        for data in [Data("{".utf8), Data(repeating: 32, count: 1025)] {
            try data.write(to: path)
            precondition(progress.snapshot() == nil)
        }
        try write(row)
        let other = folder.appendingPathComponent("other")
        try fm.moveItem(at: path, to: other)
        try fm.createSymbolicLink(at: path, withDestinationURL: other)
        precondition(progress.snapshot() == nil)
        try fm.removeItem(at: path)
        precondition(mkfifo(path.path, 0o600) == 0)
        precondition(progress.snapshot() == nil)
        print("PASS request IDs, four progress stages, private fields, malformed data, symlinks and FIFO")
        try fm.removeItem(at: path)

        func time(_ seconds: UInt64) -> DispatchTime {
            DispatchTime(uptimeNanoseconds: (seconds + 1) * 1_000_000_000)
        }
        var watchdog = QuickEncodeWatchdog(now: time(0), stall: .seconds(3), silent: .seconds(12))
        precondition(watchdog.stopAt(progress: nil, now: time(0)) == time(3))
        func check(_ stage: String, _ variant: Int, _ frame: Int, at seconds: UInt64,
                   deadline: UInt64) throws {
            row["stage"] = stage
            row["variant"] = variant
            row["frame"] = frame
            try write(row)
            precondition(watchdog.stopAt(progress: progress.snapshot(), now: time(seconds)) == time(deadline))
        }
        try check("reading", 1, 0, at: 1, deadline: 13)
        try check("reading", 1, 0, at: 8, deadline: 13)
        try check("encoding", 1, 0, at: 12, deadline: 24)
        try check("encoding", 1, 0, at: 20, deadline: 24)
        try check("encoding", 1, 1, at: 23, deadline: 26)
        try check("encoding", 1, 3, at: 24, deadline: 27)
        try check("encoding", 1, 2, at: 25, deadline: 27)
        try check("checking", 1, 3, at: 26, deadline: 29)
        try check("encoding", 2, 0, at: 28, deadline: 40)
        try check("encoding", 2, 1, at: 40, deadline: 40)
        print("PASS silent audit and lead-in, advancing frames, variant changes and bounded stalls")

        do {
            try VMAFJob().invoke(["/bin/sleep", "10"], [], folder, timeoutSeconds: 0,
                                 finishDeadline: { .now() + .seconds(12) })
            fatalError("Overall timeout was ignored")
        } catch VMAFJob.Failure.timeout {}
        let cancelled = VMAFJob()
        cancelled.cancel()
        do {
            try cancelled.invoke(["/bin/sleep", "10"], [], folder, timeoutSeconds: 0)
            fatalError("Cancellation was ignored")
        } catch VMAFJob.Failure.cancelled {}
        print("PASS process hard cap and typed cancellation")
    }
}
