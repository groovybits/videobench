// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

@MainActor final class FakeRuntime: OllamaBootstrapRuntime {
    var available: Bool?
    var events = [String]()
    var hasArchive = false
    var reject = false
    var occupied = false
    var stopped = false
    let verified = URL(fileURLWithPath:"/generated/verified")
    func probe() async throws -> Bool? {
        events.append("probe")
        if occupied { throw OllamaBootstrap.Failure.service }
        return available
    }
    func installed() async throws -> URL? {
        events.append("installed")
        return hasArchive ? verified : nil
    }
    func acquire(progress: @escaping OllamaBootstrap.Progress) async throws -> URL {
        events.append("download")
        progress("generated 2 bytes",2,3)
        try Task.checkCancellation()
        if reject { throw OllamaBootstrap.Failure.archive }
        return verified
    }
    func start(_ url:URL) async throws {
        precondition(url == verified && available == nil)
        events.append("serve")
        available = false
    }
    func stopOwned() {
        if events.contains("serve") { stopped = true }
    }
}

@main @MainActor struct Test {
    static func main() async throws {
        try await ArchiveFixture.run()
        let exact = "qwen3:4b-instruct"
        let bytes = Data("abc".utf8)
        let hash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        for (length,digest,pass) in [(3,hash,true), (3,"wrong",false), (2,hash,false), (4,hash,false)] {
            var meter = OllamaTransfer.Meter(size:Int64(length),sha:digest)
            do {
                try meter.append(bytes.prefix(1))
                try meter.append(bytes.dropFirst())
                try meter.check()
                precondition(pass)
            } catch { precondition(!pass) }
        }
        let host = "https://release-assets.githubusercontent.com/github-production-release-asset/123/abc"
        precondition(OllamaTransfer.permitted(URL(string:host)))
        precondition(!OllamaTransfer.permitted(URL(string:"https://example.invalid/other")))
        precondition(!OllamaTransfer.permitted(URL(string:host.replacingOccurrences(of:"https:",with:"http:"))))
        let env = OllamaRuntime.environment(home:"generated")
        precondition(env["OLLAMA_HOST"] == "127.0.0.1:11434" && env["OLLAMA_NO_CLOUD"] == "1" && env.count == 4)
        let near = try OllamaRuntime.hasExactModel(Data(#"{"models":[{"name":"qwen3:4b"}]}"#.utf8))
        let yes = try OllamaRuntime.hasExactModel(Data(#"{"models":[{"name":"qwen3:4b-instruct"}]}"#.utf8))
        precondition(!near && yes)
        print("PASS archive meter exact, digest, excess and short stream; release redirect, exact tag and loopback config")
        func check(_ mode:String, _ flow: [String], _ requests:[String], success:Bool) async {
            let fake = FakeRuntime()
            let bootstrap = OllamaBootstrap(runtime:fake)
            fake.available = ["reuse","gone"].contains(mode) ? true : (mode == "modelOnly" ? false : nil)
            fake.hasArchive = mode == "cached"
            fake.occupied = mode == "occupied"
            fake.reject = mode == "corrupt"
            var offers = 0
            ModelTestProtocol.begin(mode == "gone" ? "missing" :
                (mode == "badTape" ? "badAnswer" : (mode == "reuse" ? "ready" : "download")))
            do {
                let selected = try await bootstrap.run(confirm:{ offer in
                    offers += 1
                    precondition(offer.startsService == (fake.available == nil))
                    precondition(offer.mayPullModel == (fake.available != true))
                    let downloading = fake.available == nil && !fake.hasArchive
                    precondition(offer.serviceBytes == (downloading ? 242_325_423 : 0))
                    precondition(offer.message.contains("242.3 MB") == downloading)
                    precondition(offer.message.contains("2.5 GB") == offer.mayPullModel)
                    precondition(!fake.events.contains("serve") && !fake.events.contains("download"))
                    precondition(ModelTestProtocol.recorded().isEmpty)
                    if mode == "startedElsewhere" { fake.available = false }
                    return mode != "decline"
                },progress:{ stage,done,total in
                    if stage == "generated 2 bytes" && mode == "capture" {
                        bootstrap.mediaChanged(encoding:false,capture:true,changed:false)
                    }
                    if done == 47 && total == 150 && mode == "encoding" {
                        bootstrap.mediaChanged(encoding:true,capture:false,changed:false)
                    }
                })
                precondition(selected == exact && success)
            } catch { precondition(!success, "\(mode) \(error)") }
            precondition(offers == (mode == "occupied" ? 0 : 1))
            precondition(fake.events == flow, "\(mode) \(fake.events)")
            precondition(ModelTestProtocol.recorded() == requests, "\(mode) \(ModelTestProtocol.recorded())")
            precondition(bootstrap.ready == (success ? exact : nil))
            precondition(fake.stopped == (flow.contains("serve") && !success))
            bootstrap.close()
            precondition(fake.stopped == flow.contains("serve"))
            print("PASS", mode, flow.joined(separator:","), requests.joined(separator:","))
        }
        let first = ["probe","installed"]
        let download = first + ["probe","download"]
        let start = download + ["probe","serve","probe"]
        let pulled = ["tags","pull","tags","show","chat"]
        let reused = ["tags","show","chat"]
        await check("reuse",["probe"],reused,success:true)
        await check("modelOnly",["probe"],pulled,success:true)
        await check("gone",["probe"],["tags"],success:false)
        await check("occupied",["probe"],[],success:false)
        await check("decline",first,[],success:false)
        await check("corrupt",download,[],success:false)
        await check("capture",download,[],success:false)
        await check("cached",first+["probe","probe","serve","probe"],pulled,success:true)
        await check("startedElsewhere",first+["probe"],pulled,success:true)
        await check("badTape",start,reused,success:false)
        await check("encoding",start,["tags","pull"],success:false)
        await check("fresh",start,pulled,success:true)
        let retry = FakeRuntime()
        retry.reject = true
        let firstTry = OllamaBootstrap(runtime:retry)
        do {
            _ = try await firstTry.run(confirm:{ _ in true },progress:{_,_,_ in })
            fatalError("corrupt install")
        } catch OllamaBootstrap.Failure.archive {}
        precondition(firstTry.ready == nil)
        ModelTestProtocol.begin("download")
        retry.reject = false
        let name = try await firstTry.run(confirm:{ $0.message.contains(exact) },progress:{_,_,_ in })
        precondition(name == exact && firstTry.ready == exact)
        precondition(ModelTestProtocol.recorded() == pulled)
        firstTry.close()
        print("PASS explicit retry on same session after transfer failed")
    }
}
