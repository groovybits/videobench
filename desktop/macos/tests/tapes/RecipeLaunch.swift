// Appended to the scratch copy of main.swift in place of its entry point.
@MainActor
final class RecipeSmoke: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let owner = BenchApp()
    private let args = CommandLine.arguments
    private var folder: URL { URL(fileURLWithPath: args[1], isDirectory: true) }
    private var producer: WKWebView!
    private var controller: BenchWindow!
    private var panels = 0
    private var grants: [String: AnyHashable]?
    private var stage = "starting loopback server"

    private func fail(_ message: String) -> Never {
        fputs("Recipe import regression (\(stage)): \(message)\n", stderr)
        exit(1)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            owner.server = try StaticServer(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
            try owner.server.start()
            stage = "exporting the web recipe"
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            producer = WKWebView(frame: .zero, configuration: config)
            producer.navigationDelegate = self
            producer.load(URLRequest(url: owner.server.mainURL.deletingLastPathComponent()
                .appendingPathComponent("recipe-fixture.html")))
            DispatchQueue.main.asyncAfter(deadline: .now() + 45) { self.fail("timed out") }
        } catch { fail(error.localizedDescription) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === producer else { fail("wrong exporter") }
        do {
            let bytes = try ["A.mp4", "B.mp4"].map {
                try Data(contentsOf: folder.appendingPathComponent($0)).base64EncodedString()
            }
            let export = """
                if (window.webkit?.messageHandlers?.videoBenchCapture) throw Error('Expected a web-only exporter');
                const {exportRecipe} = await import('./tape-recipe.js');
                const [a,b] = bytes.map((data,i) => new File(
                    [Uint8Array.from(atob(data), ch => ch.charCodeAt(0))],
                    ['A.mp4','B.mp4'][i], {type:'video/mp4'}));
                return JSON.stringify(await exportRecipe(
                    {originalFiles:true, decks:'ab', a:'0.125', b:'0.5', span:'1.125'}, {a,b}));
                """
            webView.callAsyncJavaScript(export, arguments: ["bytes": bytes], in: nil, in: .page) { result in
                do {
                    guard let recipe = try result.get() as? String else { self.fail("no recipe JSON") }
                    try recipe.write(to: self.folder.appendingPathComponent("recipe.json"), atomically: true, encoding: .utf8)
                    self.producer = nil
                    self.startImport()
                } catch { self.fail(error.localizedDescription) }
            }
        } catch { fail(error.localizedDescription) }
    }

    private func startImport() {
        stage = "loading the Mac player"
        controller = BenchWindow(server: owner.server, owner: owner)
        controller.window?.alphaValue = 0
        controller.window?.ignoresMouseEvents = true
        owner.windows.append(controller)
        controller.web.uiDelegate = self
        controller.web.configuration.userContentController.add(self, name: "recipeSmoke")
        ready()
    }

    private func ready() {
        controller.web.evaluateJavaScript("document.readyState === 'complete' && !!window.groovyTape") { value, _ in
            guard value as? Bool == true else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.ready() }
                return
            }
            self.stage = "relinking the web recipe"
            do {
                let script = try String(contentsOfFile: self.args[2], encoding: .utf8)
                self.controller.web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                    do {
                        _ = try result.get()
                        guard self.panels == 2, let grants = self.grants,
                              self.controller.capture.tapeFiles?.mapValues(\.identity) == grants
                        else { self.fail("rejected selection altered the native deck grants") }
                        print("PASS web recipe relink, both cue points and playable identities, changed B rejected")
                        self.stage = "saving the Mac recipe"
                        self.finishDownload()
                    } catch { self.fail(error.localizedDescription) }
                }
            } catch { self.fail(error.localizedDescription) }
        }
    }

    private func finishDownload() {
        let destination = folder.appendingPathComponent("returned.json")
        guard FileManager.default.fileExists(atPath: destination.path) else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.finishDownload() }
            return
        }
        owner.server.stop()
        exit(0)
    }

    // Supply the chooser result via the same WebKit callback as the Mac panel.
    // WebKit creates the disk-backed Files and dispatches the real change event.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard webView === controller.web, frame.isMainFrame, frame.request.url == owner.server.mainURL,
              parameters.allowsMultipleSelection, panels < 2,
              controller.window?.isVisible == false, !NSApp.isActive
        else { fail("unexpected picker request") }
        webView.evaluateJavaScript("window.groovyDeckPicker || ''") { marker, error in
            guard error == nil, marker as? String == "tape-relink" else { self.fail("wrong picker marker") }
            let b = self.panels == 0 ? "B.mp4" : "changed/B.mp4"
            let urls = [b, "recipe.json", "A.mp4"].map { self.folder.appendingPathComponent($0) }
            self.panels += 1
            self.controller.capture.authorizePanel(urls, recipe: true)
            completionHandler(urls)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let op = message.body as? String,
              controller.window?.isVisible == false, !NSApp.isActive else { fail("invalid page command") }
        if op == "reject" {
            guard panels == 1 else { fail("wrong number of picker requests") }
            guard let picks = controller.capture.tapeFiles else { fail("native decks unavailable") }
            guard picks.count == 2 else { fail("expected two native decks, got " + picks.keys.sorted().joined()) }
            for (key, name) in [("a", "A.mp4"), ("b", "B.mp4")] {
                let expected = folder.appendingPathComponent(name).resolvingSymlinksInPath().path
                guard let granted = picks[key], granted.current,
                      granted.url.resolvingSymlinksInPath().path == expected
                else { fail("wrong native file on " + key) }
            }
            grants = picks.mapValues(\.identity)
            stage = "rejecting changed B"
        } else if op != "import" || panels != 0 { fail("unexpected page command: " + op) }
        controller.web.evaluateJavaScript("document.getElementById('tape-relink-pick').click()")
    }
}

let app = NSApplication.shared
let smoke = MainActor.assumeIsolated { RecipeSmoke() }
app.delegate = smoke
app.setActivationPolicy(.accessory)
app.run()
