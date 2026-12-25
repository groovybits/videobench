// SPDX-License-Identifier: LGPL-2.1-or-later
import SwiftUI
import WebKit

/// Only a native user action can start a socket. The page never sees receiver
/// settings. A completed recording uses the ordinary File window and TS importer.
@MainActor
final class LiveInput: ObservableObject {
    weak var owner: BenchWindow?
    let receiver = ArrivalReceiver()
    let stream = StreamReceiver()
    @Published var endpoint = ""
    @Published var retryOnce = false
    @Published private(set) var receipt: StreamReceipt?
    @Published private(set) var clientKind: String?
    @Published private(set) var started = Date()
    var isClient: Bool { mode != "udp" && mode != "rtp" }
    var sampleURL: URL? { clientKind == nil ? receiver.sampleURL : stream.sampleURL }
    var sampleLease: AnyObject? { clientKind == nil ? receiver.sampleLease : stream.sampleLease }
    var showingClient: Bool { running || report != nil || receipt != nil ? clientKind != nil : isClient }

    @Published var mode = "udp"
    @Published var address = "127.0.0.1:5000"
    @Published var interface = ""
    @Published var sender = ""
    @Published var seconds = 5
    @Published var reel = SignalReel.spts
    private var signal: LiveSignal?
    private var sending: Task<Void, Never>?
    @Published private(set) var running = false
    @Published private(set) var report: ArrivalReport?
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
        var args = ["--listen", clean(address), "--mode", mode, "--seconds", String(seconds)]
        if multicast { args += ["--interface", clean(interface)] }
        if !clean(sender).isEmpty { args += ["--source", clean(sender)] }
        return args
    }
    var hasSample: Bool { sampleURL != nil && !running }
    var testInterface: String? {
        multicast ? interface.trimmingCharacters(in: .whitespacesAndNewlines) : nil
    }
    var testOnLAN: Bool {
        guard let testInterface else { return false }
        return !testInterface.isEmpty && testInterface != "127.0.0.1"
    }

    func start(test: Bool = false, allowLAN: Bool = false) {
        guard owner?.isLive == true, !running, !test || !isClient else { return }
        do {
            if isClient {
                try stream.start(protocolName: mode, endpoint: endpoint.trimmingCharacters(in: .whitespacesAndNewlines),
                                 seconds: seconds, retry: retryOnce) { [weak self] result in
                    self?.finishStream(result)
                }
                receiver.discard()
            } else {
                let source = test ? try LiveSignal(reel: reel, mode: mode,
                    address: address.trimmingCharacters(in: .whitespacesAndNewlines),
                    interface: testInterface, allowLAN: allowLAN) : nil
                try receiver.start(arguments: source?.arguments ?? arguments, onUpdate: { [weak self] data in
                    self?.update(data)
                }, completion: { [weak self] result in
                    self?.finish(result)
                })
                signal = source
                stream.discard()
            }
            receipt = nil
            started = Date()
            clientKind = isClient ? mode : nil
            runID = UUID()
            duration = test ? LiveSignal.captureSeconds : seconds
            report = nil
            running = true
            message = test ? "Opening receiver before sending the test signal…" :
                isClient ? "Receiving and checking the stream…" : "Opening receiver…"
            warning = false
        } catch {
            warning = true
            message = error.localizedDescription
        }
    }

    private func update(_ data: ArrivalReport) {
        report = data
        guard let signal else {
            message = data.accepted > 0 ? "Receiving MPEG-TS." : "Listening for valid MPEG-TS packets…"
            return
        }
        let name = signal.reel.rawValue
        message = "\(name) test · received \(data.ts_packets) of \(signal.bytes.count / 188) packets"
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
        sending?.cancel()
        sending = nil
        signal = nil
    }

    private func finishStream(_ result: Result<StreamReceipt, Error>) {
        running = false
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
            let short = data.shortSRTMessage(window: duration)
            warning = short != nil
            receipt = data
            message = short ?? (data.retries == 0 ? "Recording verified. Open it for file analysis." :
                "Reconnected. Only the second attempt contributed to the verified recording.")
        }
    }

    private func finish(_ result: Result<ArrivalReport, Error>) {
        let test = signal
        stopSignal()
        running = false
        switch result {
        case .failure(let error):
            report = nil
            message = error.localizedDescription
            warning = true
        case .success(let data):
            report = data
            warning = data.accepted == 0 || data.stop != "deadline"
            if data.accepted == 0 {
                message = data.received == 0
                    ? "No datagrams arrived. Check the feed, interface, port and Local Network permission."
                    : "No MPEG-TS accepted. Check the sender, 188-byte framing and RTP payload type 33."
            } else if let test {
                let exact = sampleURL.flatMap { try? Data(contentsOf: $0) } == test.bytes
                warning = warning || !exact
                let name = test.reel.rawValue
                message = exact ? "\(name) test complete. All \(data.ts_packets) packets match the bundled signal." :
                    "\(name) test differs from the original. Inspect the recording for missing or reordered packets."
            } else {
                let size = String(format: "%.2f MiB", Double(data.sample_bytes) / 1_048_576)
                let stop = data.stop == "sample-limit" ? "Sample size limit reached." :
                    data.stop == "input-limit" ? "Input limit reached." : "Capture complete."
                message = "\(stop)  \(size) ready for file analysis."
            }
        }
    }

    func cancel() {
        guard running else { return }
        stopSignal()
        receiver.cancel()
        stream.cancel()
        clientKind = nil
        running = false
        report = nil
        warning = false
        message = "Cancelled. No partial recording was kept."
    }

    func clear() {
        stopSignal()
        receiver.discard()
        stream.discard()
        receipt = nil
        clientKind = nil
        report = nil
        running = false
        message = "Cleared. Start a new capture when ready."
        warning = false
    }

    func open(packetsOnly: Bool) {
        guard let sample = sampleURL, let lease = sampleLease,
              let controller = owner?.appDelegate?.makeWindow() else { return }
        controller.recording.prepare(sample, lease: lease, packetsOnly: packetsOnly, timing: report?.timingJSON)
    }

    func saveTiming() {
        guard hasSample, let json = report?.timingJSON,
              let window = owner?.window, window.attachedSheet == nil else { return }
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
              let window = owner?.window, window.attachedSheet == nil else { return }
        let panel = NSSavePanel()
        panel.title = "Save the received MPEG-TS packets"
        panel.nameFieldStringValue = "Live sample.ts"
        panel.message = "Choose a new local file. The recording can contain private broadcast metadata."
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

/// A one-use grant in a new File window. Retain its private source for as long
/// as that window needs the original packet data, including after a new capture.
@MainActor
final class LiveRecording {
    private var lease: AnyObject?
    private var pending: URL?
    private var packetsOnly = false
    private var waiting = false
    private var timing: String?
    func prepare(_ url: URL, lease: AnyObject, packetsOnly: Bool, timing: String? = nil) {
        self.timing = timing
        self.lease = lease
        self.pending = url
        self.packetsOnly = packetsOnly
    }
    func clear() { waiting = false; pending = nil; lease = nil; timing = nil }
    func loaded(_ owner: BenchWindow) {
        guard pending != nil, !waiting, let url = owner.web.url,
              owner.server.localPath(url) == "lab/videobench/index.html" else { return }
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
            if (window.groovyTape && timingJSON) {
                window.dispatchEvent(new CustomEvent('studio-arrival', { detail: timingJSON }));
            }
            return !!window.groovyTape;
            """
        owner.web.callAsyncJavaScript(ready, arguments: ["timingJSON": timing ?? ""], in: nil, in: .page) { [weak self, weak owner] response in
            guard let self, self.pending != nil, let owner else { return }
            guard case .success(let ok) = response, ok as? Bool == true,
                  owner.web.url == url, !owner.isLive else { self.refused(owner); return }
            self.waiting = true
            // Make a fresh native WebKit user gesture after the module is ready.
            let action = self.packetsOnly ? "document.getElementById('ts-scan-a').click()" :
                                           "document.getElementById('a').click()"
            owner.web.evaluateJavaScript(action) { _, error in
                if error != nil, self.waiting { self.refused(owner) }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak owner] in
                guard let self, self.waiting, let owner else { return }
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
        guard !multiple, let window = owner.window, let url = owner.web.url, !owner.isLive,
              owner.server.localPath(url) == "lab/videobench/index.html" else { completion(nil); return true }
        if packetsOnly { completion([sample]) }
        else { owner.capture.importTransport([sample], in: window, completion: completion) }
        return true
    }
}

struct LivePanel: View {
    @ObservedObject var live: LiveInput
    @State private var confirmLAN = false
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
                          "127.0.0.1:5000", $live.address)
                    if live.multicast {
                        entry("Local interface", "IPv4 address", $live.interface).frame(width: 143)
                    }
                    entry("Sender · optional", "Any first valid sender", $live.sender)
                        .help("Restrict to an exact sender IPv4 address and port.")
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text("Duration")
                    Stepper(value: $live.seconds, in: 1...30) {
                        Text("\(live.seconds) s").monospacedDigit().frame(width: 37, alignment: .leading)
                    }
                }.frame(width: 75)
            }.disabled(live.running)
            HStack {
                Text(hint)
                Spacer()
                Text("Up to 30 s · 32 MiB per recording · VMAF off")
            }.foregroundStyle(quiet)
            if !live.isClient {
                Divider()
                HStack(spacing: 12) {
                    Picker("Test signal", selection: $live.reel) {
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
                    .help("Send a bundled 5-second signal to the address above. The test sets its own sender and a 6-second capture.")
                    .alert("Send a test signal on the local network?", isPresented: $confirmLAN) {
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
    private var status: some View {
        HStack(spacing: 15) {
            VStack(alignment: .leading, spacing: 7) {
                Text(live.message).font(.callout).foregroundStyle(live.warning ? .orange : quiet)
                    .fixedSize(horizontal: false, vertical: true)
                if live.showingClient && live.running {
                    ProgressView().progressViewStyle(.linear).tint(mint)
                        .accessibilityLabel("Receiving and checking the recording")
                } else if !live.showingClient {
                    ProgressView(value: min(Double(live.report?.elapsed_ms ?? 0) / 1000, Double(live.duration)),
                                 total: Double(live.duration))
                        .accessibilityLabel("Capture time").tint(mint)
                }
            }
            if live.running {
                Button("Cancel capture") { live.cancel() }
                    .controlSize(.large).keyboardShortcut(.cancelAction)
            } else {
                Button { live.start() } label: {
                    Label(live.hasSample ? "New capture" : "Start capture", systemImage: "record.circle")
                        .foregroundStyle(ink).fontWeight(.semibold)
                }.buttonStyle(.borderedProminent).tint(mint).controlSize(.large)
            }
        }
        .padding(.horizontal, 2).frame(minHeight: 45)
    }

    private var diagnostic: String {
        guard let r = live.report else {
            return "Receive one flow at a time. UDP has no sequence counter. Socket drop counts are unavailable."
        }
        return "\(r.mode.uppercased())  ·  \(r.invalid) invalid  ·  \(r.filtered) filtered  ·  \(r.sample_limit_drops) over sample limit  ·  Socket drops unavailable"
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 13) {
                HStack {
                    Image(systemName: "waveform.path.ecg").font(.title2).foregroundStyle(mint)
                    Text("Live input").font(.system(size: 24, weight: .bold))
                    Text("MPEG-TS").font(.system(size: 12, weight: .bold, design: .monospaced)).foregroundStyle(mint)
                    Spacer()
                    Text(live.running ? "MONITORING" : live.hasSample ? "RECORDED" : "STANDBY")
                        .font(.system(size: 12, weight: .semibold, design: .monospaced))
                        .tracking(1.3).foregroundStyle(live.running ? mint : quiet)
                }
                fields
                status
                if live.showingClient {
                    DeliveryReadout(live: live)
                } else {
                    ArrivalGraphs(report: live.report, seconds: live.report == nil && !live.running ? live.seconds : live.duration,
                                  isRTP: live.mode == "rtp").id(live.runID)
                    Text(diagnostic).font(.system(size: 12, design: .monospaced)).foregroundStyle(quiet)
                }
                Divider()
                HStack(spacing: 10) {
                    Button("Open recording") { live.open(packetsOnly: false) }
                        .help("Open the completed recording in a new File window on deck A.")
                    Button("Inspect packets") { live.open(packetsOnly: true) }
                        .help("Read the raw TS, even without a playable program.")
                    Spacer()
                    if live.report?.timingJSON != nil {
                        Button("Save IAT…") { live.saveTiming() }
                            .help("Save the arrival measurements for this recording.")
                    }
                    Button("Save TS…") { live.save() }
                }
                .controlSize(.large).disabled(!live.hasSample)
                .padding(.trailing, 85)
                .overlay(alignment: .trailing) {
                    Button("Clear") { live.clear() }.controlSize(.large)
                        .disabled(live.running || (live.receipt == nil && live.report == nil && !live.warning))
                }
                Text("Open a recording to see its timing. Save the TS and IAT before the next capture to keep both.")
                    .font(.callout).foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true)
            }
            .padding(22).frame(maxWidth: 950).frame(maxWidth: .infinity)
        }
        .foregroundStyle(Color.white).tint(mint)
        .background(LinearGradient(colors: [surface.opacity(0.45), ink], startPoint: .top, endPoint: .center).background(ink))
        .environment(\.colorScheme, .dark)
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
                    let short = data.shortSRTMessage(window: live.duration) != nil
                    let saved = data.retainedAttempt == 1 ? "First recording kept" :
                        short ? "Short sample" : "Verified locally"
                    Text(data.status != 0 ? "No usable sample" : saved)
                        .foregroundStyle(data.status == 0 && !short ? mint : .orange)
                }
            }
            HStack {
                metric("TS packets", data?.packets?.formatted())
                metric("Media length", data?.duration.map { String(format: "%.2f s", $0) })
                metric("Size", data?.bytes.map { String(format: "%.2f MiB", Double($0) / 1_048_576) })
                metric("Retries", data?.retries.formatted())
                metric("Timeouts", data?.timeouts.formatted(), warning: (data?.timeouts ?? 0) > 0)
                metric("Overload", data.map { $0.overload ? "Yes" : "No" }, warning: data?.overload == true)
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
                Text(live.running ? "Receiving and verifying the sample locally…" :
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
