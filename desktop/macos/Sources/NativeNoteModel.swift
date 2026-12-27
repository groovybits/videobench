// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

// Share this file directly between native macOS and iOS targets.
// Ranking accepts fixed categories. Explanations accept a short question,
// optional operator guidance and measured evidence. Never pass media or a deck object.
enum NativeNoteModel {
    private static let notes = [
        "noPairs": "No matching pictures were accepted.",
        "gap": "Some preview pictures are unpaired.",
        "aligned": "All preview pairs lined up.",
        "audio": "Both soundtracks were measured. Drift can be checked.",
        "muxError": "The transport scan detected multiplex errors.",
        "muxClear": "The transport scan detected no multiplex errors.",
        "tail": "The recording ends with an incomplete packet.",
        "qualityGap": "Unpaired pictures did not contribute to the quality score.",
        "quality": "Matched pictures have a quality score."
    ]

    static var availability: String {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *) {
            switch SystemLanguageModel.default.availability {
            case .available: return "available"
            case .unavailable(.appleIntelligenceNotEnabled): return "disabled"
            case .unavailable(.deviceNotEligible): return "ineligible"
            case .unavailable(.modelNotReady): return "preparing"
            case .unavailable: return "unavailable"
            }
        }
        #endif
        return "unsupported"
    }

    // Only fixed wording reaches the instruction channel. Omit style for plain English.
    enum AnswerStyle: String {
        case scientific, literary, playful, broadcast

        var instruction: String {
            switch self {
            case .scientific: return "Use precise technical terms and distinguish measured results from uncertainty."
            case .literary: return "Use vivid, flowing prose without imagining scenes or causes."
            case .playful: return "Use a light, friendly tone while keeping each finding and caveat clear."
            case .broadcast: return "Write a concise control-room handoff with the key finding first."
            }
        }
    }

    enum Request {
        case rank([String])
        case answer(String, String, AnswerStyle?, String?)

        init?(_ message: [String: Any]) {
            switch message["op"] as? String {
            case "rankNotes":
                guard message.count == 2, let keys = message["keys"] as? [String],
                      (2...7).contains(keys.count) else { return nil }
                self = .rank(keys)
            case "answerReport":
                guard Set(message.keys).isSubset(of: ["op", "question", "evidence", "style", "instructions"]),
                      let question = message["question"] as? String,
                      let evidence = message["evidence"] as? String,
                      NativeNoteModel.validText(question, limit: 160),
                      NativeNoteModel.validText(evidence, limit: 3200),
                      !evidence.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
                var style: AnswerStyle?
                if let value = message["style"] {
                    guard let name = value as? String, let choice = AnswerStyle(rawValue: name) else { return nil }
                    style = choice
                }
                var instructions: String?
                if let value = message["instructions"] {
                    guard let text = value as? String, NativeNoteModel.validText(text, limit: 1000) else { return nil }
                    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !trimmed.isEmpty else { return nil }
                    instructions = trimmed
                }
                self = .answer(question, evidence, style, instructions)
            default: return nil
            }
        }

        @MainActor func response() async -> Any? {
            switch self {
            case .rank(let keys): return await NativeNoteModel.rank(keys)
            case .answer(let question, let evidence, let style, let instructions):
                return await NativeNoteModel.answer(question: question, evidence: evidence, style: style,
                                                    instructions: instructions)
            }
        }
    }

    // Use the same UTF-16 unit limits as the player. Reject locations and
    // common media names even if an unexpected message bypasses the UI.
    private static func validText(_ text: String, limit: Int) -> Bool {
        guard text.utf16.count <= limit else { return false }
        let excluded = #"(?i)\b(?:https?|file|blob|data):|(?:^|\s)(?:/|~/|[a-z]:\\)|\.(?:mov|mp4|mkv|mxf|webm|ts|m2ts|mts|avi|wav|mp3)\b|[<>\x00-\x09\x0b-\x1f\x7f]"#
        return text.range(of: excluded, options: .regularExpression) == nil
    }

    static func prompt(question: String, evidence: String, instructions: String?) -> String {
        let query = question.trimmingCharacters(in: .whitespacesAndNewlines)
        let guidance = instructions.map { "\nOperator instructions:\n" + $0 } ?? ""
        return "Measured evidence:\n" + evidence + "\nQuestion: " +
            (query.isEmpty ? "Summarize the results." : query) + guidance
    }

    private static func answer(question: String, evidence: String, style: AnswerStyle?, instructions: String?) async -> String? {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *), !Task.isCancelled, availability == "available" {
            let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: """
                Answer a question about a video comparison in two or three short sentences.
                \(style?.instruction ?? "Use plain English.")
                Use only the measured evidence and quote numbers exactly. Say when evidence is missing.
                Preview sampling cannot prove or rule out frame loss. Do not predict playback.
                Drift measures change in B sound timing relative to picture since the first usable window.
                Absolute sync, speed and quality are unknown from drift. File bitrate measures data use only.
                Discuss VMAF only if asked or scored. It measures picture quality on matched pairs.
                Suggest a useful check. No links, markup or commands.
                """)
            let prompt = Self.prompt(question: question, evidence: evidence, instructions: instructions)
            do {
                let result = try await session.respond(to: prompt,
                    options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 240))
                let text = result.content.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !Task.isCancelled, !text.isEmpty, validText(text, limit: 1200) else { return nil }
                return text
            } catch { return nil }
        }
        #endif
        return nil
    }

    static func rank(_ keys: [String]) async -> Int? {
        #if canImport(FoundationModels)
        if #available(iOS 26.0, macOS 26.0, *), (2...7).contains(keys.count),
           keys.allSatisfy({ $0.utf8.count <= 12 && notes[$0] != nil }),
           !Task.isCancelled, availability == "available" {
            let lines = keys.enumerated().map { "\($0.offset) · \(notes[$0.element]!)" }
            let schema = DynamicGenerationSchema(name: "FirstCheck", properties: [
                .init(name: "index", description: "Zero-based index of the most important check.",
                      schema: .init(type: Int.self, guides: [.range(0...(keys.count - 1))]))
            ])
            let session = LanguageModelSession(model: SystemLanguageModel.default,
                instructions: "Select one measured video observation to check first. Prioritize missing evidence and timing problems over picture quality.")
            do {
                let response = try await session.respond(to: lines.joined(separator: "\n"),
                    schema: GenerationSchema(root: schema, dependencies: []),
                    options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 32))
                let index = try response.content.value(Int.self, forProperty: "index")
                return !Task.isCancelled && keys.indices.contains(index) ? index : nil
            } catch { return nil }
        }
        #endif
        return nil
    }
}
