import AppKit
import Combine
import SwiftUI
import WebKit
import UniformTypeIdentifiers
import Darwin

// DOWNLOAD PUBLICATION START
func publishCompletedDownload(_ source: URL, to destination: URL) throws {
    func failure(_ operation: String) -> NSError {
        NSError(domain: NSPOSIXErrorDomain, code: Int(errno), userInfo: [NSLocalizedDescriptionKey: "\(operation): \(String(cString: strerror(errno)))"])
    }
    let dir = open(destination.deletingLastPathComponent().path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW)
    guard dir >= 0 else { throw failure("Open destination directory") }
    defer { close(dir) }
    let name = destination.lastPathComponent
    var original = stat()
    let exists = fstatat(dir, name, &original, AT_SYMLINK_NOFOLLOW) == 0
    if !exists && errno != ENOENT { throw failure("Inspect destination") }
    if exists && (original.st_mode & S_IFMT) != S_IFREG {
        throw NSError(domain: NSPOSIXErrorDomain, code: Int(EEXIST), userInfo: [NSLocalizedDescriptionKey: "Destination is not a regular file."])
    }
    let input = open(source.path, O_RDONLY | O_NOFOLLOW)
    guard input >= 0 else { throw failure("Open completed download") }
    defer { close(input) }
    let staging = ".videobench-" + UUID().uuidString
    let output = openat(dir, staging, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard output >= 0 else { throw failure("Create staging file") }
    var removeStaging = true
    defer { if removeStaging { _ = unlinkat(dir, staging, 0) } }
    do {
        var buffer = [UInt8](repeating: 0, count: 256 * 1024)
        while true {
            let count = read(input, &buffer, buffer.count)
            if count < 0 { if errno == EINTR { continue }; throw failure("Read download") }
            if count == 0 { break }
            var written = 0
            while written < count {
                let n = buffer.withUnsafeBytes { write(output, $0.baseAddress!.advanced(by: written), count - written) }
                if n < 0 { if errno == EINTR { continue }; throw failure("Write staging file") }
                if n == 0 { errno = EIO; throw failure("Write staging file") }
                written += n
            }
        }
        guard fsync(output) == 0 else { throw failure("Flush staging file") }
    } catch { close(output); throw error }
    guard close(output) == 0 else { throw failure("Close staging file") }
    if !exists {
        guard renameatx_np(dir, staging, dir, name, UInt32(RENAME_EXCL)) == 0 else { throw failure("Publish download") }
        removeStaging = false
        return
    }
    // Swap keeps the previous file available until its identity is checked.
    guard renameatx_np(dir, staging, dir, name, UInt32(RENAME_SWAP)) == 0 else { throw failure("Replace destination") }
    var replaced = stat()
    if fstatat(dir, staging, &replaced, AT_SYMLINK_NOFOLLOW) != 0 ||
        (replaced.st_mode & S_IFMT) != S_IFREG || replaced.st_dev != original.st_dev || replaced.st_ino != original.st_ino {
        if renameatx_np(dir, staging, dir, name, UInt32(RENAME_SWAP)) != 0 {
            removeStaging = false
            throw failure("Restore changed destination; previous item retained as \(staging)")
        }
        throw NSError(domain: NSPOSIXErrorDomain, code: Int(EBUSY), userInfo: [NSLocalizedDescriptionKey: "Destination changed while saving."])
    }
}
// DOWNLOAD PUBLICATION END

final class PrintMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: BenchWindow?
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let target, let url = message.frameInfo.request.url,
              target.server.contains(url) else { return }
        target.printReport()
    }
}

final class BenchWindow: NSWindowController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, NSWindowDelegate {
    let server: StaticServer
    let web: WKWebView
    let capture = CaptureBridge()
    let ollamaSetup = OllamaSetupBridge()
    private let externalReview = ExternalReview()
    fileprivate var candle: CandleBridge?
    private var tunerActivity: AnyCancellable?
    let tapes = TapeController()
    let live = LiveInput(side: "a")
    let liveB = LiveInput(side: "b")
    let recording = LiveRecording()
    private(set) var tuner: NSPanel?
    private var openingTuner = false
    var isLive: Bool { tuner != nil }
    weak var appDelegate: BenchApp?
    private var downloads = [ObjectIdentifier: (URL, URL)]()
    private var activeDownloads = [ObjectIdentifier: WKDownload]()
    private let isPlayerWindow: Bool
    private var isClosing = false
    private var deliverySelection: DeliverySelection?
    private var pickerGeneration = UUID()
    func forgetDelivery() {
        deliverySelection = nil
        pickerGeneration = UUID()
    }
    init(server: StaticServer, owner: BenchApp, tools: Bool = false) {
        self.server = server; self.appDelegate = owner
        isPlayerWindow = !tools
        let configuration = WKWebViewConfiguration()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.allowsAirPlayForMediaPlayback = false
        configuration.preferences.isElementFullscreenEnabled = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.userContentController.addUserScript(WKUserScript(source: "window.print = function() { window.webkit.messageHandlers.printReport.postMessage(null); };", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if !tools {
            configuration.preferences.inactiveSchedulingPolicy = .none
            configuration.userContentController.addScriptMessageHandler(externalReview, contentWorld: .page, name: "externalReview")
            configuration.userContentController.addScriptMessageHandler(capture, contentWorld: .page, name: "videoBenchCapture")
        }
        web = WKWebView(frame: .zero, configuration: configuration)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 940), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Perception Studio"
        window.title = tools ? appName + " Tools" : appName
        window.minSize = NSSize(width: 840, height: 560)
        window.contentView = web
        window.isReleasedWhenClosed = false
        window.collectionBehavior = [.fullScreenPrimary]
        window.tabbingMode = .disallowed
        super.init(window: window)
        capture.owner = self
        externalReview.owner = self
        if !tools, server.contains(server.mainURL),
           FileManager.default.isExecutableFile(atPath: CandleHost.bundledRunner.path) {
            let bridge = CandleBridge(player: server.mainURL, host: CandleHost())
            bridge.web = web
            candle = bridge
            web.configuration.userContentController.addScriptMessageHandler(
                bridge, contentWorld: .page, name: CandleBridge.name)
        }
        if !tools {
            capture.onMediaChange = { [weak self] encoding, capture, changed in
                self?.candle?.mediaChanged(encoding: encoding, capture: capture, changed: changed)
                self?.ollamaSetup.mediaChanged(encoding: encoding, capture: capture, changed: changed)
            }
            tunerActivity = live.$running.combineLatest(liveB.$running).sink { [weak self] a, b in
                self?.capture.tunerChanged(a || b)
            }
        }
        window.delegate = self
        if !tools { live.owner = self; liveB.owner = self }
        let printHandler = PrintMessageHandler(); printHandler.target = self
        configuration.userContentController.add(printHandler, name: "printReport")
        web.navigationDelegate = self; web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.underPageBackgroundColor = NSColor(calibratedRed: 0.047, green: 0.071, blue: 0.09, alpha: 1)
        window.backgroundColor = NSColor(calibratedRed: 0.047, green: 0.071, blue: 0.09, alpha: 1)
        let frameName = tools ? "VideoBenchToolsFrame" : "VideoBenchMainFrame"
        if !window.setFrameUsingName(frameName) { window.center() }
        window.setFrameAutosaveName(frameName)
        web.load(URLRequest(url: tools ? server.baseURL.appendingPathComponent("lab/videobench/tools.html") : server.mainURL))
    }
    required init?(coder: NSCoder) { fatalError("Not used") }
    func openTuner(side: String = "a", reply: @escaping (Bool) -> Void = { _ in }) {
        guard let window, live.owner === self, !isLive, !isClosing, !openingTuner,
              side == "a" || side == "b", window.attachedSheet == nil else { reply(false); return }
        // Pause file playback and retain the file view, decks and results.
        // Leave any in-flight measurement or modal alone.
        openingTuner = true
        let ready = """
            (() => {
                if (!window.groovyTape || document.querySelector('dialog[open]') ||
                    document.getElementById('a')?.disabled) return false;
                document.querySelector('#play[aria-pressed="true"]')?.click();
                return true;
            })()
            """
        web.evaluateJavaScript(ready) { [weak self] value, _ in
            guard let self, !self.isClosing, let window = self.window else { reply(false); return }
            self.openingTuner = false
            guard value as? Bool == true, self.capture.canSwitchToLive,
                  window.attachedSheet == nil, self.server.localPath(self.web.url ?? self.server.baseURL) == "lab/videobench/index.html" else {
                if window.attachedSheet == nil {
                    let alert = NSAlert()
                    alert.messageText = "Finish the file task or close its dialog before opening the tuner."
                    alert.beginSheetModal(for: window)
                }
                reply(false)
                return
            }
            let size = NSSize(width: min(960, self.web.bounds.width), height: min(800, self.web.bounds.height))
            let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled],
                                backing: .buffered, defer: false)
            panel.title = "Live tuner"
            let view = NSHostingView(rootView: TunerPanel(a: self.live, b: self.liveB, active: side))
            view.sizingOptions = []
            panel.contentView = view
            self.tuner = panel
            window.beginSheet(panel) { [weak self] response in
                guard let self else { return }
                self.tuner = nil
                guard !self.isClosing else { return }
                self.window?.makeFirstResponder(self.web)
                self.live.publishStatus()
                self.liveB.publishStatus()
                if response == .OK { self.recording.loaded(self) }
            }
            reply(true)
        }
    }

    func closeTuner(load: Bool = false) {
        guard let window, let tuner, tuner.attachedSheet == nil else { return }
        window.endSheet(tuner, returnCode: load ? .OK : .cancel)
    }

    func windowWillClose(_ notification: Notification) {
        isClosing = true
        forgetDelivery()
        live.clear()
        liveB.clear()
        recording.clear()
        tapes.cancel()
        externalReview.cancel()
        candle?.reset()
        capture.reset()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "externalReview", contentWorld: .page)
        web.configuration.userContentController.removeScriptMessageHandler(forName: "videoBenchCapture", contentWorld: .page)
        web.configuration.userContentController.removeScriptMessageHandler(forName: CandleBridge.name, contentWorld: .page)
        tunerActivity = nil
        web.stopLoading()
        cancelDownloads()
        appDelegate?.windows.removeAll { $0 === self }
    }
    func cancelDownloads() {
        for (identifier, download) in activeDownloads {
            let temporary = downloads[identifier]?.1
            download.cancel { _ in
                if let temporary { try? FileManager.default.removeItem(at: temporary.deletingLastPathComponent()) }
            }
        }
        activeDownloads.removeAll()
        downloads.removeAll()
    }
    private func external(_ url: URL) {
        guard ["https", "http", "mailto"].contains(url.scheme ?? "") else { return }
        NSWorkspace.shared.open(url)
    }
    private func remoteForLocal(_ url: URL) -> URL? {
        guard let path = server.localPath(url), path.hasPrefix("lab/") else { return nil }
        var components = URLComponents(string: "https://ensomnia.net/" + path)
        components?.fragment = url.fragment
        return components?.url
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload, (server.contains(url) || url.scheme == "blob") {
            decisionHandler(.download); return
        }
        if server.contains(url) { decisionHandler(.allow); return }
        if action.navigationType == .linkActivated {
            if let remote = remoteForLocal(url) { external(remote) }
            else if server.localPath(url) == nil { external(url) }
        }
        decisionHandler(.cancel)
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if server.contains(url) {
            let controller = appDelegate?.makeWindow(tools: url.path.hasSuffix("tools.html"))
            controller?.web.load(URLRequest(url: url))
        } else if let remote = remoteForLocal(url) { external(remote) }
        else { external(url) }
        return nil
    }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard isPlayerWindow, !isClosing, !isLive, !openingTuner,
              let window, window.attachedSheet == nil, web.window === window,
              webView === web, frame.webView === web else { decisionHandler(.deny); return }
        let source = frame.securityOrigin
        decisionHandler(MediaCapturePermission.decision(
            type: type, mainFrame: frame.isMainFrame,
            origin: (origin.protocol, origin.host, origin.port),
            frameOrigin: (source.protocol, source.host, source.port),
            frameURL: frame.request.url, pageURL: web.url, playerURL: server.mainURL))
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard !isClosing, !isLive, webView === web, frame.isMainFrame, let url = frame.request.url,
              server.contains(url), let window else { completionHandler(nil); return }
        if recording.supplyPicker(for:self, multiple:parameters.allowsMultipleSelection, completion:completionHandler) { return }
        if tapes.supplyPicker(for:self, multiple:parameters.allowsMultipleSelection, completion:completionHandler) { return }
        let multiple = parameters.allowsMultipleSelection
        guard isPlayerWindow, server.localPath(url) == "lab/videobench/index.html" else {
            presentPicker(in: window, multiple: multiple, marker: nil, completionHandler: completionHandler)
            return
        }
        // WebKit does not identify the input in WKOpenPanelParameters. Read
        // the marker once, before displaying UI or reusing any delivery grant.
        let generation = pickerGeneration
        let origin = frame.securityOrigin
        guard frame.webView === web, origin.protocol == "http", origin.host == "127.0.0.1",
              origin.port == server.mainURL.port else { completionHandler(nil); return }
        webView.evaluateJavaScript("window.groovyDeckPicker || ''") { [weak self] value, error in
            guard let self, !self.isClosing, !self.isLive, generation == self.pickerGeneration,
                  let current = webView.url, self.server.localPath(current) == "lab/videobench/index.html",
                  error == nil, let marker = value as? String else { completionHandler(nil); return }
            #if VB_LIBAV_CHECK
            if marker.hasPrefix("delivery-handoff-") {
                guard !multiple, let url = self.capture.takeDeliveryHandoff(marker) else {
                    completionHandler(nil)
                    return
                }
                completionHandler([url])
                return
            }
            #endif
            if marker.hasPrefix("saved-b-") {
                // A stale or malformed marker must never fall back to a picker.
                guard !multiple, let url = self.capture.savedPlayback(marker) else {
                    self.rejectPicker("The saved file changed or is unavailable. Check the delivery folder, then choose the file again on B.", in: window, completionHandler)
                    return
                }
                completionHandler([url])
                return
            }
            if marker == "delivery-files" {
                self.forgetDelivery()
                guard multiple else { completionHandler(nil); return }
            } else if marker.hasPrefix("delivery-") {
                guard let pick = self.deliverySelection?.stream(for: marker, multiple: multiple) else {
                    self.rejectPicker("Reopen the delivery in TapeDeck to check the files again.", in: window, completionHandler)
                    return
                }
                // Pass through the original single-file grant so the worker
                // checks its identity again instead of granting a new path.
                self.capture.importTransport([pick.url], in: window, demo: pick, completion: completionHandler)
                return
            }
            self.presentPicker(in: window, multiple: multiple, marker: marker, completionHandler: completionHandler)
        }
    }
    private func rejectPicker(_ reason: String, in window: NSWindow, _ completion: @escaping ([URL]?) -> Void) {
        let alert = NSAlert()
        alert.messageText = reason
        alert.beginSheetModal(for: window) { _ in completion(nil) }
    }
    private func presentPicker(in window: NSWindow, multiple: Bool, marker: String?, completionHandler: @escaping ([URL]?) -> Void) {
        let generation = pickerGeneration
        let delivery = marker == "delivery-files"
        let recipe = marker == "tape-relink" && multiple
        let panel = NSOpenPanel()
        panel.title = delivery ? "Choose receipt.json and the delivered TS files" :
            (recipe ? "Choose the recipe and its original recordings" :
                (multiple ? "Choose video clips" : "Choose a video clip or JSON report"))
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = multiple
        if delivery { panel.resolvesAliases = false }
        panel.beginSheetModal(for: window) { [weak self] result in
            guard result == .OK, let self, !self.isClosing, !self.isLive, generation == self.pickerGeneration,
                  let current = self.web.url, self.server.contains(current),
                  marker == nil || self.server.localPath(current) == "lab/videobench/index.html"
            else { completionHandler(nil); return }
            let urls = panel.urls
            if recipe {
                // The recipe parser accepts at most 67 recordings and one JSON.
                guard urls.count <= 68 else {
                    self.rejectPicker("Choose up to 67 original recordings and one recipe JSON.", in: window, completionHandler)
                    return
                }
                self.capture.authorizePanel(urls, recipe: true)
                completionHandler(urls)
                return
            }
            if delivery {
                guard let selection = DeliverySelection(urls) else {
                    self.rejectPicker("Select receipt.json and one to six TS files named VB01.ts through VB06.ts.", in: window, completionHandler)
                    return
                }
                self.deliverySelection = selection
                completionHandler(urls)
                return
            }
            guard urls.count <= 6 else {
                self.rejectPicker("Choose up to six local encodes at a time.", in: window, completionHandler)
                return
            }
            if let marker,
               urls.contains(where: { $0.pathExtension.lowercased() == "ts" ||
                   ($0.pathExtension.lowercased() == "mp4" && Pick($0).map(PlaybackCopy.isCandidate) == true) }) {
                // Only A/B need a playable copy. Streams reads the original TS.
                if marker == (multiple ? "b" : "a") {
                    self.capture.importTransport(urls, in: window, completion: completionHandler)
                } else {
                    completionHandler(urls)
                }
                return
            }
            self.capture.authorizePanel(urls)
            completionHandler(urls)
        }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert(); alert.messageText = "Perception Studio"; alert.informativeText = message
        if let window { alert.beginSheetModal(for: window) { _ in completionHandler() } }
        else { completionHandler() }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert(); alert.messageText = "Perception Studio"; alert.informativeText = message
        alert.addButton(withTitle: "Continue"); alert.addButton(withTitle: "Cancel")
        if let window { alert.beginSheetModal(for: window) { result in completionHandler(result == .alertFirstButtonReturn) } }
        else { completionHandler(false) }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { activeDownloads[ObjectIdentifier(download)] = download; download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { activeDownloads[ObjectIdentifier(download)] = download; download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let window else { completionHandler(nil); return }
        let panel = NSSavePanel()
        panel.title = "Save Perception Studio file"
        panel.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let final = panel.url else { completionHandler(nil); return }
            do {
                let temp = FileManager.default.temporaryDirectory.appendingPathComponent("Perception Studio-" + UUID().uuidString, isDirectory: true)
                try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
                let file = temp.appendingPathComponent("download")
                self.downloads[ObjectIdentifier(download)] = (final, file)
                completionHandler(file)
            } catch { self.showError(error); completionHandler(nil) }
        }
    }
    func downloadDidFinish(_ download: WKDownload) {
        activeDownloads.removeValue(forKey: ObjectIdentifier(download))
        guard let (destination, temporary) = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            do {
                try publishCompletedDownload(temporary, to: destination)
                try? FileManager.default.removeItem(at: temporary.deletingLastPathComponent())
            } catch {
                let message = "\(error.localizedDescription)\nCompleted download retained at: \(temporary.path)"
                DispatchQueue.main.async {
                    self?.showError(NSError(domain: "DownloadPublication", code: 1,
                                            userInfo: [NSLocalizedDescriptionKey: message]))
                }
            }
        }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        activeDownloads.removeValue(forKey: ObjectIdentifier(download))
        if let (_, temporary) = downloads.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: temporary.deletingLastPathComponent()) }
        if (error as NSError).code != NSURLErrorCancelled { showError(error) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        showError(error)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if live.running { live.publishStatus() }
        if liveB.running { liveB.publishStatus() }
        tapes.loaded(self)
        recording.loaded(self)
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        forgetDelivery()
        tapes.navigating()
        externalReview.cancel()
        candle?.reset()
        capture.reset()
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        forgetDelivery()
        tapes.cancel()
        externalReview.cancel()
        candle?.reset()
        capture.reset()
        let alert = NSAlert(); alert.messageText = "Perception Studio needs to reload"
        alert.informativeText = "The video workspace stopped. Reload it, then choose your clips again."
        alert.addButton(withTitle: "Reload"); alert.addButton(withTitle: "Cancel")
        if let window { alert.beginSheetModal(for: window) { if $0 == .alertFirstButtonReturn { webView.reload() } } }
    }
    func printReport() {
        guard let window else { return }
        let operation = web.printOperation(with: NSPrintInfo.shared)
        operation.showsPrintPanel = true
        operation.showsProgressPanel = true
        operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }
    func showError(_ error: Error) {
        guard !isClosing else { return }
        let alert = NSAlert(); alert.messageText = "Perception Studio"; alert.informativeText = error.localizedDescription
        if let window { alert.beginSheetModal(for: window) { _ in } }
    }
}

final class BenchApp: NSObject, NSApplicationDelegate {
    var server: StaticServer!
    var windows = [BenchWindow]()
    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            server = try StaticServer(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
            try server.start()
            buildMenus()
            _ = makeWindow()
        } catch {
            let alert = NSAlert(); alert.messageText = "Perception Studio could not start"; alert.informativeText = error.localizedDescription
            alert.runModal(); NSApp.terminate(nil)
        }
    }
    @discardableResult func makeWindow(tools: Bool = false) -> BenchWindow {
        let controller = BenchWindow(server: server, owner: self, tools: tools)
        windows.append(controller); controller.showWindow(nil)
        return controller
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { _ = makeWindow() }; return true
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        windows.forEach { $0.candle?.reset(); $0.live.clear(); $0.liveB.clear(); $0.recording.clear(); $0.tapes.cancel(); $0.capture.reset(); $0.cancelDownloads() }
        TapeController.drainOnQuit()
        server?.stop()
        VMAFJob.drainOnQuit()
        CameraTake.drainOnQuit()
    }
    @MainActor private lazy var experiments = ExperimentController()
    @MainActor @objc func runExperiment() {
        guard let active = current, let window = active.window else { return }
        experiments.start(window: window, reference: active.capture.experimentMaster)
    }
    @MainActor @objc func repeatExperiment() {
        guard let active = current, let window = active.window else { return }
        experiments.start(window: window, reference: active.capture.experimentMaster, repeating: true)
    }
    private var activeBench: BenchWindow? {
        windows.first { $0.window === NSApp.keyWindow || $0.window === NSApp.keyWindow?.sheetParent } ?? windows.first
    }
    private var current: BenchWindow? {
        guard let activeBench, !activeBench.isLive else { return nil }
        return activeBench
    }
    @objc func showLiveInput() { activeBench?.openTuner() }
    @MainActor @objc func stopTuners() {
        guard let activeBench else { return }
        for input in [activeBench.live, activeBench.liveB] where input.running {
            if input.monitoring { input.stop() } else { input.cancel() }
        }
    }
    @objc func showFileInput() { activeBench?.closeTuner() }
    @objc func newComparison() { _ = makeWindow() }
    @objc func showTools() { _ = makeWindow(tools: true) }
    @objc func chooseReference() { current?.web.evaluateJavaScript("document.getElementById('a')?.click()") }
    @objc func chooseCandidate() { current?.web.evaluateJavaScript("document.getElementById('b')?.click()") }
    @MainActor @objc func prepareCameraCopy() { if let current { current.tapes.prepareCameraCopy(current) } }
    @MainActor @objc func saveTape() { if let current { current.tapes.save(current) } }
    @MainActor @objc func openTape() { if let current { current.tapes.open(current) } }
    private var recentTapes = RecentTapes()
    private var recentMenu: NSMenu?

    // Only the native application main menu owns the history. Hidden test
    // windows and the web content have no access to the preferences key.
    @MainActor @discardableResult func rememberTape(_ manifest: Pick, labels: [String]) -> Bool {
        guard recentMenu != nil else { return false }
        recentTapes.record(manifest: manifest, labels: labels)
        guard let data = recentTapes.data,
              recentTapes.entries.first?.path == manifest.url.deletingLastPathComponent().path else { return false }
        UserDefaults.standard.set(data, forKey: RecentTapes.key)
        updateRecentMenu()
        return true
    }
    @MainActor @objc private func clearRecentTapes() {
        recentTapes.clear()
        UserDefaults.standard.removeObject(forKey: RecentTapes.key)
        updateRecentMenu()
    }
    @MainActor @objc private func reopenRecent(_ sender: NSMenuItem) {
        guard let entry = sender.representedObject as? RecentTapes.Entry,
              recentTapes.entries.contains(entry), let current else { return }
        current.tapes.openRecent(entry, in:current)
    }
    @MainActor @objc private func revealRecent(_ sender: NSMenuItem) {
        guard let entry = sender.representedObject as? RecentTapes.Entry,
              recentTapes.entries.contains(entry), let current else { return }
        DispatchQueue.global(qos:.userInitiated).async {
            let folder = try? entry.checkedFolder()
            DispatchQueue.main.async {
                guard let folder else { current.showError(RecentTapes.Unavailable()); return }
                NSWorkspace.shared.activateFileViewerSelecting([folder])
            }
        }
    }
    @MainActor private func updateRecentMenu() {
        guard let menu = recentMenu else { return }
        menu.removeAllItems()
        if recentTapes.entries.isEmpty {
            menu.addItem(withTitle:"No recent tapes", action:nil, keyEquivalent:"").isEnabled = false
        }
        for entry in recentTapes.entries {
            let date = entry.date.formatted(date:.abbreviated,time:.standard)
            let row = menu.addItem(withTitle:date+"  ·  "+entry.title, action:nil, keyEquivalent:"")
            row.toolTip = entry.path
            let actions = NSMenu()
            for (title,selector) in [("Reopen", #selector(reopenRecent(_:))),
                                     ("Show in Finder", #selector(revealRecent(_:)))] {
                let item = actions.addItem(withTitle:title, action:selector, keyEquivalent:"")
                item.target = self
                item.representedObject = entry
            }
            row.submenu = actions
        }
        menu.addItem(.separator())
        menu.addItem(withTitle:"Open Local Tape…", action:#selector(openTape), keyEquivalent:"").target = self
        if !recentTapes.entries.isEmpty {
            menu.addItem(withTitle:"Clear Recent List", action:#selector(clearRecentTapes), keyEquivalent:"").target = self
        }
    }
    @objc func exportReport() { current?.web.evaluateJavaScript("document.getElementById('download')?.click()") }
    @objc func printReport() { current?.printReport() }
    @objc func resetZoom() { current?.web.pageZoom = 1 }
    @objc func zoomIn() { if let web = current?.web { web.pageZoom = min(2, web.pageZoom + 0.1) } }
    @objc func zoomOut() { if let web = current?.web { web.pageZoom = max(0.6, web.pageZoom - 0.1) } }
    @MainActor func buildMenus() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let sub = NSMenu(title: title); item.submenu = sub; main.addItem(item); return sub
        }
        func item(_ target: NSMenu, _ title: String, _ action: Selector?, _ key: String = "", _ owner: AnyObject? = nil) {
            let row = NSMenuItem(title: title, action: action, keyEquivalent: key); row.target = owner; target.addItem(row)
        }
        let app = menu("Perception Studio")
        item(app, "About Perception Studio", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        app.addItem(.separator()); item(app, "Hide Perception Studio", #selector(NSApplication.hide(_:)), "h")
        item(app, "Show All", #selector(NSApplication.unhideAllApplications(_:)))
        app.addItem(.separator()); item(app, "Quit Perception Studio", #selector(NSApplication.terminate(_:)), "q")
        let file = menu("File")
        item(file, "New Comparison", #selector(newComparison), "n", self)
        item(file, "Live Tuner…", #selector(showLiveInput), "l", self)
        item(file, "Stop Both Tuners", #selector(stopTuners), "", self)
        item(file, "Back to Decks", #selector(showFileInput), "L", self)
        item(file, "Choose Reference Clip…", #selector(chooseReference), "o", self)
        item(file, "Choose Encodes…", #selector(chooseCandidate), "O", self)
        item(file, "Prepare Camera Copy from A…", #selector(prepareCameraCopy), "", self)
        file.addItem(.separator())
        item(file, "Save Local Tape…", #selector(saveTape), "", self)
        item(file, "Open Local Tape…", #selector(openTape), "", self)
        recentMenu = NSMenu(title:"Recent Local Tapes")
        file.addItem(withTitle:"Recent Local Tapes", action:nil, keyEquivalent:"").submenu = recentMenu
        recentTapes = RecentTapes(data:UserDefaults.standard.data(forKey: RecentTapes.key))
        updateRecentMenu()
        file.addItem(.separator())
        item(file, "New Encoding Experiment…", #selector(runExperiment), "e", self)
        item(file, "Repeat Encoding Experiment…", #selector(repeatExperiment), "", self)
        item(file, "Export Comparison Report…", #selector(exportReport), "s", self)
        item(file, "Print Report…", #selector(printReport), "p", self)
        file.addItem(.separator()); item(file, "Close Window", #selector(NSWindow.performClose(_:)), "w")
        let edit = menu("Edit")
        for (title, action, shortcut) in [("Undo", "undo:", "z"), ("Redo", "redo:", "Z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] { item(edit, title, Selector(action), shortcut) }
        let view = menu("View")
        item(view, "Actual Size", #selector(resetZoom), "0", self)
        item(view, "Zoom In", #selector(zoomIn), "+", self); item(view, "Zoom Out", #selector(zoomOut), "-", self)
        let window = menu("Window"); NSApp.windowsMenu = window
        item(window, "Minimize", #selector(NSWindow.performMiniaturize(_:)), "m")
        item(window, "Zoom", #selector(NSWindow.performZoom(_:)))
        let help = menu("Help"); item(help, "Perception Studio Tools & Setup", #selector(showTools), "", self)
        NSApp.mainMenu = main
    }
}

func selfTest() throws {
    let server = try StaticServer(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
    let headers = ["host": "127.0.0.1:0"]
    let base = "/\(server.token)/lab/videobench/"
    func expect(_ condition: @autoclosure () -> Bool, _ name: String) throws {
        if !condition() { throw NSError(domain: "Perception Studio test", code: 1, userInfo: [NSLocalizedDescriptionKey: name]) }
    }
    for key in ["NSCameraUsageDescription", "NSMicrophoneUsageDescription"] {
        let purpose = Bundle.main.object(forInfoDictionaryKey: key) as? String
        try expect(purpose?.isEmpty == false, key)
    }
    try expect(server.reply(method: "GET", target: base + "index.html", headers: headers).status == 200, "HTML")
    let wasm = server.reply(method: "GET", target: base + "engine/framealign.wasm", headers: headers)
    try expect(wasm.body.starts(with: [0, 97, 115, 109]) && wasm.headers["Content-Type"] == "application/wasm", "WASM magic and MIME")
    try expect(server.reply(method: "GET", target: base + "engine/worker.js", headers: headers).status == 200, "Worker")
    try expect(server.reply(method: "GET", target: base + "../workshop-small.webp", headers: headers).status == 404, "Traversal")
    try expect(server.reply(method: "GET", target: base + "%2e%2e/%2e%2e/etc/passwd", headers: headers).status == 404, "Encoded traversal")
    try expect(server.reply(method: "GET", target: "/lab/videobench/index.html", headers: headers).status == 404, "Capability")
    try expect(server.reply(method: "GET", target: base + "index.html", headers: ["host":"attacker.invalid"]).status == 403, "Host")
    try expect(server.reply(method: "GET", target: base + "index.html", headers: ["host":"127.0.0.1:0", "origin":"https://attacker.invalid"]).status == 403, "Origin")
    try expect(server.reply(method: "POST", target: base + "index.html", headers: headers).status == 405, "No mutation")
    let range = server.reply(method: "GET", target: base + "engine/framealign.wasm", headers: ["host":"127.0.0.1:0", "range":"bytes=0-3"])
    try expect(range.status == 206 && range.body == Data([0, 97, 115, 109]), "Range")
    try expect(server.reply(method: "GET", target: base + "lab-card.webp", headers: headers).status == 200, "Demo test card")
    try expect(server.demoModule("../index") == nil, "Demo allowlist")
    try expect(server.demoModule("damaged") == nil, "Unlisted demo module")
    let pairedSignals = [
        "lineart", "shadows", "crawl", "avocets", "river",
        "express", "lanterns", "orbit", "pulse", "nightdrive", "estuary",
        "hardcuts", "cutburst", "dissolve", "dipblack", "spotlight",
        "pillar", "letterbox", "chroma", "highlights", "finegrid",
        "pan", "beacon", "audiosides", "dropout", "levelstep"
    ]
    for kind in ["master", "compressed", "gap", "sync", "scale", "spts", "mpts"] + pairedSignals {
        let ts = DemoReel.isBroadcast(kind)
        let clips = try DemoReel.load(kind, from: server, single: ts)
        try expect(clips.count == (kind == "master" || ts ? 1 : 2), "Demo deck count")
        if ts {
            try expect(clips[0].0.url.pathExtension == "ts", "Broadcast demo format")
            try expect((try? DemoReel.load(kind, from: server)) == nil, "No paired broadcast grant")
        }
        if pairedSignals.contains(kind) {
            let master = kind + "-master"
            try expect((try? DemoReel.load(master, from: server)) == nil, "No pair for \(master)")
            for (index, id) in [master, kind].enumerated() {
                let single = try DemoReel.load(id, from: server, single: true)
                let name = "VideoBench-\(id).mp4"
                try expect(clips[index].0.label == name, "Deck order for \(kind)")
                try expect(single.count == 1 && single[0].0.label == name && single[0].0.current,
                           "Single demo source \(id)")
                try expect(single[0].1["base64"] as? String == clips[index].1["base64"] as? String,
                           "Paired and single bytes for \(id)")
            }
        }
        for (pick, payload) in clips {
            let metadata: [String: Any] = ["name": pick.label, "size": pick.size, "modified": payload["modified"] as Any]
            try expect(pick.current && pick.matches(metadata), "Demo grant")
            let bytes = try Data(contentsOf: pick.url)
            try expect(bytes.base64EncodedString() == payload["base64"] as? String, "Demo bytes")
        }
    }
    print("PASS: assets, WASM MIME, worker, demo, capability, traversal, Host, Origin, methods, ranges")
}

if CommandLine.arguments.contains("--self-test") {
    do { try selfTest(); exit(0) } catch { fputs("\(error)\n", stderr); exit(1) }
}
if CommandLine.arguments.contains("--serve-test") {
    do {
        let server = try StaticServer(root: Bundle.main.resourceURL!.appendingPathComponent("Web"))
        try server.start(); print(server.mainURL.absoluteString); fflush(stdout)
        DispatchQueue.global().asyncAfter(deadline: .now() + 120) { server.stop(); exit(0) }
        dispatchMain()
    } catch { fputs("\(error)\n", stderr); exit(1) }
}
// Consume the optional API credential before creating WebKit or any helpers.
_ = OpenAIReview.configured
let app = NSApplication.shared
let delegate = BenchApp()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
