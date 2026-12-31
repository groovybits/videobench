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
    private var approval:NSAlert?
    private func confirmInstall(_ window:NSWindow) async -> Bool {
        let alert=NSAlert()
        alert.messageText="Download and use Qwen2.5 0.5B Instruct?"
        alert.informativeText="498 MB from Hugging Face and its delivery network · Apache-2.0. Save the model and tokenizer in this Mac’s Application Support folder. Your network address is visible to the provider. No tapes, reports or questions are sent."
        let button=alert.addButton(withTitle:"Download & use")
        button.keyEquivalent=""
        alert.addButton(withTitle:"Cancel").keyEquivalent="\u{1b}"
        approval=alert
        defer { if approval === alert { approval=nil } }
        return await alert.beginSheetModal(for:window) == .alertFirstButtonReturn
    }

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
        if let sheet=approval?.window { sheet.sheetParent?.endSheet(sheet,returnCode:.cancel) }
        approval=nil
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
        // A browser-side Capture or encode can start before a host activity event.
        // Stop the sheet or transfer without forgetting the verified selection.
        if op == "cancelSetup", data.count == 1 {
            stopPicker()
            reply(["status":"cancelled"],nil)
            return
        }
        if op == "clear", data.count == 1 { stopPicker() }
        if op == "install" || op == "useInstalled" {
            guard data.count == 1,let window=web?.window else {reply(["status":"invalid"],nil);return}
            guard picking == nil,!session.busy,window.attachedSheet == nil else {
                reply(["status":"busy"],nil);return
            }
            let ticket=generation
            picking=Task {
                defer {if generation == ticket {picking=nil}}
                @MainActor func current()->Bool {
                    !Task.isCancelled && generation == ticket && trusted(message) && web?.window === window
                }
                guard current() else {reply(["status":"cancelled"],nil);return}
                let install: Bool
                do {
                    install = try op == "install" && CandleInstall.needsDownload()
                } catch {
                    reply(["status":"savedUnavailable"],nil)
                    return
                }
                // A saved selection never gets network permission, even if
                // its files disappear before activation finishes.
                if install {
                    guard await confirmInstall(window), current() else {
                        reply(["status":"cancelled"],nil);return
                    }
                }
                let selected=await session.activate(install:install,trusted:current)
                guard current() else {reply(["status":"cancelled"],nil);return}
                guard let selected else {reply(["status":install ? "unavailable":"savedUnavailable"],nil);return}
                reply(["status":"selected","model":selected],nil)
            }
            return
        }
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
            let id = await session.select(model: model, tokenizer: tokens) {
                generation == ticket && trusted(message) && web?.window === window
            }
            guard generation == ticket else { reply(["status": "cancelled"], nil); return }
            guard trusted(message), web?.window === window, let id else {
                reply(["status": "unavailable"], nil); return
            }
            reply(["status": "selected", "model": id], nil)
        }
    }
}
