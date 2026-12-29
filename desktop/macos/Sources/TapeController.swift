import AppKit
import WebKit

// File-menu operations live outside the web message handler. User-picked
// folders never become web roots, and the local server stays read-only.
@MainActor
final class TapeController {
    private var incoming: Tape.Opened?
    private var picker: (tape: Tape.Opened, playback: [Pick])?
    private var restoring: VMAFJob?
    private var transfer: Progress?
    private var comparison: (panel: NSOpenPanel, reply: (String?, String?) -> Void)?
    private static let operations = DispatchGroup()
    private static let reviewQueue = DispatchQueue(label: "net.ensomnia.videobench.reviews", qos: .userInitiated)

    func cancel() {
        transfer?.cancel()
        transfer = nil
        incoming = nil
        navigating()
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
            panel.message = "Save full copies of the original and both encodes with filenames, settings, cues, measured previews, VMAF and personal ratings when available. Choose a private destination."
        } else if save {
            panel.message = "Choose a destination for a new tape folder. It will contain full copies of the active clips, their filenames, cues and any preview data. Keep it private."
        } else {
            panel.message = "Select a tape or complete worker export containing Tape.json. The verified clips will open in a new window."
        }
        panel.beginSheetModal(for: window) { response in
            if response == .OK, let url = panel.url { chosen(url) }
        }
    }

    private func perform<T>(in owner: BenchWindow, title: String, job: VMAFJob? = nil,
                            operation: @escaping (Progress) throws -> T, failed: ((Error) -> Void)? = nil,
                            done: @escaping (T,Progress) -> Void) {
        guard let window = owner.window, transfer == nil else { failed?(Tape.Failure.invalid); return }
        let p = Progress(totalUnitCount: 0)
        transfer = p
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = "Your original clips and other tapes stay unchanged."
        alert.addButton(withTitle: "Cancel")
        let meter = NSProgressIndicator(frame: NSRect(x: 0, y: 0, width: 280, height: 16))
        if let job {
            p.cancellationHandler = { job.cancel() }
            meter.isIndeterminate = true
            meter.startAnimation(nil)
        } else {
            meter.isIndeterminate = false
            meter.observedProgress = p
        }
        alert.accessoryView = meter
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn { p.cancel() }
        }
        Self.operations.enter()
        let group = Self.operations
        let work: @Sendable () -> Void = {
            let result = Result { try operation(p) }
            group.leave()
            DispatchQueue.main.async { [weak self, weak owner] in
                if window.attachedSheet === alert.window { window.endSheet(alert.window, returnCode: .abort) }
                guard let self, let owner, self.transfer === p else { failed?(Tape.Failure.cancelled); return }
                self.transfer = nil
                if let job {
                    guard self.restoring === job else { return }
                    self.restoring = nil
                    guard !p.isCancelled else { return }
                }
                switch result {
                case let .success(value): done(value,p)
                case let .failure(error):
                    if let failed { failed(p.isCancelled ? Tape.Failure.cancelled : error) }
                    else if !p.isCancelled { owner.showError(error) }
                }
            }
        }
        if let job {
            guard job.start(work) else {
                group.leave()
                transfer = nil
                restoring = nil
                window.endSheet(alert.window, returnCode: .abort)
                owner.showError(NSError(domain: "Tape", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Finish the current local job, then open the tape again."]))
                return
            }
        } else { DispatchQueue.global(qos: .userInitiated).async(execute: work) }
    }

    // Separate from the chooser to exercise the real player in the native test.
    func snapshot(_ owner: BenchWindow, pair: Bool = false, ready: @escaping (Tape.Settings, [String:Pick]) -> Void) {
        guard let url = owner.web.url, owner.server.localPath(url) == "lab/videobench/index.html",
              let sources = owner.capture.tapeFiles else { owner.showError(Tape.Failure.unsupported); return }
        owner.web.callAsyncJavaScript("return await window.groovyTape.snapshot(pair)", arguments:["pair":pair],
                                      in: nil, in: .page) { [weak owner] response in
            guard let owner else { return }
            if case let .success(value) = response, value as? Bool == false {
                owner.showError(Tape.Failure.savedDetails)
                return
            }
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
                    let manifest = saved.appendingPathComponent("Tape.json")
                    var remembered = false
                    if let meta = Pick(manifest), meta.url.path == manifest.path {
                        let labels = settings.members.compactMap { sources[$0]?.label }
                        remembered = owner.appDelegate?.rememberTape(meta, labels: labels) == true
                    }
                    let scoring: String
                    if let run = settings.run {
                        let count = run.tracks.filter { $0.measurement?.vmaf != nil }.count
                        scoring = "VMAF saved for \(count) of \(run.tracks.count) encodes."
                    } else {
                        scoring = settings.vmaf == nil ? "Saved without a VMAF score." : "Full-file VMAF saved."
                    }
                    let alert = NSAlert()
                    alert.messageText = "Tape saved"
                    alert.informativeText = saved.path + "\n\n" + scoring + "\n" +
                        (remembered ? "Reopen this folder from File → Recent Local Tapes." :
                            "Choose this folder in File → Open Local Tape…")
                    alert.addButton(withTitle: "Done")
                    alert.addButton(withTitle: "Show in Finder")
                    alert.beginSheetModal(for:window) { response in
                        if response == .alertSecondButtonReturn { NSWorkspace.shared.activateFileViewerSelecting([saved]) }
                    }
                }
            }
        }
    }

    // A user may confirm known sample levels for a new, named copy.
    // Automatic jobs, web messages and tape restoration cannot opt in.
    func prepareCameraCopy(_ owner: BenchWindow) {
        guard let window = owner.window, window.attachedSheet == nil, transfer == nil,
              restoring == nil else { return }
        guard let source = owner.capture.experimentMaster, source.url.pathExtension.lowercased() == "mp4",
              source.recording == nil else { owner.showError(CameraCopy.Failure.source); return }
        let alert = NSAlert()
        alert.messageText = "Do you know this recording uses limited range?"
        alert.informativeText = "Use this only for a camera MP4 marked full range with limited-range H.264 pictures. Confirm the source uses limited levels (black 16, white 235) with sRGB transfer and BT.709 primaries and matrix. If unsure, cancel.\n\nThe new MP4 will use the confirmed tags and copy the picture and audio data. The original and both decks stay unchanged."
        alert.addButton(withTitle:"Cancel")
        alert.addButton(withTitle:"Confirm Limited Range")
        alert.beginSheetModal(for:window) { response in
            guard response == .alertSecondButtonReturn else { return }
            let panel = NSOpenPanel()
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.canCreateDirectories = true
            panel.allowsMultipleSelection = false
            panel.prompt = "Save Camera Copy"
            panel.message = "Choose a private local folder outside the saved tape for the new MP4."
            panel.beginSheetModal(for:window) { choice in
                guard choice == .OK, let parent = panel.url else { return }
                guard source.current, owner.capture.experimentMaster?.identity == source.identity,
                      !FileManager.default.fileExists(atPath:parent.appendingPathComponent("Tape.json").path)
                else { owner.showError(CameraCopy.Failure.save); return }
                let job = VMAFJob()
                self.restoring = job
                self.perform(in:owner, title:"Verifying the camera recording and copy…", job:job, operation: { _ in
                    try CameraCopy.prepare(source, inside:parent, task:job)
                }, failed: { error in
                    owner.showError(error as? CameraCopy.Failure ?? .verify)
                }) { stage, _ in
                    guard source.current, owner.capture.experimentMaster?.identity == source.identity,
                          let saved = try? stage.publish(), let folder = saved["folder"] as? String
                    else { owner.showError(CameraCopy.Failure.save); return }
                    let output = parent.appendingPathComponent(folder).appendingPathComponent(CameraCopy.name)
                    let done = NSAlert()
                    done.messageText = "Camera copy saved"
                    done.informativeText = output.path + "\n\nThe decoded samples and timing match the original. You confirmed limited range. Choose this copy for A, then encode B again with Source for frame size, fps, color and range before running VMAF."
                    done.addButton(withTitle:"Done")
                    done.addButton(withTitle:"Show in Finder")
                    done.beginSheetModal(for:window) { answer in
                        if answer == .alertSecondButtonReturn { NSWorkspace.shared.activateFileViewerSelecting([output]) }
                    }
                }
            }
        }
    }

    func open(_ owner: BenchWindow) {
        folder(for:owner,save:false) { source in
            self.verifyAndOpen(owner) { try Tape.reopen(source,progress:$0) }
        }
    }

    func openRecent(_ entry: RecentTapes.Entry, in owner: BenchWindow) {
        guard let window = owner.window, window.attachedSheet == nil else { return }
        verifyAndOpen(owner) { try entry.reopen(progress:$0) }
    }

    private func verifyAndOpen(_ owner: BenchWindow, operation: @escaping (Progress) throws -> Tape.Opened) {
        perform(in:owner,title:"Verifying tape files…",operation:operation) { tape,progress in
            guard !progress.isCancelled, let target = owner.appDelegate?.makeWindow() else { return }
            target.tapes.openAfterLoad(tape)
        }
    }

    // Only the verified report returns to the requesting page. Never stage
    // playback copies, expose URLs, or supply the deck picker for this read.
    func compare(_ owner: BenchWindow, reply: @escaping (String?, String?) -> Void) {
        guard let window = owner.window, window.attachedSheet == nil, comparison == nil,
              incoming == nil, picker == nil, restoring == nil, transfer == nil
        else { reply(nil, "Finish the current tape operation first."); return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Compare Tape"
        panel.message = "Choose a saved A/B tape folder to verify and compare its report. Your current clips will stay open."
        comparison = (panel, reply)
        func finish(_ text: String? = nil, error: String? = nil) {
            guard self.comparison?.panel === panel else { return }
            self.comparison = nil
            reply(text, error)
        }
        panel.beginSheetModal(for: window) { response in
            guard self.comparison?.panel === panel else { return }
            guard response == .OK, let source = panel.url else { finish(); return }
            self.perform(in: owner, title: "Verifying comparison tape…", operation: { progress in
                let tape = try Tape.reopen(source, progress: progress)
                let manifest = tape.manifest
                guard tape.queue == nil, manifest.format == "groovy-tape/1",
                      manifest.settings.sides == ["a","b"], manifest.settings.run == nil
                else { throw Tape.Failure.unsupported }
                let data = try JSONEncoder().encode(tape.transfer)
                guard tape.current else { throw Tape.Failure.changed }
                return String(decoding: data, as: UTF8.self)
            }, failed: { error in
                // Filesystem errors may include the chosen directory.
                switch error {
                case Tape.Failure.cancelled: finish()
                case Tape.Failure.unsupported: finish(error: "Choose one saved A/B tape without a queue or two-encode run.")
                case Tape.Failure.changed: finish(error: Tape.Failure.changed.localizedDescription)
                default: finish(error: Tape.Failure.invalid.localizedDescription)
                }
            }) { text, progress in
                finish(progress.isCancelled ? nil : text)
            }
        }
    }

    // Use WebKit's normal file input so the native reader, playback, and
    // quality paths receive the same files as an explicit deck selection.
    func openAfterLoad(_ tape: Tape.Opened) { incoming = tape }

    func navigating() {
        // Invalidate even a reload of the same URL. A late completion must
        // neither reply twice nor settle a new comparison on the next page.
        if let request = comparison {
            comparison = nil
            if let transfer { transfer.cancel() } else { request.panel.cancel(nil) }
            request.reply(nil, nil)
        }
        restoring?.cancel()
        restoring = nil
        picker = nil
    }

    func loaded(_ owner: BenchWindow) {
        guard let tape = incoming else { return }
        incoming = nil
        // Check markers off the main thread. A regular tape needs no FFmpeg
        // process and can reopen even when another window is scoring.
        let job = VMAFJob()
        restoring = job
        let check = DispatchWorkItem {
            let candidate = tape.picks.contains(where: PlaybackCopy.isCandidate)
            DispatchQueue.main.async { [weak self, weak owner] in
                guard let self, let owner, self.restoring === job else { return }
                guard candidate else {
                    self.restoring = nil
                    self.receive(tape, playback: tape.picks, in: owner)
                    return
                }
                self.perform(in: owner, title: "Preparing AV1 playback for this tape…", job: job, operation: { progress in
                    try tape.picks.map { pick in
                        guard !progress.isCancelled else { throw Tape.Failure.cancelled }
                        return try PlaybackCopy.prepare(pick, task: job)
                    }
                }) { playback, _ in
                    self.receive(tape, playback: playback, in: owner)
                }
            }
        }
        DispatchQueue.global(qos: .userInitiated).async(execute: check)
    }

    private func receive(_ tape: Tape.Opened, playback: [Pick], in owner: BenchWindow) {
        guard let url = owner.web.url, owner.server.localPath(url) == "lab/videobench/index.html",
              tape.current, playback.allSatisfy({ $0.current }),
              let data = try? JSONEncoder().encode(tape.transfer),
              let text = String(data:data, encoding:.utf8) else { owner.showError(Tape.Failure.invalid); return }
        // The archive manifest and its digests always describe the originals.
        // Send only the byte counts of local replacements, keyed by tape slot.
        var copies = [String:Int]()
        for pick in playback where pick.original != nil {
            let slot = pick.source.url.deletingPathExtension().lastPathComponent.lowercased()
            copies[slot] = pick.size
        }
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
            return window.groovyTape?.prepare(json, copies) === true;
            """
        owner.web.callAsyncJavaScript(prepare, arguments:["json":text, "copies":copies],
                                      in:nil, in:.page) { [weak owner] result in
            guard let owner else { return }
            guard case let .success(ok) = result, ok as? Bool == true else {
                owner.showError(Tape.Failure.invalid)
                return
            }
            self.picker = (tape, playback)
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
        guard let (tape, playback) = picker else { return false }
        picker = nil
        guard multiple, let url = owner.web.url,
              owner.server.localPath(url) == "lab/videobench/index.html",
              owner.capture.prepareTape(tape, playback: playback) else {
            completion(nil)
            owner.showError(Tape.Failure.changed)
            return true
        }
        if let meta = tape.checks.first {
            owner.appDelegate?.rememberTape(meta, labels: tape.picks.map(\.label))
        }
        completion(playback.map(\.url))
        return true
    }
}
