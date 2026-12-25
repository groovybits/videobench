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
    private let notes = NoteBridge()
    private var reportDownload: WKDownload?
    private(set) var reportURL: URL?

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
            configuration.preferences.isElementFullscreenEnabled = true
            configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
            configuration.userContentController.addScriptMessageHandler(notes, contentWorld: .page, name: "videoBenchNotes")
            let player = WKWebView(frame: .zero, configuration: configuration)
            self.player = player
            notes.server = server
            notes.player = player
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
        if let reportDownload {
            reportDownload.cancel(nil)
            clearReport()
        }
        notes.cancel()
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

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === player && (error as NSError).code != NSURLErrorCancelled {
            recover("VideoBench could not load.")
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === player, let server, let url = action.request.url else { decisionHandler(.cancel); return }
        // The shared player creates a short-lived blob for Save CSV.
        if action.shouldPerformDownload, action.sourceFrame.isMainFrame,
           let current = webView.url, server.localPath(current) == "lab/videobench/index.html",
           url.absoluteString.hasPrefix("blob:" + server.origin + "/"),
           reportDownload == nil, reportURL == nil, presentedViewController == nil {
            decisionHandler(.download)
            return
        }
        if action.targetFrame?.isMainFrame == true, action.request.httpMethod == "GET",
           server.localPath(url) == "lab/videobench/index.html" {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard action.navigationType == .linkActivated, action.sourceFrame.isMainFrame else { return }
        // Never open the private loopback URL outside this web view.
        if url.scheme == "https", url.user == nil, url.password == nil,
           ["ensomnia.net", "github.com"].contains(url.host ?? "") {
            UIApplication.shared.open(url)
        } else if let path = server.localPath(url),
                  ["lab", "lab/index.html", "lab/about", "lab/about/index.html", "lab/videobench/tools.html"].contains(path)
                    || (path.hasPrefix("lab/videobench/engine/") && server.contains(url)
                        && ["zip", "txt"].contains(url.pathExtension)) {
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
        guard download === reportDownload, response.mimeType == "text/csv",
              suggestedFilename.range(of: #"^(videobench|framealign)-[a-z0-9-]+\.csv$"#,
                                      options: .regularExpression) != nil else {
            if download === reportDownload { clearReport() }
            completionHandler(nil)
            return
        }
        do {
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            reportURL = folder.appendingPathComponent(suggestedFilename)
            completionHandler(reportURL)
        } catch {
            completionHandler(nil)
            reportFailed()
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard download === reportDownload else { return }
        reportDownload = nil
        guard let reportURL, presentedViewController == nil, view.window != nil else {
            clearReport()
            return
        }
        let sheet = UIActivityViewController(activityItems: [reportURL], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY,
                                                                 width: 1, height: 1)
        sheet.completionWithItemsHandler = { [weak self] _, _, _, _ in
            try? FileManager.default.removeItem(at: reportURL.deletingLastPathComponent())
            self?.reportURL = nil
        }
        present(sheet, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if download === reportDownload { reportFailed() }
    }

    private func clearReport() {
        reportDownload = nil
        if let reportURL { try? FileManager.default.removeItem(at: reportURL.deletingLastPathComponent()) }
        reportURL = nil
    }

    private func reportFailed() {
        clearReport()
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: "Could not save CSV", message: "Check available storage and try again.",
                                      preferredStyle: .alert)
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
