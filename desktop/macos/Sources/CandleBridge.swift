// SPDX-License-Identifier: LGPL-2.1-or-later
import AppKit
import WebKit
import UniformTypeIdentifiers

/// Optional standalone bridge. The player has no access to the native files.
@MainActor final class CandleBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "videoBenchCandle"
    weak var web: WKWebView?
    let session: CandleSession
    private let player: URL
    private var panel: NSOpenPanel?
    private var picking: Task<Void, Never>?
    private var generation = UUID()

    init(player: URL, host: CandleHost) {
        self.player = player
        session = CandleSession(host: host)
        super.init()
    }

    private func trusted(_ message: WKScriptMessage) -> Bool {
        guard let web, message.webView === web, message.frameInfo.isMainFrame,
              let frame = message.frameInfo.request.url, let page = web.url,
              player.scheme == "http", player.host == "127.0.0.1", let port = player.port
        else { return false }
        let origin = message.frameInfo.securityOrigin
        func local(_ url: URL) -> Bool {
            url == player || url.absoluteString.hasPrefix(player.absoluteString + "#")
        }
        return origin.protocol == "http" && origin.host == "127.0.0.1" &&
            origin.port == port && local(frame) && local(page)
    }

    private func stopPicker() {
        generation = UUID()
        picking?.cancel()
        picking = nil
        panel?.cancel(nil)
        panel = nil
    }

    func reset() {
        stopPicker()
        session.clear()
    }

    func mediaChanged(encoding: Bool, capture: Bool, changed: Bool) {
        if encoding || capture || changed { stopPicker() }
        session.update(encoding: encoding, capture: capture, changed: changed)
    }

    private func choose(_ label: String, type: UTType, window: NSWindow) async -> URL? {
        guard !Task.isCancelled, window.attachedSheet == nil else { return nil }
        let picker = NSOpenPanel()
        picker.message = label
        picker.canChooseDirectories = false
        picker.allowsMultipleSelection = false
        picker.allowedContentTypes = [type]
        picker.resolvesAliases = false
        panel = picker
        defer { if panel === picker { panel = nil } }
        guard await picker.beginSheetModal(for: window) == .OK, !Task.isCancelled else { return nil }
        return picker.url
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard trusted(message), let data = message.body as? [String: Any] else {
            reply(nil, "Unavailable"); return
        }
        let op = data["op"] as? String
        if op == "clear", data.count == 1 { stopPicker() }
        if op != "select" {
            session.handle(data) { [weak self] response in
                guard self?.trusted(message) == true else { reply(nil, "Unavailable"); return }
                reply(response, nil)
            }
            return
        }
        guard data.count == 1, let window = web?.window, let gguf = UTType(filenameExtension: "gguf")
        else { reply(["status": "unavailable"], nil); return }
        guard picking == nil, !session.busy, window.attachedSheet == nil else {
            reply(["status": "busy"], nil); return
        }
        session.clear()
        let ticket = generation
        picking = Task {
            defer { if generation == ticket { picking = nil } }
            guard !Task.isCancelled, trusted(message),
                  let model = await choose("Choose a reviewed local Qwen2.5 Instruct Q4_K_M model for offline checks.",
                                           type: gguf, window: window),
                  trusted(message), web?.window === window,
                  let tokens = await choose("Choose the matching local tokenizer.json.", type: .json, window: window),
                  trusted(message), web?.window === window else {
                reply(["status": "cancelled"], nil); return
            }
            let id = await session.select(model: model, tokenizer: tokens)
            guard generation == ticket else { reply(["status": "cancelled"], nil); return }
            guard trusted(message), web?.window === window, let id else {
                session.clear()
                reply(["status": "unavailable"], nil); return
            }
            reply(["status": "selected", "model": id], nil)
        }
    }
}
