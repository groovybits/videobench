// SPDX-License-Identifier: LGPL-2.1-or-later
import SwiftUI
import WebKit

/// Only a native user action can start a socket. The page never sees receiver
/// settings. Each tuner has its own socket, rolling buffer and recording.
@MainActor
final class LiveInput: ObservableObject {
    weak var owner: BenchWindow?
    let side: String
    init(side: String) {
        self.side = side
        address = side == "a" ? "127.0.0.1:5000" : "127.0.0.1:5001"
    }
    let receiver = ArrivalReceiver()
    let stream = StreamReceiver()
    @Published var endpoint = ""
    @Published var retryOnce = false
    @Published private(set) var receipt: StreamReceipt?
    @Published private(set) var progress: StreamProgress?
    @Published private(set) var rates = [Int]()
    @Published private(set) var clientKind: String?
    @Published private(set) var started = Date()
    var isClient: Bool { mode != "udp" && mode != "rtp" }
    var sampleURL: URL? { clientKind == nil ? receiver.sampleURL : stream.sampleURL }
    var sampleLease: AnyObject? { clientKind == nil ? receiver.sampleLease : stream.sampleLease }
    var showingClient: Bool { running || report != nil || receipt != nil || progress != nil ? clientKind != nil : isClient }

    @Published var mode = "udp"
    @Published var address = "127.0.0.1:5000"
    @Published var interface = ""
    @Published var sender = ""
    @Published var ratePID = ""
    @Published var seconds = 5
    @Published var continuous = true
    @Published private(set) var monitoring = false
    @Published private(set) var stopping = false
    @Published var reel = SignalReel.spts
    private var signal: LiveSignal?
    private var sending: Task<Void, Never>?
    private weak var waitingFor: LiveInput?
    @Published private(set) var running = false
    @Published var alarmLimitMS = 50
    private(set) var alarms = ArrivalAlarms(limitMS: 50)
    @Published private(set) var arrivalDisplay = ArrivalDisplay()
    var report: ArrivalReport? { arrivalDisplay.latest }
    func toggleFreeze() { arrivalDisplay.toggleFreeze() }
    @Published private(set) var runID = UUID()
    @Published private(set) var duration = 5
    @Published private(set) var message = "Ready. Start only on a feed you have permission to receive."
    @Published private(set) var warning = false

    var multicast: Bool {
        guard let first = Int(address.trimmingCharacters(in: .whitespaces)
            .split(separator: ".").first ?? "") else { return false }
        return (224...239).contains(first)
    }
    var arguments: [String] {
        func clean(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
        var args = ["--listen", clean(address), "--mode", mode]
        if !continuous { args += ["--seconds", String(seconds)] }
        if multicast { args += ["--interface", clean(interface)] }
        if !clean(sender).isEmpty { args += ["--source", clean(sender)] }
        return args
    }
    var hasSample: Bool { sampleURL != nil && !running }
    var packets: Int { report?.ts_packets ?? progress?.packets ?? receipt?.packets ?? 0 }
    var bitrate: Double { report?.bitrate ?? Double(progress?.bitrate_bps ?? 0) }
    private var publishing = false
    private var changed = false

    // Send only numeric activity to the bundled player while the tuner is
    // tucked away. A stalled web view cannot queue a history of snapshots.
    func publishStatus() {
        guard let owner, !owner.isLive, let url = owner.web.url,
              owner.server.localPath(url) == "lab/videobench/index.html" else { return }
        if publishing { changed = true; return }
        publishing = true
        let details: [String: Any] = ["side": side, "running": running, "packets": packets, "bitrate": bitrate]
        owner.web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('studio-tuner', {detail}));",
                                      arguments: ["detail": details], in: nil, in: .page) { [weak self] _ in
            guard let self else { return }
            self.publishing = false
            if self.changed { self.changed = false; self.publishStatus() }
        }
    }
    var testInterface: String? {
        multicast ? interface.trimmingCharacters(in: .whitespacesAndNewlines) : nil
    }
    var testOnLAN: Bool {
        guard let testInterface else { return false }
        return !testInterface.isEmpty && testInterface != "127.0.0.1"
    }

    private var loopbackPort: UInt16? {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let port = UInt16(text.split(separator: ":").last ?? ""), port >= 1024,
              text == "127.0.0.1:\(port)" else { return nil }
        return port
    }

    fileprivate func pairTestIssue(with other: LiveInput) -> String? {
        if running || other.running {
            if (running && monitoring) || (other.running && other.monitoring) {
                return "Discard empty listeners before testing. Use Stop & keep sample to compare incoming feeds."
            }
            return "Captures continue in the background. Compare once both recordings are ready."
        }
        if hasSample || other.hasSample {
            let deck = (hasSample ? side : other.side).uppercased()
            return "Capture the other deck to compare, or save and clear deck \(deck) before testing both."
        }
        guard !isClient, !other.isClient, let first = loopbackPort, let second = other.loopbackPort,
              first != second else {
            return "Use UDP or RTP on two different local ports, such as 127.0.0.1:5000 and 127.0.0.1:5001."
        }
        return nil
    }

    /// Only the native pair button can request this. Use each tuner's existing
    /// loopback settings and leave any recording or active receiver untouched.
    @discardableResult
    func startPairTest(with other: LiveInput) -> Bool {
        guard let owner, owner.isLive, owner.live === self, owner.liveB === other, other.owner === owner,
              pairTestIssue(with: other) == nil else { return false }
        start(test: true)
        guard running else { return false }
        other.start(test: true)
        guard other.running else {
            cancel()
            warning = true
            message = "Could not start the test on deck B. \(other.message)"
            return false
        }
        // Receiver callbacks also run on the main actor. Neither can publish a
        // progress row until both start calls and this pairing have completed.
        waitingFor = other
        other.waitingFor = self
        return true
    }

    @Published private(set) var destination: URL?
    @Published private(set) var wholeTake: WholeTake?

    func recordToDisk() {
        guard continuous, !isClient, !running, let window = owner?.tuner,
              window.attachedSheet == nil else { return }
        let selection = runID, options = arguments, pid = ratePID
        let panel = NSSavePanel()
        panel.title = "Record incoming TS to a new file"
        panel.nameFieldStringValue = "Live-\(side.uppercased())-\(UUID().uuidString.prefix(8)).ts"
        panel.prompt = "Record"
        panel.message = "Choose a new local .ts file. Recording stops early to keep 72 MiB free on that volume. The monitor keeps running and its sample stays separate."
        panel.beginSheetModal(for: window) { [weak self] result in
            guard result == .OK, let url = panel.url, let self,
                  self.runID == selection, self.arguments == options, self.ratePID == pid else { return }
            self.start(recordTo: url)
        }
    }

    func revealWholeTake(_ selected: WholeTake, run: UUID, reveal: (URL) -> Void = { NSWorkspace.shared.activateFileViewerSelecting([$0]) }) {
        guard !running, owner?.isLive == true, runID == run, wholeTake === selected else { return }
        guard selected.current else {
            wholeTake = nil
            warning = true
            message = "The saved recording changed. Choose the file again in MPEG-TS."
            return
        }
        reveal(selected.url)
    }

    func useWholeTake(_ selected: WholeTake, packetsOnly: Bool) {
        guard !running, let owner, owner.isLive, wholeTake === selected else { return }
        guard selected.current else {
            wholeTake = nil
            warning = true
            message = "The saved recording changed. Choose the file again in MPEG-TS."
            return
        }
        guard !packetsOnly || selected.canScanWholeFile else {
            warning = true
            message = "Packet scans support TS files up to 256 MiB. Open a program or scan the rolling sample."
            return
        }
        owner.recording.prepare(selected.url, lease: selected, packetsOnly: packetsOnly, side: side)
        owner.closeTuner(load: true)
    }

    func start(test: Bool = false, allowLAN: Bool = false, recordTo: URL? = nil) {
        guard owner?.isLive == true, !running, !test || !isClient else { return }
        let monitor = !test && continuous
        guard recordTo == nil || (monitor && !isClient) else { return }
        let window = monitor ? 30 : test ? LiveSignal.captureSeconds : seconds
        do {
            if isClient {
                try stream.start(protocolName: mode, endpoint: endpoint.trimmingCharacters(in: .whitespacesAndNewlines),
                                 seconds: window, retry: retryOnce, monitor: monitor,
                                 onUpdate: { [weak self] stats in self?.update(stats) }) { [weak self] result in
                    self?.finishStream(result)
                }
                receiver.discard()
            } else {
                let source = test ? try LiveSignal(reel: reel, mode: mode,
                    address: address.trimmingCharacters(in: .whitespacesAndNewlines),
                    interface: testInterface, allowLAN: allowLAN) : nil
                var options = source?.arguments ?? arguments
                let pid = ratePID.trimmingCharacters(in: .whitespacesAndNewlines)
                if !pid.isEmpty { options += ["--pid", pid] }
                try receiver.start(arguments: options, monitor: monitor, recordTo: recordTo, onUpdate: { [weak self] data in
                    self?.update(data)
                }, completion: { [weak self] result in
                    self?.finish(result)
                })
                signal = source
                stream.discard()
            }
            receipt = nil
            progress = nil
            rates = []
            destination = recordTo
            wholeTake = nil
            monitoring = monitor
            stopping = false
            started = Date()
            clientKind = isClient ? mode : nil
            runID = UUID()
            duration = window
            setReport(nil)
            running = true
            message = test ? "Opening receiver before sending the test tape…" :
                isClient ? "Receiving and checking the stream…" : "Opening receiver…"
            warning = false
        } catch {
            warning = true
            message = error.localizedDescription
        }
    }

    private func update(_ data: StreamProgress) {
        progress = data
        publishStatus()
        if rates.count == 30 { rates.removeFirst() }
        rates.append(data.bitrate_bps)
        if !stopping {
            message = data.packets > 0 ? "Monitoring MPEG-TS." : "Waiting for MPEG-TS…"
        }
    }

    // Update even while the panel is closed. Both progress and final
    // snapshots may contain new complete windows. A new run starts at zero.
    private func setReport(_ data: ArrivalReport?) {
        if let data { alarms.observe(data) }
        else { alarms = ArrivalAlarms(limitMS: alarmLimitMS) }
        arrivalDisplay.update(data)
    }

    private func update(_ data: ArrivalReport) {
        setReport(data)
        publishStatus()
        guard !stopping else { return }
        if destination != nil {
            if let r = data.recording, let why = r.earlyMessage, ["saved", "empty"].contains(r.state) {
                warning = true
                let result = r.state == "saved" ? "Saved the recorded part." : "No recording was saved."
                message = "\(why) \(result) Monitoring continues."
                return
            }
            let writing = data.recording?.state == "writing"
            warning = !writing
            message = writing ? "Recording incoming TS." :
                "Recording interrupted. Check the partial file. The monitor is still running."
            return
        }
        guard signal != nil else {
            if data.received == 0 {
                let stop = monitoring ? "Discard" : "Cancel capture"
                message = "Receive only · 0 packets. Start a sender or choose \(stop), then Send & capture for a test."
            } else if data.accepted == 0 {
                message = "Datagrams arrived but no TS packets passed. Check the sender filter and transport."
            } else {
                message = data.bitrate == 0 ? "Waiting for more packets…" : "Receiving MPEG-TS."
            }
            return
        }
        // Start paired senders only after both helpers confirm their binds.
        if let other = waitingFor {
            guard other.report != nil else {
                message = "Waiting for deck \(other.side.uppercased()) to open its receiver…"
                return
            }
            waitingFor = nil
            other.waitingFor = nil
            other.sendSignal()
        }
        sendSignal()
    }

    private func sendSignal() {
        guard let signal else { return }
        message = "\(signal.reel.rawValue) test · received \(packets) of \(signal.bytes.count / 188) packets"
        guard sending == nil else { return }
        // The first progress row confirms the bind and any membership join.
        sending = Task { [weak self] in
            do {
                try await signal.send()
            } catch {
                guard let self, self.signal === signal else { return }
                self.cancel()
                self.message = error.localizedDescription
                self.warning = true
            }
        }
    }

    private func stopSignal() {
        if let other = waitingFor {
            waitingFor = nil
            other.waitingFor = nil
            other.cancel()
            other.warning = true
            other.message = "Paired test stopped before sending. Check deck \(side.uppercased())."
        }
        sending?.cancel()
        sending = nil
        signal = nil
    }

    private func finishStream(_ result: Result<StreamReceipt, Error>) {
        defer { publishStatus() }
        running = false
        stopping = false
        switch result {
        case .failure(let error):
            warning = true
            receipt = (error as? StreamFailure)?.receipt
            if receipt?.protocolName == "hls" && receipt?.stop == "duration" {
                message = "Could not verify that the whole HLS segments fit. Audio may start before the picture. Try a longer capture."
            } else {
                message = error.localizedDescription
            }
        case .success(let data):
            let short = monitoring && data.retainedAttempt == nil ? nil : data.shortSRTMessage(window: duration)
            warning = short != nil
            receipt = data
            message = short ?? (data.retries == 0 ? "Recording verified. Ready to load." :
                "Reconnected. Only the second attempt contributed to the verified recording.")
        }
    }

    private func finish(_ result: Result<ArrivalReport, Error>) {
        defer { publishStatus() }
        let target = destination
        destination = nil
        let test = signal
        stopSignal()
        running = false
        stopping = false
        switch result {
        case .failure(let error):
            setReport(nil)
            message = target == nil ? error.localizedDescription :
                "Recording could not be verified. Check the destination and any partial file."
            warning = true
        case .success(let data):
            setReport(data)
            if let target, let rec = data.recording, rec.state == "empty", let why = rec.earlyMessage {
                warning = true
                message = "\(why) No media was saved to \(target.lastPathComponent). Check the sample separately."
                return
            }
            if let target, data.accepted > 0 {
                wholeTake = WholeTake(target, report: data)
                if wholeTake != nil, let why = data.recording?.earlyMessage {
                    warning = true
                    message = "\(why) Saved only the recorded part to \(target.lastPathComponent). The sample may include later packets."
                    return
                }
                warning = wholeTake == nil
                message = warning ? "Recording incomplete or changed. Check the file and any .partial. The sample is separate." :
                    "Saved \(target.lastPathComponent). The latest sample is separate."
                return
            }
            warning = data.accepted == 0 || !(data.stop == "deadline" || data.stop == "stopped")
            if data.accepted == 0 {
                if data.received > 0 {
                    message = "No MPEG-TS accepted. Check the sender, 188-byte framing and RTP payload type 33."
                } else if test != nil {
                    message = "No test packets arrived. Check the receiver address, port and interface."
                } else {
                    message = "No datagrams arrived. Check the sender and port, or use Send & capture on 127.0.0.1."
                }
            } else if let test {
                let exact = sampleURL.flatMap { try? Data(contentsOf: $0) } == test.bytes
                warning = warning || !exact
                let name = test.reel.rawValue
                message = exact ? "\(name) test complete. All \(data.ts_packets) packets match the bundled test tape." :
                    "\(name) test differs from the original. Inspect the recording for missing or reordered packets."
            } else {
                let size = String(format: "%.2f MiB", Double(data.sample_bytes) / 1_048_576)
                if data.continuous {
                    message = "Stopped. Kept the latest \(size) of MPEG-TS."
                    return
                }
                let stop = data.stop == "sample-limit" ? "Sample size limit reached." :
                    data.stop == "input-limit" ? "Input limit reached." : "Capture complete."
                message = "\(stop)  \(size) ready for file analysis."
            }
        }
    }

    func stop() {
        guard running, monitoring, !stopping else { return }
        stopping = true
        message = destination == nil ? "Finishing the latest sample…" : "Finishing the recording and sample…"
        if showingClient { stream.stop() } else { receiver.stop() }
    }

    func cancel() {
        guard running else { return }
        stopSignal()
        receiver.cancel()
        stream.cancel()
        clientKind = nil
        running = false
        monitoring = false
        stopping = false
        progress = nil
        rates = []
        setReport(nil)
        warning = false
        message = destination == nil ? "Cancelled. No partial recording was kept." :
            "Recording interrupted. Check for a .partial file at the destination."
        destination = nil
        wholeTake = nil
        publishStatus()
    }

    func clear() {
        destination = nil
        wholeTake = nil
        stopSignal()
        receiver.discard()
        stream.discard()
        receipt = nil
        progress = nil
        rates = []
        monitoring = false
        stopping = false
        clientKind = nil
        setReport(nil)
        running = false
        message = "Cleared. Start a new capture when ready."
        warning = false
    }

    func open(packetsOnly: Bool, both: Bool = false) {
        guard let sample = sampleURL, let lease = sampleLease, let owner, owner.isLive, !running else { return }
        owner.recording.prepare(sample, lease: lease, packetsOnly: packetsOnly, timing: report?.timingJSON,
                                side: both ? "both" : side)
        owner.closeTuner(load: true)
    }

    func saveTiming() {
        guard hasSample, let json = report?.timingJSON,
              let window = owner?.tuner, window.attachedSheet == nil else { return }
        let panel = NSSavePanel()
        panel.title = "Save receiver timing"
        panel.nameFieldStringValue = "Live sample.iat.json"
        panel.message = "Keep this timing report with the saved TS. Open both in MPEG-TS to follow packet arrivals."
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let target = panel.url else { return }
            do {
                guard target.pathExtension.lowercased() == "json",
                      try target.deletingLastPathComponent().resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true
                else { throw CocoaError(.fileWriteInvalidFileName) }
                try Data(json.utf8).write(to: target, options: .withoutOverwriting)
                self?.warning = false
                self?.message = "Timing saved. Keep the matching TS with it."
            } catch {
                self?.warning = true
                self?.message = "Choose a new .json name on a local disk with free space."
            }
        }
    }

    func save() {
        guard let sample = sampleURL, let lease = sampleLease,
              let window = owner?.tuner, window.attachedSheet == nil else { return }
        let panel = NSSavePanel()
        panel.title = "Save the received MPEG-TS packets"
        panel.nameFieldStringValue = "Live sample.ts"
        panel.message = "Save the sample to a new local file. It can contain private broadcast metadata."
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let target = panel.url else { return }
            do {
                guard target.pathExtension.lowercased() == "ts",
                      try target.deletingLastPathComponent().resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true
                else { throw CocoaError(.fileWriteInvalidFileName) }
                // Use exclusive creation. Do not replace a previous recording.
                try withExtendedLifetime(lease) { try FileManager.default.copyItem(at: sample, to: target) }
                self?.warning = false
                self?.message = "Recording saved. Open either deck to analyze it again."
            } catch {
                self?.warning = true
                self?.message = "Could not save. Choose a new .ts name on a local disk with free space."
            }
        }
    }
}

/// One picker per explicit load. Each playable deck retains its own original
/// TS through Pick, even if the other tuner is loaded or restarted later.
@MainActor
final class LiveRecording {
    private var lease: AnyObject?
    // Readiness, click errors and timeouts can outlive the selection.
    private var selectionID = UUID()
    private var pending: URL?
    private var pair: [Pick]?
    private var secondTiming: String?
    func preparePair(_ a: Pick, _ b: Pick, timingA: String?, timingB: String?) {
        prepare(a.url, lease: a as AnyObject, packetsOnly: false, timing: timingA, side: "pair")
        pair = [a,b]
        secondTiming = timingB
    }
    private var packetsOnly = false
    private var waiting = false
    private var timing: String?
    private var side = "a"
    func prepare(_ url: URL, lease: AnyObject, packetsOnly: Bool, timing: String? = nil, side: String = "a") {
        clear()
        self.side = side
        self.timing = timing
        self.lease = lease
        self.pending = url
        self.packetsOnly = packetsOnly
    }
    func clear() { selectionID = UUID(); waiting = false; pending = nil; lease = nil; timing = nil; pair = nil; secondTiming = nil }
    func loaded(_ owner: BenchWindow) {
        guard pending != nil, !waiting, let url = owner.web.url,
              owner.server.localPath(url) == "lab/videobench/index.html" else { return }
        let selection = selectionID
        let ready = """
            if (!window.groovyTape) await new Promise(resolve => {
                const done = () => {
                    clearTimeout(timer);
                    window.removeEventListener('groovytapeready', done);
                    resolve();
                };
                const timer = setTimeout(done, 5000);
                window.addEventListener('groovytapeready', done);
            });
            if (window.groovyTape && paired) {
                document.getElementById('live-pair').arrivalReports = {a: timingJSON, b: timingB};
            } else if (window.groovyTape && timingJSON) {
                window.dispatchEvent(new CustomEvent('studio-arrival', { detail: timingJSON }));
            }
            return !!window.groovyTape;
            """
        owner.web.callAsyncJavaScript(ready, arguments: ["timingJSON": timing ?? "", "timingB": secondTiming ?? "", "paired": pair != nil], in: nil, in: .page) { [weak self, weak owner] response in
            guard let self, self.selectionID == selection, self.pending != nil, !self.waiting, let owner else { return }
            guard case .success(let ok) = response, ok as? Bool == true,
                  owner.web.url == url, !owner.isLive else { self.refused(owner); return }
            self.waiting = true
            // Make a fresh native WebKit user gesture after the module is ready.
            let deck = self.side == "b" ? "b" : "a"
            let id = self.pair != nil ? "live-pair" : self.packetsOnly ? "ts-scan-" + deck : self.side == "both" ? "live-both" : deck
            let action = "document.getElementById('\(id)').click()"
            owner.web.evaluateJavaScript(action) { _, error in
                if error != nil, self.selectionID == selection, self.waiting { self.refused(owner) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak owner] in
                guard let self, self.selectionID == selection, self.waiting, let owner else { return }
                self.refused(owner)
            }
        }
    }
    private func refused(_ owner: BenchWindow) {
        clear()
        owner.showError(NSError(domain: "Recording", code: 1, userInfo:
            [NSLocalizedDescriptionKey: "Could not open the recording. Save the TS from Live and choose it on a deck."]))
    }
    func supplyPicker(for owner: BenchWindow, multiple: Bool, completion: @escaping ([URL]?) -> Void) -> Bool {
        guard waiting, let sample = pending else { return false }
        waiting = false
        pending = nil
        guard multiple == (pair != nil || (side == "b" && !packetsOnly)), let window = owner.window, let url = owner.web.url, !owner.isLive,
              owner.server.localPath(url) == "lab/videobench/index.html" else { completion(nil); return true }
        if let take = lease as? WholeTake, !take.current || take.url != sample {
            completion(nil)
            clear()
            return true
        }
        if let pair {
            clear()
            owner.capture.importTransport(pair.map { $0.url }, in: window, pair: pair, completion: completion)
        } else if packetsOnly {
            completion([sample])
        } else if let take = lease as? WholeTake {
            // Bind the exact saved file before the asynchronous program picker.
            guard let source = Pick(sample, retaining: take), take.current else {
                completion(nil)
                clear()
                return true
            }
            owner.capture.importTransport([source.url], in: window, recorded: source, completion: completion)
        }
        else if let source = Pick(sample, retaining: lease) {
            owner.capture.importTransport([source.url], in: window, demo: source, both: side == "both", completion: completion)
        } else { completion(nil) }
        return true
    }
}

extension LiveInput {
    // Both leases travel with their original TS. Closing or clearing a tuner
    // after import must never turn the other deck into a copy of this one.
    func openPair(with other: LiveInput) {
        guard let owner, owner.isLive, owner.live === self, owner.liveB === other,
              hasSample, other.hasSample, let first = sampleURL, let second = other.sampleURL,
              let left = sampleLease, let right = other.sampleLease,
              let a = Pick(first, retaining: left), let b = Pick(second, retaining: right) else {
            message = "Both tuners need a finished recording. Check the packet counts and try again."
            warning = true
            return
        }
        owner.recording.preparePair(a, b, timingA: report?.timingJSON, timingB: other.report?.timingJSON)
        owner.closeTuner(load: true)
    }
}

struct TunerPanel: View {
    @ObservedObject var a: LiveInput
    @ObservedObject var b: LiveInput
    @State var active: String
    private let mint = Color(red: 0.54, green: 0.92, blue: 0.81)

    private func channel(_ input: LiveInput) -> some View {
        let selected = input.side == active
        let waiting = input.running && input.packets == 0
        let silent = input.running && input.alarms.silent
        let state = input.running ? (waiting ? "WAITING" : silent ? "QUIET" : "LIVE") :
            input.hasSample ? "READY" : input.warning ? "CHECK" : "IDLE"
        return Button {
            active = input.side
        } label: {
            HStack(spacing: 8) {
                Circle().fill(waiting || silent || input.warning ? .orange : input.running ? mint : .gray)
                    .frame(width: 7, height: 7)
                Text("Deck " + input.side.uppercased()).fontWeight(.bold)
                Text(state).font(.caption)
                Spacer(minLength: 0)
                if input.running {
                    Text(String(format: "%.2f Mb/s", input.bitrate / 1e6)).monospacedDigit()
                } else {
                    Text(input.mode.uppercased()).foregroundStyle(.secondary)
                }
            }
            .lineLimit(1).padding(10)
            .background(mint.opacity(selected ? 0.12 : 0.02), in: RoundedRectangle(cornerRadius: 7))
            .overlay(RoundedRectangle(cornerRadius: 7).stroke(selected ? mint : .gray.opacity(0.4)))
            .contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(selected ? .isSelected : [])
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                Label("Live tuner", systemImage: "antenna.radiowaves.left.and.right")
                    .font(.system(size: 19, weight: .semibold))
                channel(a)
                channel(b)
                Button("Back to decks") { a.owner?.closeTuner() }
                    .help("Both tuners keep running. Reopen either tuner to stop it.")
            }.padding(.horizontal, 22).padding(.top, 14)
            HStack(spacing: 12) {
                if a.hasSample && b.hasSample {
                    Button("Compare captures") { a.openPair(with: b) }
                        .foregroundStyle(Color.black)
                        .help("Load A’s recording on deck A and B’s recording on deck B.")
                    Text("Use each deck’s own recording.").foregroundStyle(.secondary)
                } else {
                    let issue = a.pairTestIssue(with: b)
                    Button("Test A and B") { a.startPairTest(with: b) }
                        .foregroundStyle(Color.black)
                        .disabled(issue != nil)
                        .help("Send and record each deck’s selected test tape for five seconds on this Mac only.")
                    Text(issue ?? "Send and record for 5 s on this Mac only · A \(a.reel.rawValue) / B \(b.reel.rawValue)")
                        .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .buttonStyle(.borderedProminent).tint(mint)
            .padding(.horizontal, 22).padding(.top, 8)
            LivePanel(live: active == "a" ? a : b).id(active)
        }
        .background(Color(red: 0.04, green: 0.075, blue: 0.095))
        .environment(\.colorScheme, .dark)
    }
}

private struct RecordingDestination: View {
    let destination: URL
    @State private var freeBytes: Int64?

    var body: some View {
        VStack(alignment: .leading) {
            Text("Recording destination").font(.caption)
            Text(verbatim: destination.path).textSelection(.enabled)
            if let freeBytes {
                Text("\(ByteCountFormatter.string(fromByteCount: freeBytes, countStyle: .file)) free on destination volume")
            } else {
                Text("Destination free space unavailable")
            }
        }
        .task {
            while !Task.isCancelled {
                let bytes = await WholeTake.destinationFreeBytes(destination)
                guard !Task.isCancelled else { return }
                freeBytes = bytes
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }
}

private struct LivePanel: View {
    @ObservedObject var live: LiveInput
    @State private var confirmLAN = false
    @State private var pendingTake: WholeTake?
    private let mint = Color(red: 0.54, green: 0.92, blue: 0.81)
    private let quiet = Color(red: 0.70, green: 0.79, blue: 0.82)
    private let ink = Color(red: 0.04, green: 0.075, blue: 0.095)
    private let surface = Color(red: 0.115, green: 0.166, blue: 0.205)

    private var hint: String {
        switch live.mode {
        case "hls": return "HTTPS media playlist · unencrypted .ts segments"
        case "rtsp": return "RTSP/1.0 · MPEG-TS over TCP · payload type 33"
        case "srt": return "SRT caller · unencrypted · trusted networks only"
        case "rtp": return "MPEG-TS over RTP · payload type 33"
        default: return "MPEG-TS over UDP · 188-byte packets"
        }
    }
    private var placeholder: String {
        switch live.mode {
        case "hls": return "https://example.org/stream/index.m3u8"
        case "rtsp": return "rtsp://192.0.2.1:554/channel"
        default: return "srt://192.0.2.1:9000"
        }
    }
    private var fields: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 15) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Transport")
                    Picker("Transport", selection: $live.mode) {
                        Text("UDP").tag("udp")
                        Text("RTP").tag("rtp")
                        Text("HLS").tag("hls")
                        Text("RTSP").tag("rtsp")
                        Text("SRT").tag("srt")
                    }.labelsHidden().frame(width: 106)
                    .onChange(of: live.mode) { _, _ in
                        live.endpoint = ""
                        live.retryOnce = false
                    }
                }
                if live.isClient {
                    entry("Stream address · no sign-in or query parameters", placeholder, $live.endpoint)
                    Toggle("Retry once", isOn: $live.retryOnce).toggleStyle(.checkbox)
                        .help("Try once more after a disconnect, timeout or expired live segment. Attempts are never combined.")
                } else {
                    entry(live.multicast ? "Multicast group · IPv4:port" : "Local or multicast IPv4:port",
                          live.side == "a" ? "127.0.0.1:5000" : "127.0.0.1:5001", $live.address)
                    if live.multicast {
                        entry("Local interface", "IPv4 address", $live.interface).frame(width: 143)
                    }
                    entry("Sender filter · optional", "Any first valid sender", $live.sender)
                        .help("Restrict to an exact sender IPv4 address and port.")
                    entry("PID · optional", "0–8191", $live.ratePID).frame(width: 100)
                        .help("Enter one decimal PID to inspect its packet and TS payload rates. All PIDs are recorded.")
                }
            }.disabled(live.running)
            HStack {
                Picker("Capture", selection: $live.continuous) {
                    Text("Continuous").tag(true)
                    Text("Timed").tag(false)
                }.pickerStyle(.segmented).labelsHidden().fixedSize().disabled(live.running)
                if !live.continuous {
                    Stepper(value: $live.seconds, in: 1...30) {
                        Text("\(live.seconds) s").monospacedDigit().frame(width: 37, alignment: .leading)
                    }.fixedSize().disabled(live.running)
                }
                Text(hint).lineLimit(1)
                Spacer()
                Text(live.continuous ? (live.isClient ? "Keep up to 30 s · 32 MiB" : "Sample: latest 32 MiB") :
                        "Up to 32 MiB")
            }.foregroundStyle(quiet)
            if !live.isClient {
                Divider()
                HStack(spacing: 12) {
                    Picker("Alarm if peak IAT exceeds", selection: $live.alarmLimitMS) {
                        ForEach([1, 2, 5, 10, 20, 50, 100, 250, 500], id: \.self) { limit in
                            Text("\(limit) ms").tag(limit)
                        }
                    }.fixedSize().disabled(live.running)
                    .help("Set before capture. The alarm resets when a measured peak falls to or below this limit.")
                    Text("UDP/RTP · Silence means 1 s without accepted datagrams. The sender may have paused.")
                        .foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 12) {
                    Picker("Test Tapes", selection: $live.reel) {
                        ForEach(SignalReel.allCases, id: \.self) { reel in
                            Text(reel.rawValue).tag(reel)
                        }
                    }.pickerStyle(.segmented).fixedSize()
                    Text(live.testOnLAN ? "5 s · LAN multicast · TTL 1" :
                        live.multicast && live.testInterface?.isEmpty == true ? "Enter an interface to test multicast" :
                        "5 s · This Mac only · TTL 0")
                        .foregroundStyle(live.testOnLAN ? .orange : quiet)
                    Spacer()
                    Button {
                        if live.testOnLAN { confirmLAN = true }
                        else { live.start(test: true) }
                    } label: {
                        Label(live.testOnLAN ? "Test on LAN…" : "Send & capture", systemImage: "waveform")
                    }
                    .help("Stream a bundled 5-second test tape to the address above. The test sets its own sender and a 6-second capture.")
                    .alert("Stream this test tape on the local network?", isPresented: $confirmLAN) {
                        Button("Cancel", role: .cancel) {}
                        Button("Send & capture") { live.start(test: true, allowLAN: true) }
                    } message: {
                        Text("Send the bundled \(live.reel.rawValue) over \(live.mode.uppercased()) to \(live.address) via \(live.interface) for 5 seconds (TTL 1). Use only a group you have permission to test.")
                    }
                }.disabled(live.running)
            }
        }
        .font(.system(size: 12, weight: .medium))
        .padding(15).background(surface, in: RoundedRectangle(cornerRadius: 10))
    }
    private func entry(_ name: String, _ hint: String, _ text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(name)
            TextField(name, text: text, prompt: Text(hint)).labelsHidden()
                .font(.system(size: 12, design: .monospaced)).textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
        }
    }
    private var receiveLabel: String {
        if !live.isClient { return live.continuous ? "Listen only" : "Timed receive only" }
        return live.continuous ? "Start monitoring" : live.hasSample ? "New capture" : "Start capture"
    }

    private var status: some View {
        HStack(spacing: 15) {
            VStack(alignment: .leading, spacing: 7) {
                Text(live.message).font(.callout).foregroundStyle(live.warning ? .orange : quiet)
                    .fixedSize(horizontal: false, vertical: true)
                if let summary = live.arrivalDisplay.recordingSummary(selected: live.wholeTake) {
                    Text(summary + " (32 MiB max)").monospacedDigit().fixedSize(horizontal: false, vertical: true)
                }
                if live.monitoring && live.running {
                    let elapsed = live.report?.elapsed_ms ?? live.progress?.elapsed_ms ?? 0
                    let bytes = live.report?.sample_bytes ?? live.progress?.sample_bytes ?? 0
                    let activity = String(format: "%02d:%02d:%02d  ·  %.3f Mb/s",
                                          elapsed / 3600000, elapsed / 60000 % 60, elapsed / 1000 % 60,
                                          live.bitrate / 1e6)
                    Text(live.report?.recording == nil ?
                         activity + String(format: "  ·  %.2f MiB sample", Double(bytes) / 1_048_576) : activity)
                        .foregroundStyle(mint).monospacedDigit()
                } else if live.showingClient && live.running {
                    ProgressView().progressViewStyle(.linear).tint(mint)
                        .accessibilityLabel("Receiving and checking the recording")
                } else if !live.showingClient && !live.monitoring && (live.running || live.report != nil) {
                    ProgressView(value: min(Double(live.report?.elapsed_ms ?? 0) / 1000, Double(live.duration)),
                                 total: Double(live.duration))
                        .accessibilityLabel("Capture time").tint(mint)
                }
            }
            if live.running {
                if live.destination == nil {
                    Button(live.monitoring ? "Discard" : "Cancel capture") { live.cancel() }
                        .controlSize(.large).keyboardShortcut(.cancelAction)
                }
                if live.monitoring {
                    Button(live.stopping ? "Stopping…" : live.destination == nil ? "Stop & keep sample" :
                           live.report?.recording?.early_finish == nil ? "Stop & save take" : "Stop monitor") { live.stop() }
                        .controlSize(.large).buttonStyle(.borderedProminent).tint(mint)
                        .foregroundStyle(ink).disabled(live.stopping)
                }
            } else {
                if live.continuous && !live.isClient {
                    Button("Record to disk…") { live.recordToDisk() }
                        .help("Record all accepted TS packets while monitoring. The 32 MiB limit applies only to the rolling sample. Recording reserves 72 MiB of free space.")
                        .controlSize(.large)
                }
                Button { live.start() } label: {
                    Label(receiveLabel,
                          systemImage: live.continuous ? "antenna.radiowaves.left.and.right" : "record.circle")
                }.buttonStyle(.bordered).controlSize(.large)
                    .help("Receive an existing feed without sending a test tape.")
            }
        }
        .padding(.horizontal, 2).frame(minHeight: 45)
    }

    private var diagnostic: String {
        guard let r = live.report else {
            return "One feed per deck. UDP has no sequence counter. Socket drop counts are unavailable."
        }
        let scope = r.continuous ? "Session totals" : "\(r.sample_limit_drops) over sample limit"
        return "\(r.mode.uppercased())  ·  \(r.invalid) invalid  ·  \(r.filtered) filtered  ·  \(scope)  ·  Socket drops unavailable"
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 13) {
                fields
                status
                if let destination = live.destination {
                    RecordingDestination(destination: destination).id(destination)
                } else if let take = live.wholeTake {
                    let run = live.runID
                    Text(take.url.path).textSelection(.enabled)
                    HStack {
                        Button("Open \(take.early ? "saved part" : "whole take") on \(live.side.uppercased())…") {
                            pendingTake = take
                        }
                        Button("Show in Finder") { live.revealWholeTake(take, run: run) }
                    }
                    .alert("Replace deck \(live.side.uppercased()) with the \(take.early ? "saved part" : "whole recording")?",
                           isPresented: Binding(get: { pendingTake != nil }, set: { if !$0 { pendingTake = nil } }),
                           presenting: pendingTake) { selected in
                        if selected.canScanWholeFile {
                            Button("Scan packets only") { live.useWholeTake(selected, packetsOnly: true) }
                        }
                        Button("Open program…") { live.useWholeTake(selected, packetsOnly: false) }
                        Button("Cancel", role: .cancel) {}
                    } message: { selected in
                        let scan = selected.canScanWholeFile ? "" :
                            "This TS exceeds the 256 MiB packet scan limit. Use the rolling sample for packet graphs. "
                        Text(selected.url.lastPathComponent + "\n" + scan +
                             "Open program uses FFmpeg to copy the selected tracks to a temporary playback MP4 on disk. Your original TS stays on disk.")
                    }
                }
                if live.showingClient {
                    DeliveryReadout(live: live)
                } else {
                    if live.report != nil { ArrivalAlarmLog(alarms: live.alarms) }
                    ArrivalGraphs(display: live.arrivalDisplay, toggleFreeze: live.toggleFreeze,
                                  seconds: live.report == nil && !live.running ?
                                  (live.continuous ? 30 : live.seconds) : live.duration,
                                  isRTP: live.mode == "rtp").id(live.runID)
                    Text(diagnostic).font(.system(size: 12, design: .monospaced)).foregroundStyle(quiet)
                }
                Divider()
                if live.report?.recording != nil {
                    Text("Sample controls below use the separate sample, up to 32 MiB.").foregroundStyle(quiet)
                }
                HStack(spacing: 10) {
                    Button("Load deck " + live.side.uppercased()) { live.open(packetsOnly: false) }
                        .help("Load the sample in the selected deck and leave the other deck in place.")
                    Button("Duplicate to both") { live.open(packetsOnly: false, both: true) }
                        .help("Replace both decks with the sample.")
                    Button("Inspect packets") { live.open(packetsOnly: true) }
                        .help("Read the raw TS, even without a playable program.")
                    Spacer()
                    if live.report?.timingJSON != nil {
                        Button("Save IAT…") { live.saveTiming() }
                            .help("Save the arrival measurements for this recording.")
                    }
                    Button(live.report?.recording == nil ? "Save TS…" : "Save sample…") { live.save() }
                }
                .controlSize(.large).disabled(!live.hasSample)
                .padding(.trailing, 85)
                .overlay(alignment: .trailing) {
                    Button("Clear") { live.clear() }.controlSize(.large)
                        .disabled(live.running || (live.receipt == nil && live.report == nil && live.progress == nil && !live.warning))
                }
                Text(live.destination != nil ? "Stopping keeps the disk take and rolling sample separate." :
                     live.continuous ? "Save the rolling sample before starting another capture on this tuner." :
                     "Save the TS and any matching IAT before the next capture on this tuner.")
                    .font(.callout).foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 22).padding(.vertical, 12).frame(maxWidth: 950).frame(maxWidth: .infinity)
        }
        .foregroundStyle(Color.white).tint(mint)
        .background(LinearGradient(colors: [surface.opacity(0.45), ink], startPoint: .top, endPoint: .center).background(ink))
        .environment(\.colorScheme, .dark)
    }
}

private struct ArrivalAlarmLog: View {
    let alarms: ArrivalAlarms

    private func row(_ event: ArrivalAlarms.Event) -> some View {
        let time = String(format: "%.3f s", Double(event.endMS) / 1000)
        let peak = event.peakNS.map { ($0 / 1e6).formatted(.number.precision(.fractionLength(0...6))) }
        let label: String
        switch event.kind {
        case .peak: label = "Peak IAT \(peak ?? "—") ms exceeded \(alarms.limitMS) ms"
        case .silence: label = "No accepted datagrams for 1 s · Network failure unconfirmed"
        case .resumed: label = "Arrivals resumed" + (peak.map { " · Peak IAT \($0) ms" } ?? "")
        }
        return Text("\(time)  ·  \(label)").monospacedDigit()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Arrival alarms · Peak IAT > \(alarms.limitMS) ms · Elapsed time at the end of each full 250 ms window")
                .foregroundStyle(.secondary)
            if alarms.missedWindows {
                Text("Some windows expired before analysis. Alarm history has gaps.").foregroundStyle(.orange)
            }
            ForEach(alarms.events.suffix(3).reversed()) { event in
                row(event).foregroundStyle(event.kind == .resumed ? Color.white : Color.orange)
            }
            if alarms.events.count > 3 {
                DisclosureGroup("Earlier events · Last \(ArrivalAlarms.capacity) kept per capture") {
                    ForEach(alarms.events.dropLast(3).reversed()) { event in
                        row(event).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
        }.font(.callout)
    }
}

/// A protocol client can report delivery and retries, but cannot stand in
/// for the per-datagram timestamps from the socket receiver.
private struct DeliveryReadout: View {
    @ObservedObject var live: LiveInput
    private let mint = Color(red: 0.54, green: 0.92, blue: 0.81)
    private let quiet = Color(red: 0.70, green: 0.79, blue: 0.82)
    private var kind: String { live.clientKind ?? live.mode }
    private var guidance: String {
        switch kind {
        case "hls": return "Use a direct HTTPS media playlist. Capture takes the newest whole TS segments that fit. Master playlists, encryption and fragmented MP4 are unsupported."
        case "rtsp": return "Use a numeric IPv4 address and one MPEG-TS track over RTSP/1.0 interleaved TCP. Separate camera audio and video tracks are unsupported."
        default: return "Use an IPv4 address with a port. The built-in SRT receiver calls the listener without encryption. Use a trusted network."
        }
    }
    private func metric(_ title: String, _ value: String?, warning: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).font(.callout).foregroundStyle(quiet)
            Text(value ?? "—").font(.system(size: 19, weight: .semibold, design: .monospaced))
                .foregroundStyle(warning ? .orange : mint)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    var body: some View {
        let data = live.receipt
        VStack(alignment: .leading, spacing: 17) {
            HStack {
                Text(kind.uppercased() + " DELIVERY").tracking(1.3).bold().foregroundStyle(mint)
                Spacer()
                if live.running {
                    TimelineView(.periodic(from: live.started, by: 0.25)) { context in
                        Text(String(format: "%.1f s elapsed", max(0, context.date.timeIntervalSince(live.started))))
                            .monospacedDigit()
                    }
                } else if let data {
                    let short = live.warning
                    let saved = data.retainedAttempt == 1 ? "First recording kept" :
                        short ? "Short sample" : "Verified locally"
                    Text(data.status != 0 ? "No usable sample" : saved)
                        .foregroundStyle(data.status == 0 && !short ? mint : .orange)
                }
            }
            if let stats = live.progress {
                HStack {
                    metric("Session TS packets", stats.packets.formatted())
                    metric("PIDs", stats.pids.formatted())
                    metric("Continuity errors", stats.continuity_errors.formatted(), warning: stats.continuity_errors > 0)
                    metric("TEI flags", stats.transport_errors.formatted(), warning: stats.transport_errors > 0)
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text("TS delivery rate · last 30 updates · peak " +
                         String(format: "%.2f Mb/s", Double(live.rates.max() ?? 0) / 1e6))
                    HStack(alignment: .bottom, spacing: 3) {
                        ForEach(0..<30, id: \.self) { index in
                            let value = live.rates.indices.contains(index) ? live.rates[index] : 0
                            let peak = max(1, live.rates.max() ?? 0)
                            Rectangle().fill(mint.opacity(value > 0 ? 0.85 : 0.15))
                                .frame(height: max(1, 72 * CGFloat(value) / CGFloat(peak)))
                        }
                    }.frame(height: 72, alignment: .bottom)
                }
            }
            if !live.monitoring || data != nil {
              HStack {
                metric("Clip packets", data?.packets?.formatted())
                metric("Media length", data?.duration.map { String(format: "%.2f s", $0) })
                metric("Size", data?.bytes.map { String(format: "%.2f MiB", Double($0) / 1_048_576) })
                metric("Retries", data?.retries.formatted())
                metric("Timeouts", data?.timeouts.formatted(), warning: (data?.timeouts ?? 0) > 0)
                metric("Overload", data.map { $0.overload ? "Yes" : "No" }, warning: data?.overload == true)
              }
            }
            Divider()
            if let data, !data.attempts.isEmpty {
                HStack(spacing: 8) {
                    ForEach(Array(data.attempts.enumerated()), id: \.offset) { index, attempt in
                        if index > 0 { Image(systemName: "arrow.right").foregroundStyle(quiet) }
                        let ok = attempt == "received"
                        let kept = data.retainedAttempt == index + 1 ? " · saved" : ""
                        Label("Attempt \(index + 1) · " + attempt.replacingOccurrences(of: "-", with: " ") + kept,
                              systemImage: ok ? "checkmark.circle" : "exclamationmark.circle")
                            .foregroundStyle(ok ? mint : .orange)
                    }
                }
            } else {
                Text(live.running && live.monitoring ? "Session statistics update while the tuner receives. Stop verifies the latest clip locally." :
                    live.running ? "Receiving and verifying the sample locally…" :
                        "Retry once opens a fresh connection. Recordings from separate attempts always stay separate.")
            }
            Text(guidance).fixedSize(horizontal: false, vertical: true)
            Text("This receiver delivers media without packet arrival timestamps. Open the recording to inspect its program clocks and continuity counters.")
                .foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true)
            Text("Needs Homebrew Python 3 and FFprobe. Use trusted feeds without credentials.")
                .font(.callout).foregroundStyle(quiet)
        }
        .font(.body).padding(22).frame(maxWidth: .infinity, minHeight: 315, alignment: .topLeading)
        .background(Color.black.opacity(0.25), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(mint.opacity(0.32)))
    }
}
