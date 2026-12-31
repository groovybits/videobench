// SPDX-License-Identifier: LGPL-2.1-or-later
import AppKit

// Only this process's offscreen test window and its own attached sheet.
@MainActor private final class TestWindow: NSWindow {
    override func constrainFrameRect(_ frameRect:NSRect, to screen:NSScreen?) -> NSRect { frameRect }
}
@MainActor private final class Host {
    struct Failure: Error { let message: String }
    private let bridge = OllamaSetupBridge()
    private var result: [String:String]?
    private var replies = 0
    private var pending = false
    private let window = TestWindow(contentRect:NSRect(x:-16000,y:-16000,width:1000,height:840),
        styleMask:[.titled,.closable],backing:.buffered,defer:false)

    func log(_ line:String) { FileHandle.standardOutput.write(Data((line+"\n").utf8)) }
    func check(_ value:Bool,_ message:String) throws {
        if !value { throw Failure(message:message) }
    }
    func wait(_ label:String, _ condition:() -> Bool) async throws {
        for _ in 0..<300 {
            if condition() { return }
            try await Task.sleep(nanoseconds:10_000_000)
        }
        throw Failure(message:"Timeout: \(label), sheet=\(window.attachedSheet != nil), result=\(String(describing:result)), progress=\(progress)")
    }
    func views(_ view:NSView) -> [NSView] {
        [view] + view.subviews.flatMap { views($0) }
    }
    func control(_ op:String) -> Any? {
        var result:Any?
        bridge.handle(op,window:window,current:{true}) { value,_ in result = value }
        return result
    }
    var progress: [String:Any] {
        control("ollamaSetupProgress") as? [String:Any] ?? [:]
    }
    func begin(_ label:String, _ button:String, _ expectZip:Bool, _ expectModel:Bool) async throws -> NSButton {
        try check(!pending && window.attachedSheet == nil, "Previous sheet not finished")
        let requests = ArchiveProtocol.requests
        let calls = ModelTestProtocol.recorded()
        let starts = FakeService.starts
        pending = true
        result = nil
        log("BEGIN " + label)
        bridge.handle("ollamaSetup",window:window,current:{true}) { [self] value,error in
            replies += 1
            pending = false
            result = value as? [String:String] ?? ["error":error ?? "no reply"]
        }
        try await wait("native approval sheet") { window.attachedSheet?.contentView != nil || result != nil }
        guard let sheet = window.attachedSheet, sheet.sheetParent === window, let content = sheet.contentView
        else { throw Failure(message:"Missing own native sheet: \(String(describing:result))") }
        try await wait("native button") {
            views(content).contains { ($0 as? NSButton)?.title == button }
        }
        // Wait one layout cycle before dispatching AppKit button actions.
        try await Task.sleep(nanoseconds:100_000_000)
        let all = views(content)
        let buttons = all.compactMap { $0 as? NSButton }.filter { !$0.isHidden }
        let text = all.compactMap { ($0 as? NSTextField)?.stringValue ?? ($0 as? NSTextView)?.string }.joined(separator:" ")
        let readable = text.replacingOccurrences(of:"\n",with:" ")
        log("SHEET " + readable + " [\(buttons.map(\.title))]")
        try check(text.contains("242.3 MB") == expectZip && text.contains("2.5 GB") == expectModel, "size disclosure")
        try check(text.contains("qwen3:4b-instruct") && text.contains("generated measurements only"), "sample disclosure")
        try check(progress["stage"] as? String == "Waiting for your approval", "waiting status")
        try check(requests == ArchiveProtocol.requests && starts == FakeService.starts &&
                  calls == ModelTestProtocol.recorded(), "transfer or model work before consent")
        guard let target = buttons.first(where:{ $0.title == button && $0.isEnabled && $0.window === sheet }) else {
            throw Failure(message:"Missing or disabled own sheet action")
        }
        return target
    }

    func finish(_ expectSuccess:Bool, issue:String? = nil) async throws {
        try await wait("sheet close and reply") { result != nil && window.attachedSheet == nil }
        let ok = result?["model"] == "qwen3:4b-instruct"
        log("RESULT \(result ?? [:]) zipRequests=\(ArchiveProtocol.requests) starts=\(FakeService.starts) models=\(ModelTestProtocol.recorded())")
        try check(ok == expectSuccess,"unexpected activation")
        if let issue { try check(result?["issue"]?.contains(issue) == true, "missing expected refusal \(issue)") }
        try check(progress["stage"] as? String == "", "stale progress")
    }

    func run() async throws {
        window.title = "Generated consent test"
        window.isReleasedWhenClosed = false
        window.alphaValue = 0
        window.animationBehavior = .none
        window.isExcludedFromWindowsMenu = true
        window.orderBack(nil)
        defer {
            bridge.reset()
            window.orderOut(nil)
            window.close()
        }
        try check(control("ollamaSetupAvailable") as? Bool == true, "no setup handler")
        try check(!FileManager.default.fileExists(atPath:FakeService.root.path), "not fresh")
        if CommandLine.arguments.dropFirst(2).first == "--interrupt-model" {
            ArchiveProtocol.set("clean")
            ModelTestProtocol.begin("cancel")
            let approval = try await begin("encode interrupts model pull","Allow and continue",true,true)
            approval.performClick(nil)
            try await wait("generated model pull progress") {
                progress["done"] as? Int64 == 47 && progress["total"] as? Int64 == 150
            }
            let saved = FakeService.root.appendingPathComponent("Ollama-0.40.26-darwin.zip")
            let first = try Data(contentsOf:saved)
            try check(first == FakeService.payload && FakeService.active, "archive was not activated")
            log("INTERRUPT model 47 of 150 simulated bytes")
            bridge.mediaChanged(encoding:true,capture:false,changed:false)
            try await finish(false,issue:"cancelled")
            try check(ModelTestProtocol.recorded() == ["tags","pull"],"model request continued")
            try check(!FakeService.active && FakeService.stops == 1,"substitute service was not stopped")
            bridge.mediaChanged(encoding:false,capture:false,changed:false)
            ModelTestProtocol.begin("download")
            let retry = try await begin("model retry using completed archive","Allow and continue",false,true)
            retry.performClick(nil)
            try await finish(true)
            let retained = try Data(contentsOf:saved)
            try check(first == retained && FakeService.starts == 2 && ArchiveProtocol.requests == 1,
                      "binary redownloaded or changed")
            try check(ModelTestProtocol.recorded() == ["tags","pull","tags","show","chat"] && replies == 2,
                      "missing fresh verification")
            log("PASS pending model pull cancelled, completed ZIP retained, fresh consent and retry")
            return
        }
        ModelTestProtocol.begin("download")
        let decline = try await begin("native decline","Cancel",true,true)
        decline.performClick(nil)
        try await finish(false,issue:"cancelled")
        try check(ArchiveProtocol.requests == 0 && FakeService.files.isEmpty, "declining changed storage")
        _ = try await begin("capture during consent","Allow and continue",true,true)
        bridge.mediaChanged(encoding:false,capture:true,changed:false)
        try await finish(false,issue:"cancelled")
        bridge.mediaChanged(encoding:false,capture:false,changed:false)
        try check(ArchiveProtocol.requests == 0 && FakeService.starts == 0, "capture started transfer")

        ArchiveProtocol.set("pause")
        let allow = try await begin("1 MiB transfer cancellation","Allow and continue",true,true)
        allow.performClick(nil)
        try await wait("1 MiB written") {
            progress["done"] as? Int64 == 1_048_576 && progress["total"] as? Int64 == 1_048_578
        }
        try check(FakeService.files.count == 1 && FakeService.files[0].hasPrefix(".download-"), "partial staging missing")
        let partial = try Data(contentsOf:FakeService.root.appendingPathComponent(FakeService.files[0]))
        try check(partial == FakeService.prefix, "partial disk bytes")
        log("STAGED one MiB of 1048578 bytes, pending file only")
        try check(control("ollamaSetupCancel") as? Bool == true, "cancel refused")
        try await finish(false,issue:"cancelled")
        try check(FakeService.files.isEmpty && FakeService.starts == 0 && ModelTestProtocol.recorded().isEmpty,
                  "cancel retained partial file, started service or called model")
        ArchiveProtocol.set("corrupt")
        let malformed = try await begin("bad archive retry","Allow and continue",true,true)
        malformed.performClick(nil)
        try await finish(false,issue:"archive")
        try check(FakeService.files.isEmpty && FakeService.starts == 0, "corrupt candidate promoted")

        ArchiveProtocol.set("clean")
        let retry = try await begin("fresh setup","Allow and continue",true,true)
        retry.performClick(nil)
        try await finish(true)
        let saved = FakeService.root.appendingPathComponent("Ollama-0.40.26-darwin.zip")
        let bytes = try Data(contentsOf:saved)
        try check(FakeService.files.count == 1 && bytes == FakeService.payload, "promoted bytes")
        try check(ModelTestProtocol.recorded() == ["tags","pull","tags","show","chat"],"wrong model path")
        try check(ArchiveProtocol.requests == 3 && FakeService.starts == 1,"wrong number of downloads or starts")
        ModelTestProtocol.begin("ready")
        let reuse = try await begin("reuse","Test model",false,false)
        reuse.performClick(nil)
        try await finish(true)
        try check(ModelTestProtocol.recorded() == ["tags","show","chat"] && ArchiveProtocol.requests == 3,
                  "unprompted additional download")
        bridge.reset()
        try check(!FakeService.active && FakeService.stops == 1, "stop owned service")
        ModelTestProtocol.begin("badAnswer")
        let failed = try await begin("cached bad model answer","Allow and continue",false,true)
        failed.performClick(nil)
        try await finish(false,issue:"failed")
        try check(FakeService.stops == 2 && !FakeService.active && ArchiveProtocol.requests == 3,"bad sample left service active")
        ModelTestProtocol.begin("ready")
        let last = try await begin("cached retry","Allow and continue",false,true)
        last.performClick(nil)
        try await finish(true)
        let receipt = try Data(contentsOf:saved)
        try check(bytes == receipt && FakeService.starts == 3 && ArchiveProtocol.requests == 3 && replies == 8,
                  "stale receipt or duplicate completion")
        log("PASS 8 native sheet cases, 3 controlled transfers, no service or actual model access")
    }
}

@main struct App {
    @MainActor static func main() {
        let app = NSApplication.shared
        _ = app.setActivationPolicy(.accessory)
        Task { @MainActor in
            let host = Host()
            do { try await host.run(); exit(0) }
            catch { host.log("FAIL \(error)"); exit(1) }
        }
        app.run()
    }
}
