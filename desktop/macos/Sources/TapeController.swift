import AppKit
import WebKit

// File-menu operations live outside the web message handler. User-picked
// folders never become web roots, and the local server stays read-only.
@MainActor
final class TapeController {
    private var incoming: Tape.Opened?
    private var picker: Tape.Opened?
    private var transfer: Progress?
    private static let operations = DispatchGroup()
    private static let reviewQueue = DispatchQueue(label: "net.ensomnia.videobench.reviews", qos: .userInitiated)

    func cancel() {
        transfer?.cancel()
        transfer = nil
        incoming = nil
        picker = nil
    }

    static func drainOnQuit() {
        operations.wait()
        Ratings.drainOnQuit()
    }

    // Serialize updates across windows, including any final save at quit.
    static func review(_ grant: Tape.ReviewGrant, _ action: Tape.ReviewGrant.Action,
                       slot: Int, done: @escaping (Result<String?, Error>) -> Void) {
        reviewQueue.async(group: operations) {
            let result = Result { try grant.perform(action, slot: slot) }
            DispatchQueue.main.async { done(result) }
        }
    }

    private func folder(for owner: BenchWindow, save: Bool, pair: Bool = false, chosen: @escaping (URL) -> Void) {
        guard let window = owner.window, window.attachedSheet == nil, transfer == nil else { return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = save
        panel.allowsMultipleSelection = false
        panel.prompt = save ? "Save Copies" : "Open Tape"
        if pair {
            panel.message = "Save full copies of the original and both encodes with filenames, settings, cues and any preview measurements. Choose a private destination."
        } else if save {
            panel.message = "Choose a destination for a new tape folder. It will contain full copies of the active clips, their filenames, cues and any preview data. Keep it private."
        } else {
            panel.message = "Select a tape or complete worker export containing Tape.json. The verified clips will open in a new window."
        }
        panel.beginSheetModal(for: window) { response in
            if response == .OK, let url = panel.url { chosen(url) }
        }
    }

    private func perform<T>(in owner: BenchWindow, title: String,
                            operation: @escaping (Progress) throws -> T, done: @escaping (T,Progress) -> Void) {
        guard let window = owner.window, transfer == nil else { return }
        let p = Progress(totalUnitCount: 0)
        transfer = p
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = "Your original clips and other tapes stay unchanged."
        alert.addButton(withTitle: "Cancel")
        let meter = NSProgressIndicator(frame: NSRect(x: 0, y: 0, width: 280, height: 16))
        meter.isIndeterminate = false
        meter.observedProgress = p
        alert.accessoryView = meter
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn { p.cancel() }
        }
        Self.operations.enter()
        let group = Self.operations
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try operation(p) }
            group.leave()
            DispatchQueue.main.async { [weak self, weak owner] in
                if window.attachedSheet === alert.window { window.endSheet(alert.window, returnCode: .abort) }
                guard let self, let owner, self.transfer === p else { return }
                self.transfer = nil
                switch result {
                case let .success(value): done(value,p)
                case let .failure(error):
                    if !p.isCancelled { owner.showError(error) }
                }
            }
        }
    }

    // Separate from the chooser to exercise the real player in the native test.
    func snapshot(_ owner: BenchWindow, pair: Bool = false, ready: @escaping (Tape.Settings, [String:Pick]) -> Void) {
        guard let url = owner.web.url, owner.server.localPath(url) == "lab/videobench/index.html",
              let sources = owner.capture.tapeFiles else { owner.showError(Tape.Failure.unsupported); return }
        owner.web.callAsyncJavaScript("return await window.groovyTape.snapshot(pair)", arguments:["pair":pair],
                                      in: nil, in: .page) { [weak owner] response in
            guard let owner else { return }
            guard case let .success(raw) = response, let text = raw as? String,
                  text.utf8.count <= Tape.manifestLimit,
                  let current = owner.capture.tapeFiles, current.count == sources.count,
                  sources.allSatisfy({ current[$0.key]?.identity == $0.value.identity })
            else { owner.showError(Tape.Failure.unsupported); return }
            let data = Data(text.utf8)
            if pair {
                guard let (settings,files) = owner.capture.pairedSnapshot(data)
                else { owner.showError(Tape.Failure.changed); return }
                ready(settings,files)
            } else {
                guard let settings = try? JSONDecoder().decode(Tape.Settings.self, from:data),
                      settings.run == nil, settings.valid, settings.sides == sources.keys.sorted()
                else { owner.showError(Tape.Failure.unsupported); return }
                ready(settings,sources)
            }
        }
    }

    func save(_ owner: BenchWindow, pair: Bool = false) {
        snapshot(owner, pair:pair) { [weak owner] settings, sources in
            guard let owner else { return }
            self.folder(for:owner,save:true,pair:pair) { destination in
                self.perform(in:owner,title:"Saving local tape…", operation: { progress in
                    try Tape.save(settings,files:sources,inside:destination,progress:progress)
                }) { saved,_ in
                    guard let window = owner.window else { return }
                    let alert = NSAlert()
                    alert.messageText = "Tape saved"
                    alert.informativeText = saved.lastPathComponent +
                        (settings.vmaf == nil ? "" : "\nFull-file VMAF saved.")
                    alert.addButton(withTitle: "Done")
                    alert.addButton(withTitle: "Show in Finder")
                    alert.beginSheetModal(for:window) { response in
                        if response == .alertSecondButtonReturn { NSWorkspace.shared.activateFileViewerSelecting([saved]) }
                    }
                }
            }
        }
    }

    func open(_ owner: BenchWindow) {
        folder(for:owner,save:false) { source in
            self.perform(in:owner,title:"Verifying tape files…",operation: { progress in
                try Tape.reopen(source,progress:progress)
            }) { tape,progress in
                guard !progress.isCancelled, let target = owner.appDelegate?.makeWindow() else { return }
                target.tapes.openAfterLoad(tape)
            }
        }
    }

    // Use WebKit's normal file input so the native reader, playback, and
    // quality paths receive the same files as an explicit deck selection.
    func openAfterLoad(_ tape: Tape.Opened) { incoming = tape }

    func navigating() { picker = nil }

    func loaded(_ owner: BenchWindow) {
        guard let tape = incoming else { return }
        incoming = nil
        receive(tape, in:owner)
    }

    private func receive(_ tape: Tape.Opened, in owner: BenchWindow) {
        guard let url = owner.web.url, owner.server.localPath(url) == "lab/videobench/index.html",
              let data = try? JSONEncoder().encode(tape.transfer),
              let text = String(data:data, encoding:.utf8) else { owner.showError(Tape.Failure.invalid); return }
        // Navigation can finish before WebKit evaluates the shared ES module.
        // Accept either order and never offer the files until the player is ready.
        let prepare = """
            if (!window.groovyTape) await new Promise(resolve => {
                const ready = () => {
                    clearTimeout(deadline);
                    window.removeEventListener('groovytapeready',ready);
                    resolve();
                };
                const deadline = setTimeout(ready,10000);
                window.addEventListener('groovytapeready',ready);
            });
            return window.groovyTape?.prepare(json) === true;
            """
        owner.web.callAsyncJavaScript(prepare, arguments:["json":text],
                                      in:nil, in:.page) { [weak owner] result in
            guard let owner else { return }
            guard case let .success(ok) = result, ok as? Bool == true else {
                owner.showError(Tape.Failure.invalid)
                return
            }
            self.picker = tape
            // A refused click cannot lend these files to a later picker.
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak owner] in
                guard let self, self.picker != nil else { return }
                self.picker = nil
                owner?.showError(Tape.Failure.invalid)
            }
            owner.web.evaluateJavaScript("document.getElementById('native-tape-input').click()") { _,error in
                if error != nil {
                    self.picker = nil
                    owner.showError(Tape.Failure.invalid)
                }
            }
        }
    }

    func supplyPicker(for owner: BenchWindow, multiple: Bool, completion: @escaping ([URL]?) -> Void) -> Bool {
        guard let tape = picker else { return false }
        picker = nil
        guard multiple, let url = owner.web.url,
              owner.server.localPath(url) == "lab/videobench/index.html",
              owner.capture.prepareTape(tape) else {
            completion(nil)
            owner.showError(Tape.Failure.changed)
            return true
        }
        completion(tape.picks.map(\.url))
        return true
    }
}
