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
    let receiver = StreamReceiver()
    let endpoint = readLine()!
    var result: Result<StreamReceipt, Error>?
    do {
        try receiver.start(protocolName: kind, endpoint: endpoint, seconds: 1, retry: true) {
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
