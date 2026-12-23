// Optional on-device answer selector for the fixed synthetic comparison.
import Foundation
import FoundationModels
import NaturalLanguage

struct Item: Decodable {
    let evidence: String
    let choices: [String]
    let prompt: String
}

@main
struct Selector {
    static func main() async {
        let data = FileHandle.standardInput.readData(ofLength: 8192)
        guard CommandLine.arguments.count == 2, data.count < 8192,
              let item = try? JSONDecoder().decode(Item.self, from: data),
              item.choices.count == 4 else { exit(2) }
        let mode = CommandLine.arguments[1]
        if mode == "similarity" {
            // A lexical foil only. No calls to request new assets.
            guard let embedding = NLEmbedding.sentenceEmbedding(for: .english) else { exit(3) }
            let distances = item.choices.map { embedding.distance(between: item.evidence, and: $0) }
            guard distances.allSatisfy(\.isFinite), let best = distances.indices.min(by: {
                distances[$0] < distances[$1]
            }) else { exit(4) }
            print(["A", "B", "C", "D"][best])
            return
        }
        guard mode == "general" || mode == "tagging" else { exit(2) }
        let model = SystemLanguageModel(useCase: mode == "general" ? .general : .contentTagging)
        guard model.isAvailable else { exit(3) }
        do {
            let session = LanguageModelSession(model: model)
            let schema = try GenerationSchema(root: .init(name: "Answer", properties: [
                .init(name: "choice", description: "Letter of the best supported answer",
                      schema: .init(name: "Letter", anyOf: ["A", "B", "C", "D"]))
            ]), dependencies: [])
            let response = try await session.respond(to: item.prompt, schema: schema,
                options: GenerationOptions(sampling: .greedy, maximumResponseTokens: 32))
            print(try response.content.value(String.self, forProperty: "choice"))
        } catch {
            exit(4)
        }
    }
}
