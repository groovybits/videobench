// SPDX-License-Identifier: LGPL-2.1-or-later
#if CANDLE_HOST_TEST
import Foundation

@main struct HostTest {
    static let facts = CandleHost.Scan(packets: 297, continuity_errors: 2, transport_errors: 3)
    static let note = "Compare continuity counters on the same PID."
    static let measured = "297 packets • 2 CC • 3 TEI"

    // Run this same test executable as a controlled local JSON-lines child.
    static func child(_ args: [String]) throws {
        precondition(args.count == 5 && args[1] == "--model" && args[3] == "--tokenizer")
        let dir = URL(fileURLWithPath: args[2]).deletingLastPathComponent()
        let input = try JSONSerialization.jsonObject(with: Data(readLine()!.utf8)) as! [String: Any]
        precondition(input.count == 2)
        precondition(input["question"] as? String == "What should I check next on this transport stream?")
        let data = try JSONSerialization.data(withJSONObject: input["measurements"]!)
        let scan = try JSONDecoder().decode(CandleHost.Scan.self, from: data)
        precondition(scan == facts)
        let mode = try String(contentsOf: dir.appendingPathComponent("mode"), encoding: .utf8)
        for status in ["started", "decoding", "complete"] {
            var line: [String: Any] = ["status": status, "measurements": input["measurements"]!]
            if status == "complete" {
                if mode == "altered" { line["measurements"] = ["packets": 298, "continuity_errors": 2, "transport_errors": 3] }
                line["suggestion"] = note
            }
            let bytes = try JSONSerialization.data(withJSONObject: line)
            FileHandle.standardOutput.write(bytes + Data([10]))
            if status == "decoding" {
                try Data().write(to: dir.appendingPathComponent(mode))
                if ["encoding", "capture", "take"].contains(mode) {
                    let event = try JSONDecoder().decode([String: String].self, from: Data(readLine()!.utf8))
                    precondition(event == ["event": mode == "take" ? "cancel" : mode])
                    try Data().write(to: dir.appendingPathComponent(mode + ".event"))
                    // Return a late answer anyway. The host must discard it.
                    Thread.sleep(forTimeInterval: 0.05)
                }
            }
        }
    }

    @MainActor static func wait(_ condition: () -> Bool) async throws {
        for _ in 0..<500 {
            if condition() { return }
            try await Task.sleep(nanoseconds: 10_000_000)
        }
        fatalError("Timed out waiting for the local host")
    }

    @MainActor static func main() async throws {
        let args = CommandLine.arguments
        if args.count > 2 { try child(args); return }
        let dir = URL(fileURLWithPath: args[1])
        let runner = URL(fileURLWithPath: args[0])
        let host = CandleHost(testRunner: runner)
        try Data("abd".utf8).write(to: dir.appendingPathComponent("other.gguf"))
        var replies = [String?]()
        for mode in ["disabled", "unavailable", "wrongDigest", "complete", "altered", "encoding", "capture", "take"] {
            try mode.write(to: dir.appendingPathComponent("mode"), atomically: true, encoding: .utf8)
            host.update(take: "A", encoding: false, capture: false)
            let prior = replies.count
            let marker = dir.appendingPathComponent(mode)
            host.ask(enabled: mode != "disabled",
                     model: mode == "unavailable" ? nil : dir.appendingPathComponent(mode == "wrongDigest" ? "other.gguf" : "model.gguf"),
                     tokenizer: dir.appendingPathComponent("tokenizer.json"), scan: facts, measured: measured) {
                precondition($0 == measured)
                replies.append($1)
            }
            if ["encoding", "capture", "take"].contains(mode) {
                try await wait { FileManager.default.fileExists(atPath: marker.path) }
                precondition(replies.count == prior)
                host.update(take: mode == "take" ? "B" : "A", encoding: mode == "encoding", capture: mode == "capture")
                precondition(replies.count == prior + 1)
                try await wait { FileManager.default.fileExists(atPath: marker.appendingPathExtension("event").path) }
                try await Task.sleep(nanoseconds: 200_000_000)
            } else {
                try await wait { replies.count > prior }
            }
            precondition(replies.count == prior + 1)
            precondition(replies[prior] == (mode == "complete" ? note : nil))
            precondition(FileManager.default.fileExists(atPath: marker.path) == !["disabled", "unavailable", "wrongDigest"].contains(mode))
            print("PASS", mode)
        }
    }
}
#endif
