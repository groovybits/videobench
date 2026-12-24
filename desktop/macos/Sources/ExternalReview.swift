// SPDX-License-Identifier: LGPL-2.1-or-later
import AppKit
import WebKit

/// Only the bundled Mac player can ask. Every individual submission also
/// requires a fresh, native decision, including when no frames are attached.
@MainActor
final class ExternalReview: NSObject, WKScriptMessageHandlerWithReply {
    weak var owner: BenchWindow?
    private var pending: NSAlert?
    private var task: Task<Void, Never>?
    private static weak var active: ExternalReview?

    func cancel() {
        task?.cancel()
        if let sheet = pending?.window, let parent = sheet.sheetParent {
            parent.endSheet(sheet, returnCode:.abort)
        }
    }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        guard let owner, !owner.isLive, message.webView === owner.web,
              message.frameInfo.isMainFrame, let frame = message.frameInfo.request.url,
              let page = owner.web.url else { return false }
        let origin = message.frameInfo.securityOrigin
        let server = owner.server
        // Skip links and TapeDeck change only the fragment of the same document.
        func player(_ url: URL) -> Bool {
            url == server.mainURL || url.absoluteString.hasPrefix(server.mainURL.absoluteString + "#")
        }
        return origin.protocol == "http" && origin.host == "127.0.0.1" &&
            origin.port == Int(server.port) && server.contains(server.mainURL) &&
            player(frame) && player(page)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard trusted(message), let window = owner?.window,
              let data = message.body as? [String:Any] else { reply(nil, "Unavailable"); return }
        let service = OpenAIReview.configured
        if data.count == 1, data["action"] as? String == "status" {
            reply(service.status, nil)
            return
        }
        guard data.count == 2, data["action"] as? String == "review", data["payload"] != nil else {
            reply(["error":"Unknown review request."], nil); return
        }
        guard service.available else {
            reply(["error":"Configure OPENAI_API_KEY and a supported model before launching the app."], nil); return
        }
        guard Self.active == nil, window.attachedSheet == nil else {
            reply(["error":"Wait for the current dialog or review to finish."], nil); return
        }
        guard let review = OpenAIReview.Review(data["payload"], model:service.model) else {
            reply(["error":"Confirm the question, measurements and up to four JPEGs of 1 MiB each."], nil); return
        }
        let alert = NSAlert()
        alert.messageText = "Send this review to OpenAI?"
        let pictures = review.frames == 1 ? "1 JPEG frame" : "\(review.frames) JPEG frames"
        alert.informativeText = "This sends your question (\(review.questionLength) characters), report evidence (\(review.evidenceLength) characters) and \(pictures) to OpenAI using \(service.model). The full video files stay here. API charges may apply."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Send Once")
        pending = alert
        Self.active = self
        task = Task {
            defer { pending = nil; task = nil; Self.active = nil }
            guard !Task.isCancelled, trusted(message),
                  await alert.beginSheetModal(for:window) == .alertSecondButtonReturn,
                  !Task.isCancelled, trusted(message), owner?.window === window else {
                reply(["error":"Review cancelled."], nil); return
            }
            pending = nil
            let result = await service.send(review)
            guard !Task.isCancelled, trusted(message) else { reply(nil, "Unavailable"); return }
            reply(result, nil)
        }
    }
}
