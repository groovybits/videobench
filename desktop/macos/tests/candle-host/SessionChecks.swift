// SPDX-License-Identifier: LGPL-2.1-or-later
#if CANDLE_HOST_TEST
import Foundation

enum SessionChecks {
    @MainActor static func run(dir: URL, runner: URL) async throws {
        // Separate child markers from the host-only checks, even for identical events.
        let folder = dir.appendingPathComponent("session", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        let model = folder.appendingPathComponent("model.gguf")
        let tokenizer = folder.appendingPathComponent("tokenizer.json")
        try Data("abc".utf8).write(to: model)
        try Data("hello".utf8).write(to: tokenizer)
        let session = CandleSession(host: CandleHost(testRunner: runner))
        let facts = ["packets": 297, "continuity_errors": 2, "transport_errors": 3]
        typealias Message = [String: Any]
        var revision = 0
        func ask(_ id: String) -> Message {
            revision += 1
            return ["op": "ask", "id": id, "tape": revision.isMultiple(of: 2) ? "a" : "b",
                    "revision": revision, "question": "How many continuity errors and TEI flags did this tape have?",
                    "measurements": facts]
        }
        func mode(_ name: String) throws {
            try name.write(to: folder.appendingPathComponent("mode"), atomically: true, encoding: .utf8)
        }
        func exists(_ name: String) -> Bool {
            FileManager.default.fileExists(atPath: folder.appendingPathComponent(name).path)
        }
        // An exact envelope also excludes file paths and the page's question.
        func check(_ reply: Message, _ status: String, request: Message) {
            var expected: Message = ["status": status]
            if status != "invalid" {
                expected["id"] = request["id"]
                if request["op"] as? String == "ask" { expected["measurements"] = facts }
            }
            if status == "complete" { expected["suggestion"] = HostTest.note }
            precondition(NSDictionary(dictionary: reply).isEqual(to: expected), "Expected \(status)")
        }
        func send(_ request: Message, _ status: String) async throws {
            var replies = [Message]()
            // Round trip the request to exercise real JSON booleans and numbers.
            let bytes = try JSONSerialization.data(withJSONObject: request)
            let wire = try JSONSerialization.jsonObject(with: bytes) as! Message
            session.handle(wire) { replies.append($0) }
            try await HostTest.wait { !replies.isEmpty }
            precondition(replies.count == 1)
            check(replies[0], status, request: request)
        }

        try mode("unselected")
        try await send(ask("unselected"), "unavailable")
        let selected = await session.select(model: model, tokenizer: tokenizer)
        precondition(selected == "qwen-test")
        try mode("complete")
        try await send(ask("complete"), "complete")
        precondition(exists("complete") && !exists("unselected.started"))
        try mode("altered")
        try await send(ask("altered"), "unavailable")
        precondition(exists("altered"))

        try mode("invalid")
        for value in [true, 1.5] as [Any] {
            for field in ["revision", "packets", "continuity_errors", "transport_errors"] {
                var bad = ask("invalid-\(revision)")
                if field == "revision" { bad[field] = value }
                else {
                    var counts: Message = facts
                    counts[field] = value
                    bad["measurements"] = counts
                }
                try await send(bad, "invalid")
            }
        }
        precondition(!exists("invalid.started"))
        print("PASS session selection, separate measurements, JSON number checks and private paths")

        for event in ["encoding", "capture", "take", "cancel", "clear"] {
            try mode(event)
            var replies = [Message]()
            let request = ask(event)
            session.handle(request) { replies.append($0) }
            try await HostTest.wait { exists(event) }
            precondition(replies.isEmpty)
            switch event {
            case "cancel":
                try await send(["op": "cancel", "id": "stale", "reason": "cancel"], "cancelled")
                precondition(replies.isEmpty)
                try await send(["op": "cancel", "id": event, "reason": "cancel"], "cancelled")
            case "clear":
                try await send(["op": "clear"], "cleared")
            default:
                session.update(encoding: event == "encoding", capture: event == "capture", changed: event == "take")
            }
            try await HostTest.wait { exists(event + ".event") }
            try await Task.sleep(nanoseconds: 200_000_000)
            precondition(replies.count == 1)
            check(replies[0], "cancelled", request: request)
            if event == "encoding" || event == "capture" {
                try mode("busy")
                try await send(ask("busy-" + event), "busy")
                precondition(!exists("busy.started"))
            }
            session.update(encoding: false, capture: false, changed: false)
            print("PASS session ignores late answer after", event)
        }
        try mode("afterClear")
        try await send(ask("afterClear"), "unavailable")
        precondition(!exists("afterClear.started"))
    }
}
#endif
