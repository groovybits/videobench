// SPDX-License-Identifier: LGPL-2.1-or-later
import AppKit

/// Per native player. No request accepts a URL, file, model, prompt or consent.
@MainActor final class OllamaSetupBridge {
    private let setup = OllamaBootstrap()
    private var active: UUID?
    private var sheet: NSAlert?
    private var progress: [String:Any] = ["stage":"", "done":0, "total":0]

    private func cancel() {
        active = nil
        progress = ["stage":"", "done":0, "total":0]
        setup.cancel()
        if let sheet, let parent = sheet.window.sheetParent {
            parent.endSheet(sheet.window, returnCode:.cancel)
        }
        sheet = nil
    }

    func reset() { cancel(); setup.close() }

    func mediaChanged(encoding:Bool, capture:Bool, changed:Bool) {
        if encoding || capture || changed { cancel() }
        setup.mediaChanged(encoding:encoding, capture:capture, changed:changed)
    }

    private func confirm(_ offer:OllamaBootstrap.Offer, window:NSWindow, id:UUID,
                         current:@escaping () -> Bool) async -> Bool {
        guard active == id, current(), window.attachedSheet == nil else { return false }
        let alert = NSAlert()
        alert.messageText = "Set up AI on this Mac?"
        alert.informativeText = offer.message
        alert.addButton(withTitle: offer.mayPullModel || offer.serviceBytes > 0 ? "Allow and continue" : "Test model")
        alert.addButton(withTitle:"Cancel")
        sheet = alert
        progress = ["stage":"Waiting for your approval", "done":0, "total":0]
        let response = await withCheckedContinuation { continuation in
            alert.beginSheetModal(for:window) { result in continuation.resume(returning:result) }
        }
        if sheet === alert { sheet = nil }
        return response == .alertFirstButtonReturn && active == id && current() && !Task.isCancelled
    }

    func handle(_ op:String, window:NSWindow, current:@escaping () -> Bool, reply:@escaping (Any?,String?) -> Void) {
        switch op {
        case "ollamaSetupAvailable": reply(true,nil)
        case "ollamaSetupProgress": reply(progress,nil)
        case "ollamaSetupCancel": cancel(); reply(true,nil)
        case "ollamaSetup":
            guard active == nil, window.attachedSheet == nil else {
                reply(["issue":"Finish setup or close the open dialog first."],nil)
                return
            }
            let id = UUID()
            active = id
            progress = ["stage":"Checking Ollama on this Mac", "done":0, "total":0]
            Task { @MainActor [self, weak window] in
                defer {
                    if self.active == id {
                        self.active = nil
                        self.progress = ["stage":"", "done":0, "total":0]
                    }
                }
                let cancelled = ["issue":"Setup cancelled. Choose Set up AI on this Mac to retry."]
                guard let window, self.active == id, current() else { reply(cancelled,nil); return }
                do {
                    let model = try await self.setup.run(confirm:{ [weak self, weak window] offer in
                        guard let self, let window else { return false }
                        return await self.confirm(offer,window:window,id:id,current:current)
                    },progress:{ [weak self] stage,done,total in
                        guard let self, self.active == id else { return }
                        self.progress = ["stage":stage,"done":done,"total":total]
                    })
                    guard self.active == id, current() else { reply(cancelled,nil); return }
                    reply(["model":model],nil)
                } catch {
                    guard self.active == id, current(), !(error is CancellationError) else { reply(cancelled,nil); return }
                    // Only application-owned messages may reach the player.
                    // Never expose a raw error from a server or file operation.
                    let reason = (error as? OllamaBootstrap.Failure)?.errorDescription ??
                        (error as? OllamaModelSetup.Problem)?.errorDescription ??
                        "Ollama setup did not finish. Retry or use Measurements."
                    reply(["issue":reason],nil)
                }
            }
        default: reply(nil,"Unavailable")
        }
    }
}
