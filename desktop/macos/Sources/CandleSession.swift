// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

/// One window's native selection. No URL is accepted from or returned to script.
@MainActor final class CandleSession {
    private let host: CandleHost
    private var setup: Task<CandleInstall.Candidate,Error>?

    // A new pair replaces the old selection only on successful commit.
    func activate(install:Bool, trusted:@MainActor () -> Bool) async -> String? {
        guard !busy, setup == nil, verification == nil, trusted(), !Task.isCancelled else {return nil}
        stop()
        let ticket=selection
        let job=Task.detached(priority:.utility){ try await CandleInstall.prepare(install:install) }
        setup=job
        defer { if selection == ticket { setup=nil } }
        let candidate=await withTaskCancellationHandler(operation:{
            try? await job.value
        },onCancel:{job.cancel()})
        guard let candidate, ticket == selection, !busy, !Task.isCancelled, trusted(),
              let verified=try? candidate.commit() else {return nil}
        pair=verified
        return verified.id
    }
    #if CANDLE_INSTALL_TEST && CANDLE_HOST_TEST
    var testSelection:URL? {pair?.model}
    #endif
    private var pair: (model: URL, tokenizer: URL, id: String)?
    private var verification: Task<String?, Never>?
    private var selection = UUID()
    private var current: String?
    private(set) var busy = false

    init(host: CandleHost) { self.host = host }

    func select(model: URL, tokenizer: URL, trusted: @MainActor () -> Bool = { true }) async -> String? {
        guard !busy, trusted(), !Task.isCancelled else { return nil }
        stop()
        let ticket = selection
        let check = Task.detached(priority: .utility) {
            try? CandleFiles.verify(model: model, tokenizer: tokenizer)
        }
        verification = check
        let id = await check.value
        guard ticket == selection else { return nil }
        verification = nil
        guard !busy, !Task.isCancelled, trusted(), let id else { return nil }
        pair = (model, tokenizer, id)
        return id
    }

    func clear() {
        pair = nil
        stop()
    }

    func update(encoding: Bool, capture: Bool, changed: Bool) {
        busy = encoding || capture
        if changed || busy { stop(encoding: encoding, capture: capture) }
    }

    private func stop(encoding: Bool = false, capture: Bool = false) {
        setup?.cancel()
        setup=nil
        selection = UUID()
        verification?.cancel()
        verification = nil
        current = nil
        if encoding || capture {
            host.update(take: "", encoding: encoding, capture: capture)
        } else {
            host.cancel()
        }
    }

    private static func count(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let n = number as? Int, (0...9_007_199_254_740_991).contains(n) else { return nil }
        return n
    }

    func handle(_ data: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        let invalid = ["status": "invalid"]
        guard let op = data["op"] as? String else { reply(invalid); return }
        if op == "clear", data.count == 1 {
            clear()
            reply(["status": "cleared"])
            return
        }
        guard let id = data["id"] as? String, !id.isEmpty, id.utf8.count <= 128 else {
            reply(invalid); return
        }
        if op == "cancel", data.count == 3, let reason = data["reason"] as? String {
            if current == id { stop(encoding: reason == "encoding", capture: reason == "capture") }
            reply(["status": "cancelled", "id": id])
            return
        }
        guard let tape = data["tape"] as? String, tape == "a" || tape == "b",
              let revision = Self.count(data["revision"]), let question = data["question"] as? String
        else { reply(invalid); return }

        let job: CandleHost.Input
        var measurements: [String: Any]?
        switch op {
        case "ask":
            // Preserve the legacy fixed next-check prompt and exact counters.
            guard data.count == 6, question.utf8.count <= 1024,
                  !question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  let values = data["measurements"] as? [String: Any], values.count == 3,
                  let packets = Self.count(values["packets"]), packets > 0,
                  let cc = Self.count(values["continuity_errors"]), cc <= packets,
                  let tei = Self.count(values["transport_errors"]), tei <= packets
            else { reply(invalid); return }
            measurements = values
            job = .transport(.init(packets: packets, continuity_errors: cc, transport_errors: tei))
        case "explain":
            guard data.count == 7, let scope = data["scope"] as? String,
                  let facts = data["facts"] as? String,
                  let report = CandleHost.Report(question: question, scope: scope, facts: facts)
            else { reply(invalid); return }
            job = .report(report)
        default:
            reply(invalid)
            return
        }
        func answer(_ status: String, _ text: String? = nil) {
            var out: [String: Any] = ["status": status, "id": id]
            if let measurements { out["measurements"] = measurements }
            if let text { out["suggestion"] = text }
            reply(out)
        }
        guard !busy else { answer("busy"); return }
        guard let pair else { answer("unavailable"); return }
        if current != nil { stop() }
        current = id
        host.update(take: "\(tape)-\(revision)", encoding: false, capture: false)
        host.submit(model: pair.model, tokenizer: pair.tokenizer, request: job,
                    expectedModel: pair.id) { [weak self] suggestion in
            guard let self, self.current == id else { answer("cancelled"); return }
            self.current = nil
            answer(suggestion == nil ? "unavailable" : "complete", suggestion)
        }
    }
}
