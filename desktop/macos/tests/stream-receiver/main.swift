// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

try MainActor.assumeIsolated {
    let args = CommandLine.arguments
    let kind = args[2], expected = args[3]
    let shortReceipt: [String: Any] = [
        "schema": "live-sample/1", "protocol": "srt", "status": 0, "stop": "saved",
        "retries": 1, "timeouts": 0, "attempts": ["disconnected", "received"],
        "overload": false, "packets": 7, "bytes": 1316, "duration": 1.0,
        "network_iat": NSNull(), "format": "mpegts", "remux": false
    ]
    let short = try StreamReceipt.verify(JSONSerialization.data(withJSONObject: shortReceipt),
        exitCode: 0, kind: "srt", seconds: 2, retry: true)
    let message = short.shortSRTMessage(window: 2)
    precondition(message?.contains("1.0 s in a 2 s window") == true && message?.contains("Reconnected") == true)
    precondition(short.shortSRTMessage(window: 1) == nil)
    func retained(_ attempts: [String], _ timeouts: Int, _ index: Int = 1,
                  kind: String = "srt", retry: Bool = true) -> StreamReceipt? {
        var wire = shortReceipt
        wire["attempts"] = attempts
        wire["retries"] = attempts.count - 1
        wire["timeouts"] = timeouts
        wire["protocol"] = kind
        wire["retained_attempt"] = index
        return try? StreamReceipt.verify(JSONSerialization.data(withJSONObject: wire),
            exitCode: 0, kind: kind, seconds: 2, retry: retry)
    }
    for second in ["timeout", "receive-error", "disconnected", "transport-data", "verification", "duration"] {
        let kept = retained(["timeout", second], second == "timeout" ? 2 : 1)
        let warning = kept?.shortSRTMessage(window: 2)
        precondition(warning?.contains("Kept the first recording") == true)
        precondition(warning?.contains("Reconnected") == false)
    }
    precondition(retained(["timeout"], 1, retry: false)?.retainedAttempt == 1)
    precondition(retained(["timeout"], 0) == nil)
    precondition(retained(["timeout"], 1, 2) == nil)
    precondition(retained(["timeout"], 1, kind: "rtsp") == nil)
    precondition(retained(["timeout", "timeout"], 2, retry: false) == nil)
    precondition(retained(["disconnected", "timeout"], 1) == nil)
    for second in ["received", "byte-limit", "deadline", "probe-timeout", "destination"] {
        precondition(retained(["timeout", second], 1) == nil)
    }
    let receiver = StreamReceiver()
    let endpoint = readLine()!
    var result: Result<StreamReceipt, Error>?
    var updates = 0
    let monitor = expected == "monitor"
    do {
        try receiver.start(protocolName: kind, endpoint: endpoint, seconds: 1, retry: true, monitor: monitor,
                           onUpdate: { stats in
            precondition(monitor && receiver.sampleURL == nil)
            updates += 1
            if stats.packets > 0 {
                precondition(stats.pids > 0 && stats.sample_bytes == stats.packets * 188)
                precondition(stats.transport_errors == 0 && stats.continuity_errors == 0)
                receiver.stop()
            }
        }) {
            result = $0
        }
        precondition(expected != "rejected")
    } catch {
        precondition(expected == "rejected" && !error.localizedDescription.contains("private"))
        print("PASS credentials and query parameters rejected before connection")
        return
    }
    precondition(receiver.sampleURL == nil && receiver.sampleLease == nil)
    if expected == "cancel" {
        precondition(readLine() == "cancel")
        receiver.cancel()
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.2))
        precondition(result == nil && receiver.sampleURL == nil)
        print("PASS cancel supervisor and receiving child")
        return
    }
    let end = Date(timeIntervalSinceNow: 13)
    while result == nil && Date() < end {
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
    }
    switch result! {
    case .failure(let failure):
        let receipt = (failure as? StreamFailure)?.receipt
        precondition(receipt?.stop == expected, failure.localizedDescription)
        precondition(receipt?.overload == (expected == "server-busy"))
        precondition(receipt?.timeouts == (expected == "timeout" ? 2 : 0))
        precondition(receiver.sampleURL == nil && receiver.sampleLease == nil)
        print("PASS", kind, expected, "and no sample")
    case .success(let receipt):
        precondition(monitor ? updates >= 2 : updates == 0)
        let original = try Data(contentsOf: URL(fileURLWithPath: args[1]))
        let sample = receiver.sampleURL!
        precondition(receipt.protocolName == kind && receipt.duration == 1)
        precondition(receipt.shortSRTMessage(window: 2) == nil)
        precondition(receipt.bytes == original.count && receipt.packets == original.count / 188)
        precondition(receipt.attempts == (expected == "recovered" ? ["disconnected", "received"] : ["received"]))
        do {
            let lease = receiver.sampleLease!
            defer { withExtendedLifetime(lease) {} }
            receiver.discard()
            let bytes = try Data(contentsOf: sample)
            precondition(bytes == original)
        }
        precondition(!FileManager.default.fileExists(atPath: sample.path))
        print("PASS", kind, expected, original.count, "original bytes, lease and cleanup")
    }
}
