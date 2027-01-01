// SPDX-License-Identifier: LGPL-2.1-or-later
import SwiftUI
import WebKit

@main
struct PerceptionStudio: App {
    var body: some Scene {
        WindowGroup { PhoneBench().preferredColorScheme(.dark) }
    }
}

private struct PhoneBench: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> BenchController { BenchController() }
    func updateUIViewController(_ controller: BenchController, context: Context) {}
    static func dismantleUIViewController(_ controller: BenchController, coordinator: ()) {
        controller.stop()
    }
}

// Only the bundled player can navigate inside the app's dedicated profile.
// The phone exposes the notes bridge without the Mac capture handler.
@MainActor
final class BenchController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var server: StaticServer?
    private var player: WKWebView?
    #if targetEnvironment(macCatalyst)
    private let packets = AudioBridge()
    #endif
    private let notes = NoteBridge()
    private let recorder = RecordBridge()
    private var reportDownload: WKDownload?
    private var pendingExport: PlayerExport?
    var reportURL: URL? { pendingExport?.url }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.047, green: 0.071, blue: 0.09, alpha: 1)
        start()
    }

    private func start() {
        do {
            let library = try PhoneLibrary.open()
            let server = library.server
            self.server = server
            let configuration = WKWebViewConfiguration()
            configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: library.profile)
            configuration.allowsInlineMediaPlayback = true
            configuration.allowsAirPlayForMediaPlayback = false
            configuration.mediaTypesRequiringUserActionForPlayback = []
            #if targetEnvironment(macCatalyst)
            // Match the desktop player. A file comparison can keep running
            // without audio or visible playback while the user changes windows.
            configuration.preferences.inactiveSchedulingPolicy = .none
            configuration.userContentController.addScriptMessageHandler(packets, contentWorld: .page, name: "videoBenchAAC")
            configuration.preferences.isElementFullscreenEnabled = true
            #else
            // Keep the live WKWebView attached to its safe-area constraints.
            // The player can fill the window in place, avoiding a native
            // fullscreen presentation and a second handoff on dismissal.
            configuration.preferences.isElementFullscreenEnabled = false
            #endif
            configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
            configuration.userContentController.addScriptMessageHandler(notes, contentWorld: .page, name: "videoBenchNotes")
            configuration.userContentController.addScriptMessageHandler(recorder, contentWorld: .page, name: "videoBenchRecord")
            // Only advertise ZIP downloads from a complete local writer bundle.
            // The download delegate still validates each Blob and filename.
            if server.allowsLocalHLS && PlayerExport.hasTransport(base: server.baseURL, contains: server.contains) {
                configuration.userContentController.addUserScript(WKUserScript(
                    source: "Object.defineProperty(window, 'videoBenchHLSZip', {value:true})",
                    injectionTime: .atDocumentStart, forMainFrameOnly: true))
            }
            #if VB_MOBILE_PROOF && targetEnvironment(simulator)
            CodecProbe.install(configuration,server.mainURL)
            #endif
            let player = WKWebView(frame: .zero, configuration: configuration)
            self.player = player
            recorder.server = server
            recorder.player = player
            notes.server = server
            notes.player = player
            #if targetEnvironment(macCatalyst)
            packets.player = player
            packets.server = server
            #endif
            player.navigationDelegate = self
            player.uiDelegate = self
            player.isOpaque = false
            player.scrollView.contentInsetAdjustmentBehavior = .never
            player.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(player)
            let area = view.safeAreaLayoutGuide
            NSLayoutConstraint.activate([
                player.leadingAnchor.constraint(equalTo: area.leadingAnchor),
                player.trailingAnchor.constraint(equalTo: area.trailingAnchor),
                player.topAnchor.constraint(equalTo: area.topAnchor),
                player.bottomAnchor.constraint(equalTo: area.bottomAnchor)
            ])
            player.load(URLRequest(url: server.mainURL))
        } catch PhoneLibrary.Failure.inUse {
            recover("TapeDeck’s local address is busy. Close other local servers or wait a minute. Your library is unchanged.")
        } catch PhoneLibrary.Failure.address {
            recover("Could not read TapeDeck’s local settings. Keep the app installed and restart your device.")
        } catch {
            recover("The bundled VideoBench player could not start. Check available storage.")
        }
    }

    func stop() {
        reportDownload?.delegate = nil
        reportDownload?.cancel(nil)
        clearReport()
        recorder.player = nil
        recorder.server = nil
        recorder.transfer.cancel()
        player?.configuration.userContentController.removeScriptMessageHandler(forName: "videoBenchRecord", contentWorld: .page)
        notes.cancel()
        #if targetEnvironment(macCatalyst)
        packets.player = nil
        packets.server = nil
        player?.configuration.userContentController.removeScriptMessageHandler(forName: "videoBenchAAC", contentWorld: .page)
        #endif
        player?.navigationDelegate = nil
        player?.uiDelegate = nil
        player?.configuration.userContentController.removeScriptMessageHandler(forName: "videoBenchNotes", contentWorld: .page)
        player?.stopLoading()
        player?.removeFromSuperview()
        player = nil
        server = nil
    }

    private func recover(_ reason: String) {
        stop()
        let button = UIButton(type: .system)
        button.setTitle(reason + " Tap to retry.", for: .normal)
        button.titleLabel?.numberOfLines = 0
        button.addAction(UIAction { [weak self, weak button] _ in
            button?.removeFromSuperview()
            self?.start()
        }, for: .touchUpInside)
        button.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(button)
        NSLayoutConstraint.activate([
            button.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            button.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
            button.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === player { recover("The session ended. Reopen the clips after restarting.") }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === player { recorder.transfer.cancel() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === player && (error as NSError).code != NSURLErrorCancelled {
            recover("VideoBench could not load.")
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === player, let server, let url = action.request.url else { decisionHandler(.cancel); return }
        // Only the current bundled page can offer a local export. A source
        // link stays on the capability URL, including on an offline device.
        let document = action.navigationType == .linkActivated && action.request.httpMethod == "GET"
            && PlayerExport.document(at: url, base: server.baseURL, contains: server.contains) != nil
        let blob = action.shouldPerformDownload && PlayerExport.isPlayerBlob(url, origin: server.origin)
        if action.sourceFrame.isMainFrame, let current = webView.url,
           server.localPath(current) == "lab/videobench/index.html", document || blob {
            guard reportDownload == nil, reportURL == nil, presentedViewController == nil else {
                decisionHandler(.cancel)
                showExportError("Finish the current export before saving another file.")
                return
            }
            decisionHandler(.download)
            return
        }
        if action.targetFrame?.isMainFrame == true, action.request.httpMethod == "GET",
           server.localPath(url) == "lab/videobench/index.html" {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
              !["zip", "txt"].contains(url.pathExtension.lowercased()) else { return }
        // Never open the private loopback URL outside this web view.
        if url.scheme == "https", url.user == nil, url.password == nil,
           ["ensomnia.net", "github.com"].contains(url.host ?? "") {
            UIApplication.shared.open(url)
        } else if let path = server.localPath(url),
                  ["lab", "lab/index.html", "lab/about", "lab/about/index.html", "lab/videobench/tools.html"].contains(path) {
            var publicPage = URLComponents()
            publicPage.scheme = "https"
            publicPage.host = "ensomnia.net"
            publicPage.path = "/" + path
            publicPage.fragment = url.fragment
            if let link = publicPage.url { UIApplication.shared.open(link) }
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        guard webView === player, reportDownload == nil, reportURL == nil else {
            download.cancel(nil)
            return
        }
        reportDownload = download
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard download === reportDownload, pendingExport == nil, let server else { completionHandler(nil); return }
        do {
            let file: PlayerExport?
            if let request = download.originalRequest?.url, request.scheme == "http" {
                file = try PlayerExport(document: request, response: response.url, base: server.baseURL,
                                        mime: response.mimeType, contains: server.contains)
            } else {
                let transport = PlayerExport.hasTransport(base: server.baseURL, contains: server.contains)
                file = try PlayerExport(download: suggestedFilename, mime: response.mimeType,
                                        request: download.originalRequest?.url, response: response.url,
                                        origin: server.origin, transport: transport, marked: server.allowsLocalHLS)
            }
            guard let file else {
                clearReport()
                completionHandler(nil)
                showExportError("This file is unavailable. Use a save action or a bundled source link in the player.")
                return
            }
            pendingExport = file
            completionHandler(file.url)
        } catch {
            completionHandler(nil)
            reportFailed()
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard download === reportDownload else { return }
        reportDownload = nil
        guard let reportURL, presentedViewController == nil, view.window != nil else {
            reportFailed()
            return
        }
        #if VB_MOBILE_PROOF && targetEnvironment(simulator)
        // Capture the completed WKDownload just before presenting the share sheet.
        do {
            let manager = FileManager.default
            let dir = try manager.url(for: .documentDirectory, in: .userDomainMask,
                appropriateFor: nil, create: false).appendingPathComponent("generated")
            try manager.createDirectory(at: dir, withIntermediateDirectories: true)
            let copy = dir.appendingPathComponent(reportURL.lastPathComponent)
            try manager.copyItem(at: reportURL, to: copy)
            let metadata = try manager.attributesOfItem(atPath: copy.path)
            let count = (metadata[.size] as? NSNumber)?.intValue ?? 0
            clearReport()
            player?.callAsyncJavaScript("window.vbResult = [filename, size]",
                arguments: ["filename":copy.lastPathComponent,"size":count], in: nil, in: .page)
        } catch { reportFailed() }
        #elseif targetEnvironment(macCatalyst)
        let panel = UIDocumentPickerViewController(forExporting: [reportURL], asCopy: true)
        panel.delegate = self
        present(panel, animated: true)
        #else
        let sheet = UIActivityViewController(activityItems: [reportURL], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY,
                                                                 width: 1, height: 1)
        sheet.completionWithItemsHandler = { [weak self] _, _, _, error in
            guard let self, self.reportURL == reportURL else { return }
            self.clearReport()
            if error != nil { self.showExportError("Choose Save to Files or try another destination.") }
        }
        present(sheet, animated: true)
        #endif
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if download === reportDownload { reportFailed() }
    }

    private func clearReport() {
        reportDownload = nil
        pendingExport = nil
    }

    private func reportFailed() {
        clearReport()
        showExportError("Check available storage and try again.")
    }

    private func showExportError(_ message: String) {
        guard viewIfLoaded?.window != nil else { return }
        if let sheet = presentedViewController, sheet.isBeingDismissed,
           let transition = sheet.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { [weak self] _ in self?.showExportError(message) }
            return
        }
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: "Could not save file", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, presentedViewController == nil else { completionHandler(false); return }
        let dialog = UIAlertController(title: "VideoBench", message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        dialog.addAction(UIAlertAction(title: "Continue", style: .default) { _ in completionHandler(true) })
        present(dialog, animated: true)
    }
}

// Restrict file handoff to the same local main frame as the bundled player.
@MainActor
private final class RecordBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var player: WKWebView?
    weak var server: StaticServer?
    let transfer = RecordTransfer()

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let player, let server, player === message.webView, message.frameInfo.isMainFrame,
              let origin = message.frameInfo.request.url, let current = player.url,
              server.localPath(origin) == "lab/videobench/index.html",
              server.localPath(current) == "lab/videobench/index.html",
              let request = message.body as? [String: Any] else { reply(nil, "Recording unavailable."); return }
        Task { @MainActor [weak self, weak player] in
            guard let self, let player, self.player === player, player.url == current else {
                reply(nil, "The player closed."); return
            }
            do {
                let result = try await self.transfer.receive(request)
                guard self.player === player, player.url == current else { reply(nil, "The player closed."); return }
                reply(result, nil)
            } catch let error as AppleMovie.Failure {
                reply(nil, error.message)
            } catch {
                // Framework errors can contain file paths and implementation details.
                reply(nil, "Cannot finish this recording. Check local storage or try the browser encoder.")
            }
        }
    }
}

@MainActor
private final class NoteBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var player: WKWebView?
    weak var server: StaticServer?
    private var ranking: Task<Void, Never>?

    func cancel() {
        ranking?.cancel()
        ranking = nil
        player = nil
        server = nil
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let player, let server, player === message.webView, message.frameInfo.isMainFrame,
              let origin = message.frameInfo.request.url, let current = player.url,
              server.localPath(origin) == "lab/videobench/index.html",
              server.localPath(current) == "lab/videobench/index.html",
              let data = message.body as? [String: Any], let op = data["op"] as? String
        else { reply(nil, "Unavailable"); return }
        if op == "cancelRank", data.count == 1 {
            ranking?.cancel()
            ranking = nil
            reply(true, nil)
            return
        }
        if op == "modelAvailability", data.count == 1 {
            reply(NativeNoteModel.availability, nil)
            return
        }
        guard ranking == nil, let request = NativeNoteModel.Request(data) else { reply(NSNull(), nil); return }
        ranking = Task { @MainActor [weak self] in
            let result = await request.response()
            guard !Task.isCancelled, let self else { reply(NSNull(), nil); return }
            self.ranking = nil
            if let result { reply(result, nil) } else { reply(NSNull(), nil) }
        }
    }
}

#if targetEnvironment(macCatalyst)
// Only the local main frame can ask for a single bounded AAC batch.
// The decoder has no file, microphone, playback or model access.
@MainActor
private final class AudioBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var player: WKWebView?
    weak var server: StaticServer?
    private var busy = false

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard !busy, let player, let server, player === message.webView, message.frameInfo.isMainFrame,
              let origin = message.frameInfo.request.url, let current = player.url,
              server.localPath(origin) == "lab/videobench/index.html",
              server.localPath(current) == "lab/videobench/index.html",
              let batch = message.body as? [String: Any]
        else { reply(nil, "Audio decoder unavailable"); return }
        busy = true
        Task { [weak self, weak player] in
            let planes = await Task.detached(priority: .userInitiated) { PacketAudio.decode(batch) }.value
            self?.busy = false
            guard let player, self?.player === player, player.url == current, let planes else {
                reply(nil, "Could not decode this AAC audio.")
                return
            }
            reply(planes, nil)
        }
    }
}

// Export a copy through the system panel. The temporary file must outlive the panel.
extension BenchController: UIDocumentPickerDelegate {
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        clearReport()
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        clearReport()
    }
}
#endif
