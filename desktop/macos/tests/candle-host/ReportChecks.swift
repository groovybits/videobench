// SPDX-License-Identifier: LGPL-2.1-or-later
#if CANDLE_HOST_TEST
import Foundation

enum ReportChecks {
    typealias Message = [String: Any]
    static let limit = String(repeating: "a", count: 768)
    static let scope = "Generated transport report"
    static let facts = "Packets: 297\nContinuity errors: 2\nTransport errors: 3\nAudio peak: -1.5 dB\nJitter: unavailable"
    static let questions = ["How many continuity errors?", "What was the audio peak?", "What was the jitter?"]
    static let answers = ["The report shows 2 continuity errors.", "Audio peaked at -1.5 dB.", "Jitter is unavailable."]

    // The subprocess only sees this question and its report. No tape identity,
    // media names, measurements envelope, request ID or previous conversation.
    static func child(_ input: Message, mode: String, dir: URL) throws {
        let name = String(mode.dropFirst("report-".count))
        let index = Int(name) ?? 0
        let expected = ["scope": scope, "facts": facts, "question": questions[index]]
        guard input as? [String: String] == expected else { return }
        try Data().write(to: dir.appendingPathComponent(mode + ".verified"))
        for status in ["started", "decoding", "complete"] {
            var line = ["status": status]
            if status == "started" && name == "extraStart" { line["question"] = questions[index] }
            if status == "decoding" && name == "early" { line["suggestion"] = answers[index] }
            if status == "complete" {
                line["suggestion"] = answers[index]
                switch name {
                case "extra": line["facts"] = facts
                case "limit": line["suggestion"] = limit
                case "overflow": line["suggestion"] = limit + "x"
                case "markup": line["suggestion"] = "<b>Audio peak</b>"
                case "path": line["suggestion"] = "Open /example/generated.mov"
                case "command": line["suggestion"] = "Run `ffmpeg -version`"
                case "link": line["suggestion"] = "See https://example.invalid"
                case "multiline": line["suggestion"] = "Peak\n-1.5 dB"
                default: break
                }
            }
            let bytes = try JSONSerialization.data(withJSONObject: line)
            FileHandle.standardOutput.write(bytes + Data([10]))
            if status == "decoding", let event = HostTest.interruptions[name] {
                try Data().write(to: dir.appendingPathComponent(mode + ".waiting"))
                guard let text = readLine(),
                      try JSONDecoder().decode([String: String].self, from: Data(text.utf8)) == ["event": event] else { return }
                try Data().write(to: dir.appendingPathComponent(mode + ".event"))
                Thread.sleep(forTimeInterval: 0.05) // Deliberate late completion.
            }
        }
    }

    @MainActor static func run(dir: URL, runner: URL) async throws {
        let folder = dir.appendingPathComponent("report", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        let model = folder.appendingPathComponent("model.gguf")
        let tokenizer = folder.appendingPathComponent("tokenizer.json")
        try Data("abc".utf8).write(to: model)
        try Data("hello".utf8).write(to: tokenizer)
        let session = CandleSession(host: CandleHost(testRunner: runner))
        func mode(_ name: String) throws {
            try ("report-" + name).write(to: folder.appendingPathComponent("mode"), atomically: true, encoding: .utf8)
        }
        func exists(_ name: String) -> Bool {
            FileManager.default.fileExists(atPath: folder.appendingPathComponent("report-" + name).path)
        }
        func request(_ id: String, question: Int = 0) -> Message {
            ["op": "explain", "id": id, "tape": "b", "revision": 7,
             "question": questions[question], "scope": scope, "facts": facts]
        }
        func send(_ data: Message, _ status: String, _ suggestion: String? = nil) async throws {
            var replies = [Message]()
            let bytes = try JSONSerialization.data(withJSONObject: data)
            let message = try JSONSerialization.jsonObject(with: bytes) as! Message
            session.handle(message) { replies.append($0) }
            try await HostTest.wait { !replies.isEmpty }
            var expected: Message = ["status": status]
            if status != "invalid" { expected["id"] = data["id"] }
            if let suggestion { expected["suggestion"] = suggestion }
            precondition(replies.count == 1 && NSDictionary(dictionary: replies[0]).isEqual(to: expected),
                         "Unexpected report response for \(data["id"] ?? "missing ID"), expected \(status)")
        }

        try mode("off")
        try await send(request("off"), "unavailable")
        precondition(!exists("off.started"))
        let selected = await session.select(model: model, tokenizer: tokenizer)
        precondition(selected == "qwen-test")
        for i in questions.indices {
            try mode(String(i))
            try await send(request("same-report-\(i)", question: i), "complete", answers[i])
            precondition(exists("\(i).verified"))
        }
        print("PASS report questions, missing metric and exact child input")

        precondition(CandleHost.Report.displayable("Rate is 1984 kb/s. Peak is -2.2 dB."))
        for bad in ["Track /sample", "Check take.mov", "Use a.b", "curl localhost", "Run this --now"] {
            precondition(!CandleHost.Report.displayable(bad))
        }

        try mode("invalid")
        let invalid: [(String, Any)] = [
            ("history", ["prior"]), ("media", "take.mov"), ("measurements", [:] as Message),
            ("revision", true), ("revision", -1), ("revision", 1.5), ("tape", "c"),
            ("question", ""), ("question", String(repeating: "a", count: 513)),
            ("question", "Where is take.mov?"), ("question", "Open /example/take"), ("question", "Q\nQ"),
            ("question", "Read <foo>"), ("question", "https://example.invalid"), ("question", "café"),
            ("scope", ""), ("scope", "take.mov"), ("scope", "A\nB"), ("scope", String(repeating: "a", count: 81)),
            ("facts", ""), ("facts", "Peak: high"), ("facts", "Peak: 1\nPeak: 2"),
            ("facts", "Peak: 1\n\nSize: 7"), ("facts", "Bad/path: 2"), ("facts", "File: take.mov"),
            ("facts", "Peak: 2 <b>"), ("facts", "Peak: 1.2.3 dB"), ("facts", "Size: 2 unknown"),
            ("facts", String(repeating: "a", count: 81) + ": 1"),
            ("facts", (1...25).map { "Metric \($0): 1" }.joined(separator: "\n")),
            ("facts", (1...24).map { String(repeating: "a", count: 76) + "\($0): unavailable" }.joined(separator: "\n"))
        ]
        for (i, field) in invalid.enumerated() {
            var bad = request("invalid-\(i)-\(field.0)")
            bad[field.0] = field.1
            try await send(bad, "invalid")
        }
        for key in request("missing").keys {
            var bad = request("missing-" + key)
            bad.removeValue(forKey: key)
            try await send(bad, "invalid")
        }
        precondition(!exists("invalid.started"))
        print("PASS malformed report requests rejected before launch")

        for name in ["limit", "overflow", "markup", "path", "command", "link", "multiline", "extra", "extraStart", "early"] {
            try mode(name)
            var data = request(name)
            data["tape"] = "a"
            try await send(data, name == "limit" ? "complete" : "unavailable", name == "limit" ? limit : nil)
            precondition(exists(name + ".verified"))
        }
        print("PASS report output bounds and exact message envelopes")

        for event in ["cancel", "encoding", "capture", "take"] {
            try mode(event)
            var replies = [Message]()
            session.handle(request(event)) { replies.append($0) }
            try await HostTest.wait { exists(event + ".waiting") }
            precondition(replies.isEmpty)
            if event == "cancel" {
                try await send(["op": "cancel", "id": event, "reason": "cancel"], "cancelled")
            } else {
                session.update(encoding: event == "encoding", capture: event == "capture", changed: event == "take")
            }
            try await HostTest.wait { exists(event + ".event") }
            try await Task.sleep(nanoseconds: 200_000_000)
            precondition(replies.count == 1 && replies[0] as? [String: String] == ["status": "cancelled", "id": event])
            if event == "encoding" || event == "capture" {
                try mode("busy")
                try await send(request("busy-" + event), "busy")
                precondition(!exists("busy.started"))
            }
            session.update(encoding: false, capture: false, changed: false)
            print("PASS report ignores late completion after", event)
        }
    }
}
#endif
