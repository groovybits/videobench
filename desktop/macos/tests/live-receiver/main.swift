// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import CryptoKit

try MainActor.assumeIsolated {
    let args = CommandLine.arguments
    let original = try Data(contentsOf: URL(fileURLWithPath: args[1]))
    let mode = args[2]
    let receiver = ArrivalReceiver()
    let listen = ["--mode", mode == "rtp" || mode == "monitor" ? "rtp" : "udp", "--listen", args[3]]
    let options = listen + ["--seconds", "1"]

    for denied in [
        options + ["--sample", "elsewhere.ts"], options + ["--progress", "yes"],
        options + ["--seconds", "30"], listen + ["--seconds", "31"], listen + ["--monitor", "yes"],
        options + ["--interface", "127.0.0.1"], options + ["--source", "bad:5000"],
        ["--mode", "udp", "--listen", "0.0.0.0:5000"],
        ["--mode", "udp", "--listen", "239.1.2.3:5000"],
        ["--mode", "udp", "--listen", "127.0.0.1:12"]
    ] {
        precondition((try? ArrivalReceiver.validate(denied)) == nil)
    }
    try ArrivalReceiver.validate(["--mode", "udp", "--listen", "239.1.2.3:5000", "--interface", "127.0.0.1"])

    if mode == "monitor" {
        let threshold = Int(args[4])!
        var result: Result<ArrivalReport, Error>?
        var snapshots = 0
        try receiver.start(arguments: listen, monitor: true, onUpdate: { report in
            precondition(receiver.sampleURL == nil && report.stop == "progress" && report.continuous)
            precondition(report.timeline.bins.count <= 120 && report.elapsedInGraph <= 30_000)
            snapshots += 1
            if snapshots == 1 { print("ready"); fflush(stdout) }
            if report.elapsed_ms >= threshold && report.accepted > 0 {
                receiver.stop()
                receiver.stop()
            }
        }, completion: { result = $0 })
        let end = Date(timeIntervalSinceNow: Double(threshold) / 1000 + 6)
        while result == nil && Date() < end { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02)) }
        let report = try result!.get()
        precondition(report.continuous && report.stop == "stopped" && report.timingJSON == nil)
        precondition(report.rtp?.gap_slots == 1 && report.continuity_errors == 0 && snapshots > 1)
        precondition(report.elapsed_ms >= threshold && (threshold <= 30_000 || report.graphOrigin > 0))
        let sample = receiver.sampleURL!
        let bytes = try Data(contentsOf: sample)
        precondition(bytes == original)
        receiver.discard()
        precondition(!FileManager.default.fileExists(atPath: sample.path))
        print("PASS monitor", report.elapsed_ms, "ms,", snapshots, "updates,", report.timeline.bins.count,
              "bins, RTP gap, graceful stop, exact retained clip and cleanup")
        return
    }

    @MainActor
    func receive(_ arguments: [String], cancelling: Bool) throws -> ArrivalReport? {
        var done = false
        var result: Result<ArrivalReport, Error>?
        var snapshots = 0
        try receiver.start(arguments: arguments, onUpdate: { report in
            precondition(!done && receiver.sampleURL == nil && report.stop == "progress")
            snapshots += 1
            if cancelling {
                receiver.cancel()
                done = true
            } else if snapshots == 1 {
                print("ready")
                fflush(stdout)
            }
        }, completion: { value in
            precondition(!cancelling)
            result = value
            done = true
        })
        precondition((try? receiver.start(arguments: arguments, onUpdate: { _ in },
                                          completion: { _ in })) == nil)
        let end = Date(timeIntervalSinceNow: 6)
        while !done && Date() < end {
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
        }
        precondition(done && snapshots > 0)
        return try result?.get()
    }

    if mode == "quiet" {
        let cancelled = try receive(listen + ["--seconds", "30"], cancelling: true)
        precondition(cancelled == nil && receiver.sampleURL == nil)
    }
    let report = try receive(options, cancelling: false)!
    precondition(report.stop == "deadline" && report.timeline.bins.count == 4)
    if mode == "quiet" {
        precondition(report.iat.mean_ns == nil && report.accepted == 0 && receiver.sampleURL == nil)
        print("PASS Cancel, restart, live updates on an idle receiver, no phantom recording")
    } else {
        precondition(report.mode == mode && report.received == (original.count + 1315) / 1316)
        precondition(report.rtp?.gap_slots == (mode == "rtp" ? 1 : nil))
        precondition(report.ts_packets * 188 == original.count && report.continuity_errors == 0)
        let saved = try JSONSerialization.jsonObject(with: Data(report.timingJSON!.utf8)) as! [String:Any]
        let digest = SHA256.hash(data: original).map { String(format: "%02x", $0) }.joined()
        precondition(saved["sample_sha256"] as? String == digest)
        precondition(!report.timingJSON!.contains(args[3]))
        let sample = receiver.sampleURL!
        do {
            let lease = receiver.sampleLease!
            defer { withExtendedLifetime(lease) {} }
            receiver.discard()
            let bytes = try Data(contentsOf: sample)
            precondition(bytes == original)
            let clip = try TransportMovie.prepare([sample], task: VMAFJob())[0]
            let packets = try clip.recording!.read(at: 0)
            precondition(packets == original)
            let movie = try MovieReader(url: clip.url, startUs: 0, endUs: 2_000_000, width: 64, height: 36)
            var count = 0
            while try movie.next() != nil { count += 1 }
            precondition(count == 24 && clip.recording!.picturePackets.count == count)
        }
        precondition(!FileManager.default.fileExists(atPath: sample.path))
        print("PASS", mode, report.received, "datagrams, live updates, exact sample, 24 pictures reopened, cleanup")
    }
}
