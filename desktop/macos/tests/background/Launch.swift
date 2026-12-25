// The test runner appends this in place of the production entry point.
@MainActor
final class BackgroundSmoke: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKUIDelegate {
    private let owner = BenchApp()
    private var controller: BenchWindow!
    private var requestedSide: String?
    private var phase = CommandLine.arguments.count > 5 ? "excerpt" : "cancel"
    private var orderedOut = false
    private var activeBeforeHide = false
    private let args = CommandLine.arguments

    private func fail(_ text: String) -> Never {
        fputs("Background smoke failed (\(phase)): \(text)\n", stderr)
        exit(1)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            let assets = Bundle.main.resourceURL!.appendingPathComponent("Web")
            owner.server = try StaticServer(root: assets)
            try owner.server.start()
            controller = BenchWindow(server: owner.server, owner: owner)
            controller.web.uiDelegate = self
            owner.windows.append(controller)
            controller.web.configuration.userContentController.add(self, name: "backgroundSmoke")
            DispatchQueue.main.asyncAfter(deadline: .now() + 55) {
                self.fail("Timed out, phase=\(self.phase), visible=\(self.controller.window?.occlusionState.contains(.visible) == true), active=\(self.controller.capture.isActive), hidden=\(self.orderedOut)")
            }
            showForComparison()
        } catch { fail(error.localizedDescription) }
    }

    private func showForComparison() {
        orderedOut = false
        // Order only this test window. Never activate another app, manipulate an
        // existing VideoBench session, or replace a user's currently focused app.
        // Start on the current Space so WebKit sees the page before the test hides it.
        controller.window?.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        controller.window?.level = .floating
        controller.window?.orderFrontRegardless()
        waitForPage()
    }

    private func waitForPage() {
        let ready = """
            !document.hidden && document.readyState === 'complete' &&
            !!document.getElementById('show-tapes') && !document.getElementById('show-tapes').disabled
            """
        controller.web.evaluateJavaScript(ready) { value, _ in
            if value as? Bool == true {
                self.start()
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(40)) { self.waitForPage() }
            }
        }
    }

    private func start() {
        do {
            var clips = [[String: Any]]()
            for (index, path) in args[1...2].enumerated() {
                let url = URL(fileURLWithPath: path)
                clips.append(["start":phase == "excerpt" ? args[5+index] : "0", "name":url.lastPathComponent])
            }
            let script = try String(contentsOfFile: args[4], encoding: .utf8)
            controller.web.callAsyncJavaScript(script, arguments: ["clips": clips, "phase": phase],
                                               in: nil, in: .page) { result in
                if case .failure(let error) = result { self.fail("\(error)") }
            }
            if phase != "source" { waitForActivity() }
        } catch { fail(error.localizedDescription) }
    }

    private func waitForActivity() {
        if controller.capture.isActive {
            activeBeforeHide = NSApp.isActive
            orderedOut = true
            controller.window?.orderOut(nil)
            // No JS polling, which could keep an otherwise suspended page alive.
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(2)) { self.waitForActivity() }
    }

    // Substitute only the dialog. WebKit must construct an actual
    // disk-backed File, including its own modification-time precision.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, let side = requestedSide, webView === controller.web,
              parameters.allowsMultipleSelection == (side == "b") else { fail("Unexpected input") }
        requestedSide = nil
        var urls = [URL(fileURLWithPath: args[side == "a" ? 1 : 2])]
        if side == "b" && phase == "compare" {
            urls.append(urls[0].deletingLastPathComponent().appendingPathComponent("variant.mp4"))
        }
        controller.capture.authorizePanel(urls)
        completionHandler(urls)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
              owner.server.contains(url), let payload = message.body as? [String: Any]
        else { fail("Unexpected page message") }
        if let side = payload["pick"] as? String, ["a","b"].contains(side) {
            requestedSide = side
            controller.web.evaluateJavaScript("document.getElementById('\(side)').click()")
            return
        }
        if let error = payload["error"] as? String { fail(error) }
        if phase == "source", payload["started"] as? Bool == true, !orderedOut {
            activeBeforeHide = NSApp.isActive
            orderedOut = true
            controller.window?.orderOut(nil)
            return
        }
        if phase == "source", orderedOut, payload["resume"] as? Bool == true,
           controller.window?.isVisible == false, payload["hidden"] as? Bool == true {
            controller.window?.orderFrontRegardless()
            return
        }
        if phase == "source", orderedOut, payload["resumed"] as? Bool == true,
           controller.window?.isVisible == true, payload["hidden"] as? Bool == false {
            print("PASS: hidden transport advanced, both video clocks resumed in sync")
            controller.window?.close()
            owner.server.stop()
            exit(0)
        }
        guard orderedOut, controller.window?.isVisible == false, payload["hidden"] as? Bool == true,
              payload["phase"] as? String == phase else { fail("Not hidden during comparison") }
        finishWhenIdle(payload, attempts: 100)
    }

    private func finishWhenIdle(_ payload: [String: Any], attempts: Int) {
        if controller.capture.isActive {
            guard attempts > 0 else { fail("Native activity still held after completion") }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(10)) {
                self.finishWhenIdle(payload, attempts: attempts - 1)
            }
            return
        }
        print("Test app frontmost before hiding: \(activeBeforeHide), at completion: \(NSApp.isActive)")
        if phase == "cancel" {
            print("PASS: cancel while hidden, no partial result, activity released")
            phase = "compare"
            showForComparison()
            return
        }
        guard let csv = payload["csv"] as? String else { fail("Missing CSV") }
        let report = phase == "warm" ? args[3] + ".warm" : args[3]
        do { try csv.write(toFile: report, atomically: true, encoding: .utf8) }
        catch { fail(error.localizedDescription) }
        if phase == "excerpt" {
            print("PASS: hidden native excerpts, activity released")
            controller.window?.close()
            owner.server.stop()
            exit(0)
        }
        print("PASS: full comparison and CSV while hidden, 32 pairs, activity released")
        print("PASS: matched playback progressed while hidden")
        if phase == "warm" { print("PASS: A reused, new B from native multi-selection") }
        phase = phase == "compare" ? "warm" : "source"
        showForComparison()
    }
}

let app = NSApplication.shared
let smoke = MainActor.assumeIsolated { BackgroundSmoke() }
app.delegate = smoke
app.setActivationPolicy(.accessory)
app.run()
