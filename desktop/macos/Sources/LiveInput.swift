// SPDX-License-Identifier: LGPL-2.1-or-later
import SwiftUI
import WebKit

/// Only a native user action can start a socket. The page never sees receiver
/// settings. A completed recording uses the ordinary File window and TS importer.
@MainActor
final class LiveInput: ObservableObject {
    weak var owner: BenchWindow?
    let receiver = ArrivalReceiver()
    @Published var mode = "udp"
    @Published var address = "127.0.0.1:5000"
    @Published var interface = ""
    @Published var sender = ""
    @Published var seconds = 5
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
    var hasSample: Bool { receiver.sampleURL != nil && !running }
    func start() {
        guard owner?.isLive == true, !running else { return }
        do {
            try receiver.start(arguments: arguments, onUpdate: { [weak self] data in
                self?.report = data
                self?.message = data.accepted > 0 ? "Receiving MPEG-TS." : "Listening for valid MPEG-TS packets…"
            }, completion: { [weak self] result in
                self?.finish(result)
            })
            runID = UUID()
            duration = seconds
            report = nil
            running = true
            message = "Opening receiver…"
            warning = false
        } catch {
            warning = true
            message = error.localizedDescription
        }
    }

    private func finish(_ result: Result<ArrivalReport, Error>) {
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
        receiver.cancel()
        running = false
        report = nil
        warning = false
        message = "Cancelled. No partial recording was kept."
    }

    func clear() {
        receiver.discard()
        report = nil
        running = false
        message = "Cleared. Start a new capture when ready."
        warning = false
    }

    func open(packetsOnly: Bool) {
        guard let sample = receiver.sampleURL, let lease = receiver.sampleLease,
              let controller = owner?.appDelegate?.makeWindow() else { return }
        controller.recording.prepare(sample, lease: lease, packetsOnly: packetsOnly)
    }

    func save() {
        guard let sample = receiver.sampleURL, let lease = receiver.sampleLease,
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
    func prepare(_ url: URL, lease: AnyObject, packetsOnly: Bool) {
        self.lease = lease
        self.pending = url
        self.packetsOnly = packetsOnly
    }
    func clear() { waiting = false; pending = nil; lease = nil }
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
            return !!window.groovyTape;
            """
        owner.web.callAsyncJavaScript(ready, arguments: [:], in: nil, in: .page) { [weak self, weak owner] response in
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
    private let mint = Color(red: 0.54, green: 0.92, blue: 0.81)
    private let quiet = Color(red: 0.70, green: 0.79, blue: 0.82)
    private let ink = Color(red: 0.04, green: 0.075, blue: 0.095)
    private let surface = Color(red: 0.115, green: 0.166, blue: 0.205)

    private var fields: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 15) {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Transport")
                    Picker("Transport", selection: $live.mode) {
                        Text("UDP").tag("udp")
                        Text("RTP").tag("rtp")
                    }.labelsHidden().pickerStyle(.segmented).frame(width: 126)
                }
                entry(live.multicast ? "Multicast group · IPv4:port" : "Local or multicast IPv4:port",
                      "127.0.0.1:5000", $live.address)
                if live.multicast {
                    entry("Local interface", "IPv4 address", $live.interface).frame(width: 143)
                }
                entry("Sender · optional", "Any first valid sender", $live.sender)
                    .help("Restrict to an exact sender IPv4 address and port.")
                VStack(alignment: .leading, spacing: 5) {
                    Text("Duration")
                    Stepper(value: $live.seconds, in: 1...30) {
                        Text("\(live.seconds) s").monospacedDigit().frame(width: 37, alignment: .leading)
                    }
                }.frame(width: 75)
            }.disabled(live.running)
            HStack {
                Text(live.mode == "rtp" ? "MPEG-TS over RTP · payload type 33" : "MPEG-TS over UDP · 188-byte packets")
                Spacer()
                Text("Up to 30 s · 32 MiB per recording · VMAF off")
            }.foregroundStyle(quiet)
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
                ProgressView(value: min(Double(live.report?.elapsed_ms ?? 0) / 1000, Double(live.duration)),
                             total: Double(live.duration))
                    .accessibilityLabel("Capture time").tint(mint)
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
                    Text(live.running ? "RECEIVING" : live.hasSample ? "RECORDED" : "STANDBY")
                        .font(.system(size: 12, weight: .semibold, design: .monospaced))
                        .tracking(1.3).foregroundStyle(live.running ? mint : quiet)
                }
                fields
                status
                ArrivalGraphs(report: live.report, seconds: live.report == nil && !live.running ? live.seconds : live.duration,
                              isRTP: live.mode == "rtp").id(live.runID)
                Text(diagnostic).font(.system(size: 12, design: .monospaced)).foregroundStyle(quiet)
                Divider()
                HStack(spacing: 10) {
                    Button("Open recording") { live.open(packetsOnly: false) }
                        .help("Open the completed recording in a new File window on deck A.")
                    Button("Inspect packets") { live.open(packetsOnly: true) }
                        .help("Read the raw TS, even without a playable program.")
                    Spacer()
                    Button("Save TS…") { live.save() }
                    Button("Clear") { live.clear() }
                }
                .controlSize(.large).disabled(!live.hasSample)
                Text("A new capture replaces this temporary sample. Save the TS to keep it. Open recordings stay available in their own windows.")
                    .font(.callout).foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true)
            }
            .padding(22).frame(maxWidth: 950).frame(maxWidth: .infinity)
        }
        .foregroundStyle(Color.white).tint(mint)
        .background(LinearGradient(colors: [surface.opacity(0.45), ink], startPoint: .top, endPoint: .center).background(ink))
        .environment(\.colorScheme, .dark)
    }
}
