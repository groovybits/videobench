// This entry point exists solely in the isolated smoke-test copy.
@MainActor
final class TapeSmoke: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKUIDelegate {
    let app = BenchApp()
    var controller: BenchWindow!
    let args = CommandLine.arguments
    var phase: String { args[1] }
    var paired: Bool { phase.hasSuffix("Pair") }
    var folder: URL { URL(fileURLWithPath:args[2],isDirectory:true) }
    var requested: String?
    var stage = "loading player"
    var prior: Tape.Opened?

    func fail(_ message: String) -> Never {
        fputs("Tape smoke failed (\(phase)) \(message)\n",stderr)
        exit(1)
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            app.server = try StaticServer(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
            try app.server.start()
            if phase.hasPrefix("open") { prior = try Tape.reopen(folder,progress:Progress(totalUnitCount:0)) }
            controller = BenchWindow(server:app.server,owner:app)
            // Keep the entire test offscreen, including picker failures.
            // Native decode can continue while the web view is hidden.
            controller.window?.alphaValue = 0
            controller.window?.ignoresMouseEvents = true
            app.windows.append(controller)
            if let prior { controller.tapes.openAfterLoad(prior) }
            controller.web.uiDelegate = self
            controller.web.configuration.userContentController.add(self,name:"tapeSmoke")
            DispatchQueue.main.asyncAfter(deadline:.now()+40) { self.fail("timeout at " + self.stage) }
            ready()
        } catch { fail(error.localizedDescription) }
    }

    func ready() {
        controller.web.evaluateJavaScript("document.readyState==='complete' && !!window.groovyTape") { value,_ in
            guard value as? Bool == true else {
                DispatchQueue.main.asyncAfter(deadline:.now()+0.05) { self.ready() }
                return
            }
            self.stage = "player ready"
            do {
                let script = try String(contentsOfFile:self.args[3],encoding:.utf8)
                self.controller.web.callAsyncJavaScript(script,arguments:["phase":self.phase],in:nil,in:.page) { response in
                    if case let .failure(error) = response { self.fail(error.localizedDescription) }
                }
            } catch { self.fail(error.localizedDescription) }
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, webView === controller.web else { fail("wrong window") }
        if prior != nil {
            guard controller.tapes.supplyPicker(for: controller,multiple:parameters.allowsMultipleSelection,
                                               completion:completionHandler) else { fail("no tape grant") }
            return
        }
        guard let side = requested, parameters.allowsMultipleSelection == (side == "b") else { fail("wrong picker") }
        requested = nil
        let urls = (side == "a" ? [args[4]] : [args[5],args[6]]).map { URL(fileURLWithPath:$0) }
        controller.capture.authorizePanel(urls)
        completionHandler(urls)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let op = message.body as? String else { fail("invalid command") }
        guard controller.window?.isVisible == false, !NSApp.isActive else { fail("test must run in the background") }
        stage = op
        if op == "a" || op == "b" {
            requested = op
            controller.web.evaluateJavaScript("document.getElementById('\(op)').click()")
            return
        }
        guard op == "compareDone" else { fail(op) }
        controller.tapes.snapshot(controller, pair:paired) { settings, picks in
            self.stage = "snapshot"
            do {
                let counts = settings.run?.tracks.map { $0.preview?.pairs.count ?? 0 }
                    ?? [settings.preview?.pairs.count ?? 0]
                guard counts.count == (self.paired ? 2 : 1), counts.allSatisfy({ $0 > 0 })
                else { self.fail("missing pairs") }
                if let prior = self.prior {
                    if self.paired {
                        let target = URL(fileURLWithPath:self.args[4],isDirectory:true)
                        _ = try Tape.save(settings, files:picks, inside:target,progress:Progress(totalUnitCount:0))
                    } else {
                        let encoder = JSONEncoder()
                        encoder.outputFormatting = .sortedKeys
                        guard try encoder.encode(prior.manifest.settings) == encoder.encode(settings) else {
                            self.fail("reopened comparison did not reproduce the saved times, flags and pairs")
                        }
                    }
                } else {
                    _ = try Tape.save(settings, files:picks, inside:self.folder,progress:Progress(totalUnitCount:0))
                }
                print("PASS \(self.phase) · \(counts) native pairs, cues and sample times")
                self.controller.window?.close()
                self.app.server.stop()
                exit(0)
            } catch { self.fail(error.localizedDescription) }
        }
    }
}
let app = NSApplication.shared
let smoke = MainActor.assumeIsolated { TapeSmoke() }
app.delegate = smoke
app.setActivationPolicy(.accessory)
app.run()
