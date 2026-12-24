// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

// Share this file directly between native macOS and iOS targets.
// Only these measured conditions can reach the on-device model. Page text,
// media, paths and user prompts are never part of a request.
enum NativeNoteModel {
    private static let notes = [
        "noPairs": "No matching pictures were accepted.",
        "gap": "Some preview pictures are unpaired.",
        "aligned": "All preview pairs lined up.",
        "audio": "Both soundtracks were measured. Drift can be checked.",
        "muxError": "The transport scan detected mux errors.",
        "muxClear": "The transport scan detected no mux errors.",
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
