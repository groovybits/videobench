// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@main @MainActor struct Sim {
    static var service = false
    static var counts = 0, approvals = 0
    static let app = URL(fileURLWithPath:"/Applications/Ollama.app",isDirectory:true)
    static let cli = app.appendingPathComponent("Contents/Resources/ollama")
    static func intercept(_ process:Process) throws {
        precondition(approvals == 1 && !service)
        precondition(process.executableURL == cli && process.arguments == ["serve"])
        precondition(process.environment?["OLLAMA_HOST"] == "127.0.0.1:11434")
        precondition(process.environment?["OLLAMA_NO_CLOUD"] == "1")
        precondition(process.currentDirectoryURL?.path.hasPrefix(FileManager.default.temporaryDirectory.path) == true)
        counts += 1
        service = true
    }
    static func main() async throws {
        let runtime = OllamaRuntime()
        ModelTestProtocol.begin("ready")
        do { try await runtime.start(cli); fatalError("missing preflight accepted") }
        catch OllamaBootstrap.Failure.trust {}
        do { try await runtime.start(URL(fileURLWithPath:"/unapproved")); fatalError("arbitrary path accepted") }
        catch OllamaBootstrap.Failure.trust {}
        print("PASS rejected absent preflight and unapproved path")
        let setup = OllamaBootstrap(runtime:runtime)
        do {
            _ = try await setup.run(confirm: { offer in
                precondition(offer.serviceBytes == 0 && offer.startsService && offer.mayPullModel)
                precondition(offer.message.contains("2.5 GB") && !offer.message.contains("242.3 MB"))
                return false
            },progress:{_,_,_ in })
            fatalError("decline accepted")
        } catch OllamaBootstrap.Failure.refused {}
        precondition(counts == 0 && ModelTestProtocol.recorded().isEmpty)
        print("PASS signed app available, no binary transfer offered. Decline stopped before launch or model request")
        let tag = try await setup.run(confirm: { offer in
            precondition(offer.startsService && offer.serviceBytes == 0)
            approvals += 1
            return true
        },progress:{_,_,_ in })
        precondition(tag == "qwen3:4b-instruct" && counts == 1 && ModelTestProtocol.recorded() == ["tags","show","chat"])
        print("PASS approved app and CLI verified again. Simulated serve on explicit loopback. Generated 297/2/3 test passed")
        do { try await runtime.start(cli); fatalError("used twice") }
        catch OllamaBootstrap.Failure.trust {}
        print("PASS consumed selection")
        setup.close()
    }
}
