// SPDX-License-Identifier: LGPL-2.1-or-later
import SwiftUI
import WebKit
import AVKit
import Darwin

// Pin the append-only take at its first writing report. Never reopen a
// replacement by name or read beyond the writer's complete-byte watermark.
final class OpenLiveTake: @unchecked Sendable {
    static let packetSize = 188
    static let maxPackets = 8 * 1024 * 1024 / packetSize
    static let latestPosition = 1000
    private let path: String
    private let fd: Int32

    init?(destination: URL) {
        let path = destination.appendingPathExtension("partial").path
        let fd = Darwin.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_nlink == 1 else {
            Darwin.close(fd)
            return nil
        }
        self.path = path
        self.fd = fd
    }

    deinit { Darwin.close(fd) }

    func contains(_ end: Int) -> Bool {
        var openFile = stat(), namedFile = stat()
        return fstat(fd, &openFile) == 0 && lstat(path, &namedFile) == 0 &&
            openFile.st_dev == namedFile.st_dev && openFile.st_ino == namedFile.st_ino &&
            openFile.st_nlink == 1 && openFile.st_size >= end
    }

    static func reviewPackets(completeBytes: Int, position: Int) -> Range<Int>? {
        let count = completeBytes / packetSize
        guard count >= 3, completeBytes.isMultiple(of: packetSize),
              (0...latestPosition).contains(position) else { return nil }
        let lastStart = max(0, count - maxPackets)
        // Scale without multiplying the full file position or rounding through Double.
        let start = lastStart / latestPosition * position + lastStart % latestPosition * position / latestPosition
        return start..<(start + min(count, maxPackets))
    }

    func copy(completeBytes: Int, position: Int = OpenLiveTake.latestPosition,
              cancelled: () -> Bool) throws -> PreviousInterval {
        guard !cancelled() else { throw CocoaError(.userCancelled) }
        guard let packets = Self.reviewPackets(completeBytes: completeBytes, position: position),
              contains(completeBytes) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let interval = try PreviousInterval(packets: packets)
        let fd = Darwin.open(interval.url.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? output.close() }
        let packet = Self.packetSize
        let limit = packets.upperBound * packet
        var offset = packets.lowerBound * packet
        while offset < limit {
            guard !cancelled() else { throw CocoaError(.userCancelled) }
            let size = min(1024 * packet, limit - offset)
            var data = Data(count: size)
            let read = data.withUnsafeMutableBytes { bytes in
                pread(self.fd, bytes.baseAddress, size, off_t(offset))
            }
            if read < 0 && errno == EINTR { continue }
            guard read == size, stride(from: 0, to: size, by: packet).allSatisfy({ data[$0] == 0x47 }) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            try output.write(contentsOf: data)
            offset += size
        }
        try output.close()
        guard !cancelled() else { throw CocoaError(.userCancelled) }
        guard contains(completeBytes) else { throw CocoaError(.fileReadCorruptFile) }
        return interval
    }
}

final class PreviousInterval {
    struct Playback {
        let file: Pick
        let program: Int?
        fileprivate let snapshot: Pick
        fileprivate let encodeSource: Pick?
        fileprivate let pinnedHLS: Data?

        var canEncode: Bool {
            snapshot.current && encodeSource.map(DeliveryEncode.supported) == true
        }

        func encodeB(player: Data, task: VMAFJob) throws -> Pick {
            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard let encodeSource, canEncode, pinnedBytesMatch else { throw DeliveryEncode.Failure.master }
            let recipe = try DeliveryEncode(settings: [
                "container": "mp4", "codec": "h264", "pixel": "yuv420p",
                "size": "source", "fps": "source", "speed": "veryfast",
                "mode": "crf", "crf": "20", "audio": "aac", "channels": "2"
            ], player: player)
            let (replacement, _) = try recipe.prepareDeckB(master: encodeSource, task: task,
                                                          requireUndamagedInput: pinnedHLS != nil)
            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
            guard canEncode, pinnedBytesMatch, replacement.file.current else { throw DeliveryEncode.Failure.output }
            return replacement.file
        }

        private var pinnedBytesMatch: Bool {
            guard let pinnedHLS else { return true }
            return PreviousInterval.matches(pinnedHLS, source: snapshot)
        }
    }
    let packets: Range<Int>
    private let folder: URL
    private let pinnedHLS: HLSSegmentReceipts.Interval?
    var url: URL { folder.appendingPathComponent("Previous.ts") }

    fileprivate init(packets: Range<Int>, pinnedHLS: HLSSegmentReceipts.Interval? = nil) throws {
        self.packets = packets
        self.pinnedHLS = pinnedHLS
        let temporary = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
        // Leave room for the recorder's reserve and a temporary playback copy.
        let free = try FileManager.default.attributesOfFileSystem(forPath: temporary.path)[.systemFreeSize] as? NSNumber
        guard (free?.int64Value ?? 0) >= 128 * 1024 * 1024 else { throw CocoaError(.fileWriteOutOfSpace) }
        folder = temporary.appendingPathComponent("Studio-Previous-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                               attributes: [.posixPermissions: 0o700])
    }

    func playback(task: VMAFJob, allowDamagedPreview: Bool = true) throws -> Playback {
        guard let source = Pick(url, retaining: self) else { throw TransportMovie.Failure.input }
        if let pinnedHLS {
            guard let duration = pinnedHLS.selectedDuration, Self.matches(pinnedHLS.data, source: source)
            else { throw TransportMovie.Failure.input }
            do {
                var verified: Pick?
                let movie = try TransportMovie.prepare([url], task: task, recorded: source,
                    hls: .init(duration: duration, verifyProgram: { service, pmt, video, videoCodec, audio, audioCodec in
                        let program = DeliveryEncode.SavedTransport(hlsService: service, pmt: pmt,
                            video: video, videoCodec: videoCodec, audio: audio, audioCodec: audioCodec)
                        return try program.verify(source, task: task, hlsInterval: true)
                    }),
                    verifiedCopy: { verified = $0 }, allowPreview: { _, _ in true })[0]
                guard Self.matches(pinnedHLS.data, source: source) else { throw TransportMovie.Failure.input }
                return Playback(file: movie, program: movie.recording?.program, snapshot: source,
                                encodeSource: verified, pinnedHLS: pinnedHLS.data)
            } catch {
                guard !task.isCancelled, source.current else { throw error }
                // A segment that cannot be verified for encoding may still play.
            }
        }
        let packetPreview = allowDamagedPreview && pinnedHLS == nil
        var previewProgram: Int?
        var encodeSource: Pick?
        do {
            let movie = try TransportMovie.prepare([url], task: task, recorded: source,
                                                   packetWindow: packetPreview,
                                                   verifiedCopy: packetPreview ? { encodeSource = $0 } : nil,
                                                   allowPreview: { _, program in
                                                       previewProgram = program
                                                       return true
                                                   },
                                                   choose: { _, _ in 0 })[0]
            if let pinnedHLS, !Self.matches(pinnedHLS.data, source: source) { throw TransportMovie.Failure.input }
            return Playback(file: movie, program: movie.recording?.program, snapshot: source,
                            encodeSource: encodeSource, pinnedHLS: nil)
        } catch let error as TransportMovie.Failure {
            guard packetPreview, let previewProgram, !task.isCancelled else { throw error }
            let master = encodeSource.flatMap { $0.recording?.program == previewProgram ? $0 : nil }
            let file = try preview(program: previewProgram, master: master, task: task)
            return Playback(file: file, program: previewProgram, snapshot: source, encodeSource: master, pinnedHLS: nil)
        }
    }

    private static func matches(_ bytes: Data, source: Pick) -> Bool {
        guard source.size == bytes.count, source.current,
              let handle = try? FileHandle(forReadingFrom: source.url) else { return false }
        defer { try? handle.close() }
        return (try? handle.read(upToCount: bytes.count + 1)) == bytes && source.current
    }

    private func preview(program: Int, master: Pick?, task: VMAFJob) throws -> Pick {
        // A packet boundary can cut a PES or picture. Let the preview decoder
        // discard corrupt pictures while keeping the exact TS interval intact.
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        let output = folder.appendingPathComponent("Preview.mp4")
        let limit = 16 * 1024 * 1024
        if let master, !master.current { throw TransportMovie.Failure.input }
        let input = master.map { ["-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0",
                                  "-i", $0.url.path, "-map", "0:v:0", "-map", "0:a:0?"] } ??
            ["-f", "mpegts", "-i", url.path, "-map", "0:p:\(program):v:0", "-map", "0:p:\(program):a:0?"]
        try task.invoke([ffmpeg.path, "-nostdin", "-n", "-v", "error", "-protocol_whitelist", "file",
                         "-fflags", "+discardcorrupt", "-err_detect", "explode", "-threads", "2"] + input + [
                         "-map_metadata", "-1", "-map_chapters", "-1", "-filter_threads", "2",
                         "-vf", "bwdif=mode=send_frame:deint=interlaced", "-fps_mode", "passthrough",
                         "-c:v", "libx264", "-threads:v", "2", "-preset", "veryfast", "-pix_fmt", "yuv420p",
                         "-c:a", "aac", "-movflags", "+faststart", "-fs", String(limit), output.path],
                        ["HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"], folder, timeoutSeconds: 30)
        guard let file = Pick(output, retaining: self), file.size < limit else { throw TransportMovie.Failure.preview }
        _ = try MovieReader.inspect(url: output)
        return file
    }

    deinit { try? FileManager.default.removeItem(at: folder) }
}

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
    var canRecordToDisk: Bool { continuous && (!isClient || mode == "hls") }
    var usesSeparateSample: Bool { report?.recording != nil || (clientKind == "hls" && monitoring) }
    var sampleURL: URL? { hlsSample?.interval.url ?? (clientKind == nil ? receiver.sampleURL : stream.sampleURL) }
    var sampleLease: AnyObject? {
        if let hlsSample { return hlsSample.interval }
        return clientKind == nil ? receiver.sampleLease : stream.sampleLease
    }
    var showingHLSCapture: Bool { clientKind == "hls" && !monitoring }
    var showingHLSMonitor: Bool { clientKind == "hls" && monitoring && running && !stopping }
    var hlsReviewAvailable: Bool { hlsSample?.playback != nil && !running }
    var hlsSelections: [HLSRollingWindow.Selection] {
        showingHLSMonitor ? hlsCapture?.rolling?.selections() ?? [] : []
    }
    @Published private(set) var hlsPinnedSelection: HLSRollingWindow.Selection?

    func selectHLSReview(at position: Int, from choices: [HLSRollingWindow.Selection]) {
        guard !choices.isEmpty, (0..<OpenLiveTake.latestPosition).contains(position) else {
            hlsPinnedSelection = nil
            return
        }
        let index = (choices.count - 1) * position / OpenLiveTake.latestPosition
        hlsPinnedSelection = choices[index]
    }
    private var hlsSample: (interval: PreviousInterval, playback: PreviousInterval.Playback?)?
    private var hlsCapture: HLSReceiptCapture?
    private var hlsPlaybackJob: VMAFJob?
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
    var packets: Int { hlsSample?.interval.packets.count ?? report?.ts_packets ?? progress?.packets ?? receipt?.packets ?? 0 }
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
    enum Review {
        case preparing
        case ready(PreviousInterval, PreviousInterval.Playback, AVPlayer)
        case failed(String)
    }
    @Published private(set) var review: Review?
    @Published private(set) var intervalEncodeBusy = false
    @Published private(set) var intervalEncodeMessage: String?
    @Published private(set) var encodedIntervalB: Pick?
    private var intervalEncodeJob: VMAFJob?
    @Published private(set) var hlsReviewBusy = false
    private var openTake: OpenLiveTake?
    private var reviewJob: VMAFJob?
    private let reviewQueue = DispatchQueue(label: "net.ensomnia.videobench.live-review", qos: .utility)

    func reviewPackets(at position: Int) -> Range<Int>? {
        guard let completeBytes = reviewWatermark else { return nil }
        return OpenLiveTake.reviewPackets(completeBytes: completeBytes, position: position)
    }

    private var reviewWatermark: Int? {
        guard running, monitoring, !stopping, openTake != nil,
              let take = report?.recording, take.state == "writing" else { return nil }
        return take.complete_bytes
    }

    func reviewPrevious(at position: Int) {
        guard owner?.isLive == true, review == nil, let openTake, let completeBytes = reviewWatermark,
              OpenLiveTake.reviewPackets(completeBytes: completeBytes, position: position) != nil else { return }
        let job = VMAFJob()
        reviewJob = job
        review = .preparing
        reviewQueue.async { [weak self] in
            let result = Result {
                let interval = try openTake.copy(completeBytes: completeBytes, position: position) { job.isCancelled }
                return try (interval, interval.playback(task: job))
            }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.reviewJob === job else { return }
                self.reviewJob = nil
                switch result {
                case .success(let (interval, playback)) where openTake.contains(completeBytes):
                    self.review = .ready(interval, playback, AVPlayer(url: playback.file.url))
                case .success:
                    self.review = .failed("The recording file changed while preparing the interval.")
                case .failure(let error):
                    self.review = .failed("Could not review the recorded interval. " + error.localizedDescription)
                }
            }
        }
    }

    func returnLive() {
        reviewJob?.cancel()
        reviewJob = nil
        hlsPinnedSelection = nil
        if case .ready(_, _, let player) = review {
            player.pause()
            player.replaceCurrentItem(with: nil)
        }
        review = nil
    }

    func encodeReviewedIntervalB() {
        guard let owner, owner.isLive else { return }
        encodeReviewedIntervalB(player: owner.server.deliveryPlayer)
    }

    var offersReviewedIntervalEncode: Bool { clientKind != "hls" || showingHLSMonitor }

    func encodeReviewedIntervalB(player: Data?) {
        guard intervalEncodeJob == nil, offersReviewedIntervalEncode,
              case .ready(_, let playback, _) = review, playback.canEncode,
              clientKind != "hls" || playback.pinnedHLS != nil else {
            intervalEncodeMessage = "B encoding needs a current interval with a lossless program copy."
            return
        }
        guard let player else {
            intervalEncodeMessage = "The local delivery settings are missing."
            return
        }
        startIntervalEncode { try playback.encodeB(player: player, task: $0) }
    }

    func startIntervalEncode(_ encode: @escaping (VMAFJob) throws -> Pick) {
        guard intervalEncodeJob == nil else { return }
        let job = VMAFJob()
        intervalEncodeJob = job
        intervalEncodeBusy = true
        intervalEncodeMessage = "Encoding the reviewed interval…"
        if !job.start({ [weak self] in
            let result = Result { try encode(job) }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.intervalEncodeJob === job else { return }
                self.intervalEncodeJob = nil
                self.intervalEncodeBusy = false
                switch result {
                case .success(let file):
                    self.encodedIntervalB = file
                    self.intervalEncodeMessage = "Encoded B take ready."
                case .failure(DeliveryEncode.Failure.master):
                    self.intervalEncodeMessage = "The reviewed interval is missing or its program copy is unsupported."
                case .failure(let error):
                    self.intervalEncodeMessage = DeliveryEncode.Failure.message(error)
                }
            }
        }) {
            intervalEncodeJob = nil
            intervalEncodeBusy = false
            intervalEncodeMessage = "Another local job is running. Try again after it finishes."
        }
    }

    func cancelIntervalEncode() {
        guard let job = intervalEncodeJob else { return }
        intervalEncodeJob = nil
        intervalEncodeBusy = false
        job.cancel()
        intervalEncodeMessage = "Interval encode cancelled."
    }

    func loadEncodedIntervalB() {
        guard let owner, owner.isLive, owner.tuner?.attachedSheet == nil,
              prepareEncodedIntervalB(for: owner.recording) else { return }
        owner.closeTuner(load: true)
    }

    func prepareEncodedIntervalB(for recording: LiveRecording) -> Bool {
        guard intervalEncodeJob == nil, let file = encodedIntervalB else { return false }
        guard file.current else {
            encodedIntervalB = nil
            intervalEncodeMessage = "The encoded interval is missing or changed. Encode it again."
            return false
        }
        recording.prepareIntervalB(file)
        return true
    }

    func recordToDisk() {
        guard canRecordToDisk, !running, let window = owner?.tuner,
              window.attachedSheet == nil else { return }
        let selection = runID, options = arguments, pid = ratePID
        let selectedEndpoint = endpoint, selectedRetry = retryOnce
        let panel = NSSavePanel()
        panel.title = "Record incoming TS to a new file"
        panel.nameFieldStringValue = "Live-\(side.uppercased())-\(UUID().uuidString.prefix(8)).ts"
        panel.prompt = "Record"
        panel.message = mode == "hls" ?
            "Choose a new local .ts file. Record saves every verified whole HLS TS segment received until Stop or low disk space. Monitoring and its rolling sample are separate. Record only a feed you have permission to save." :
            "Choose a new local .ts file. Recording stops early to keep 72 MiB free on that volume. The monitor keeps running and its sample stays separate."
        panel.beginSheetModal(for: window) { [weak self] result in
            guard result == .OK, let url = panel.url, let self,
                  self.owner?.tuner === window, self.runID == selection,
                  self.arguments == options, self.ratePID == pid,
                  self.endpoint == selectedEndpoint, self.retryOnce == selectedRetry else { return }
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
        guard recordTo == nil || (monitor && canRecordToDisk) else { return }
        let window = monitor ? 30 : test ? LiveSignal.captureSeconds : seconds
        do {
            if mode == "hls" {
                try startHLSCapture(seconds: window, monitor: monitor, recordTo: recordTo)
                return
            } else if isClient {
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
            beginRun(kind: isClient ? mode : nil, monitor: monitor, seconds: window, recordTo: recordTo, test: test)
        } catch {
            warning = true
            message = error.localizedDescription
        }
    }

    private func beginRun(kind: String?, monitor: Bool, seconds: Int, recordTo: URL? = nil, test: Bool = false) {
        returnLive()
        hlsSample = nil
        receipt = nil
        progress = nil
        rates = []
        destination = recordTo
        wholeTake = nil
        monitoring = monitor
        stopping = false
        started = Date()
        clientKind = kind
        runID = UUID()
        duration = seconds
        setReport(nil)
        running = true
        message = kind == "hls" && recordTo != nil ? "Waiting for whole HLS TS segments to record…" :
            test ? "Opening receiver before sending the test tape…" :
            kind != nil ? "Receiving and checking the stream…" : "Opening receiver…"
        warning = false
    }

    private func startHLSCapture(seconds: Int, monitor: Bool, recordTo: URL?) throws {
        let script = Bundle.main.bundleURL.resolvingSymlinksInPath()
            .appendingPathComponent("Contents/Resources/Receivers/sample.py")
        try launchHLS(seconds: seconds, monitor: monitor, script: script, recordTo: recordTo)
    }

#if VB_HLS_TEST
    func startHLSCapture(seconds: Int, monitor: Bool, script: URL, recordTo: URL? = nil) throws {
        try launchHLS(seconds: seconds, monitor: monitor, script: script, recordTo: recordTo)
    }
#endif

    private func launchHLS(seconds: Int, monitor: Bool, script: URL, recordTo: URL?) throws {
        guard !running else { return }
        if let recordTo {
            guard monitor else { throw StreamFailure("HLS recording requires continuous monitoring.") }
            try WholeTake.validateNew(recordTo)
        }
        guard script.resolvingSymlinksInPath().path == script.path,
              let details = try? script.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
              details.isRegularFile == true, details.volumeIsLocal == true,
              let python = try? VMAFJob.Tools.resolve("bin/python3", "python") else {
            throw HLSReceiptCapture.Failure.launch
        }

        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        guard probe.deletingLastPathComponent() == ffmpeg.deletingLastPathComponent() else {
            throw VMAFJob.Failure.missing
        }
        // The lease has an immutable path and removes the directory on last release.
        nonisolated(unsafe) let staging = try ArrivalFolder()
        // After initialization the archive belongs to the receive queue.
        nonisolated(unsafe) let archive = try recordTo.map { try HLSArchive(destination: $0) }
        let capture = try HLSReceiptCapture(python: python, script: script,
            endpoint: endpoint.trimmingCharacters(in: .whitespacesAndNewlines), seconds: seconds,
            directory: staging.url.deletingLastPathComponent(), monitor: monitor, retry: retryOnce)
        let job = VMAFJob()
        hlsCapture = capture
        hlsPlaybackJob = job
        stream.discard()
        receiver.discard()
        beginRun(kind: "hls", monitor: monitor, seconds: seconds, recordTo: recordTo)
        // The monitor drains continuously while the review queue prepares playback.
        let captureQueue = monitor ? DispatchQueue.global(qos: .userInitiated) : reviewQueue
        captureQueue.async { [weak self] in
            let received = Result {
                if monitor {
                    return try capture.receiveRolling(archive: archive) { metrics, retained in
                        let stoppedForSpace = archive?.stoppedForSpace == true
                        DispatchQueue.main.sync { [weak self] in
                            guard let self, self.hlsCapture === capture else { return }
                            self.update(StreamProgress(schema: "live-monitor/1", stop: "progress",
                                elapsed_ms: metrics[0], packets: metrics[1], sample_bytes: retained,
                                pids: metrics[2], bitrate_bps: metrics[3], continuity_errors: metrics[4],
                                transport_errors: metrics[5]))
                            if !self.stopping, recordTo != nil {
                                self.warning = stoppedForSpace
                                self.message = stoppedForSpace ?
                                    "Low disk space ended recording early. The rolling sample continues. Stop to save the recorded part." :
                                    "Recording whole HLS TS segments."
                            }
                        }
                    }
                }
                return try capture.receive(file: staging.url, seconds: seconds)
            }
            let recording: Result<WholeTake, Error>? = recordTo.flatMap { target in
                guard let archive, case .success = received else { return nil }
                // Finalize the disk recording before probing the independent rolling sample.
                return Result {
                    let bytes = try archive.finish()
                    guard let take = WholeTake(target, completeBytes: bytes, early: archive.stoppedForSpace) else {
                        throw StreamFailure("Could not verify a saved HLS recording.")
                    }
                    return take
                }
            }
            let result = Result<(PreviousInterval, PreviousInterval.Playback?), Error> {
                let committed = try received.get()
                guard !job.isCancelled else { throw CocoaError(.userCancelled) }
                let interval = try PreviousInterval(packets: 0..<(committed.length / OpenLiveTake.packetSize))
                try committed.data.write(to: interval.url, options: .withoutOverwriting)
                if monitor {
                    try Self.verifyHLSMonitorSample(interval.url, seconds: seconds, probe: probe, job: job)
                    return (interval, nil)
                }
                let playback = try interval.playback(task: job, allowDamagedPreview: false)
                let movie = try MovieReader.inspect(url: playback.file.url)
                guard movie.durationUs > 0, movie.durationUs <= seconds * 1_000_000 else {
                    throw StreamFailure("The whole HLS segments did not fit the capture window. Try a longer capture.")
                }
                return (interval, playback)
            }
            DispatchQueue.main.async { [weak self] in
                guard let self, self.hlsCapture === capture else { return }
                if monitor { self.returnLive() }
                self.hlsCapture = nil
                self.hlsPlaybackJob = nil
                self.destination = nil
                self.running = false
                self.stopping = false
                switch result {
                case .success(let sample):
                    self.hlsSample = sample
                    self.message = monitor ? "Rolling HLS sample verified. Ready to load." :
                        "Whole HLS TS segments verified. Ready to review or load."
                case .failure(let error):
                    self.warning = true
                    self.message = (recordTo != nil && recording == nil ? error.localizedDescription : nil) ??
                        (error as? HLSReceiptCapture.Failure)?.localizedDescription ??
                        (error as? HLSSegmentReceipts.Failure)?.localizedDescription ??
                        (error as? StreamFailure)?.localizedDescription ??
                        "Could not prepare playback from the received HLS TS segments."
                }
                if let recordTo {
                    self.finishHLSRecording(recording, target: recordTo)
                }
                self.publishStatus()
            }
        }
    }

    private func finishHLSRecording(_ result: Result<WholeTake, Error>?, target: URL) {
        let sample = hlsSample == nil ? "Rolling sample unavailable. " + message :
            "The verified rolling sample is separate."
        switch result {
        case .success(let take) where take.current:
            wholeTake = take
            warning = warning || take.early
            let saved = take.early ? "Low disk space ended recording early. Saved the recorded part to" :
                "Saved the whole HLS recording to"
            message = "\(saved) \(target.lastPathComponent). \(sample)"
        case .success:
            warning = true
            message = "The saved HLS recording changed. Choose the file again in MPEG-TS. \(sample)"
        case .failure(let error):
            warning = true
            message = "Could not finalize the HLS recording. \(error.localizedDescription) Check the destination for any partial file. \(sample)"
        case nil:
            warning = true
            message += " HLS recording was interrupted. Check the destination for any partial file."
        }
    }

    func reviewHLSCapture() {
        guard owner?.isLive == true, hlsReviewAvailable, review == nil, let hlsSample,
              let playback = hlsSample.playback else { return }
        review = .ready(hlsSample.interval, playback, AVPlayer(url: playback.file.url))
    }

    nonisolated private static func verifyHLSMonitorSample(_ url: URL, seconds: Int, probe: URL, job: VMAFJob) throws {
        struct Report: Decodable {
            struct Track: Decodable { let codec_type: String? }
            struct Format: Decodable { let duration: String? }
            let streams: [Track]
            let format: Format
        }
        let folder = url.deletingLastPathComponent()
        let reportURL = folder.appendingPathComponent("Probe.json")
        defer { try? FileManager.default.removeItem(at: reportURL) }
        let input = try FileHandle(forReadingFrom: url)
        defer { try? input.close() }
        try job.invoke([probe.path, "-v", "quiet", "-protocol_whitelist", "fd", "-f", "mpegts",
                        "-probesize", "1048576", "-analyzeduration", "1000000", "-i", "fd:",
                        "-show_entries", "stream=codec_type:format=duration", "-of", "json", "-o", reportURL.path],
                       ["HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"], folder,
                       timeoutSeconds: 4, standardInput: input)
        let report = try FileHandle(forReadingFrom: reportURL)
        defer { try? report.close() }
        guard let data = try report.read(upToCount: 262_145), data.count <= 262_144,
              let info = try? JSONDecoder().decode(Report.self, from: data),
              info.streams.contains(where: { $0.codec_type == "video" || $0.codec_type == "audio" }),
              let duration = info.format.duration.flatMap(Double.init), duration > 0, duration <= Double(seconds)
        else { throw StreamFailure("Could not verify the latest whole HLS TS segments within the sample limit.") }
    }

    func reviewHLSSegments(_ selection: HLSRollingWindow.Selection,
                           prepare: @escaping (PreviousInterval, VMAFJob) throws -> PreviousInterval.Playback = {
                               try $0.playback(task: $1, allowDamagedPreview: false)
                           }) {
        guard showingHLSMonitor, review == nil, !hlsReviewBusy, let capture = hlsCapture,
              let rolling = capture.rolling else { return }
        guard let committed = try? rolling.read(selection) else {
            review = .failed("The selected HLS segments expired. Return live and choose a newer interval.")
            return
        }
        let job = VMAFJob()
        reviewJob = job
        hlsReviewBusy = true
        review = .preparing
        reviewQueue.async { [weak self] in
            let result = Result {
                guard !job.isCancelled else { throw CocoaError(.userCancelled) }
                let start = Int(committed.offset / 188)
                let interval = try PreviousInterval(packets: start..<(start + committed.length / 188),
                                                    pinnedHLS: committed)
                try committed.data.write(to: interval.url, options: .withoutOverwriting)
                let playback = try prepare(interval, job)
                guard playback.snapshot.url == interval.url, playback.snapshot.current else {
                    throw TransportMovie.Failure.input
                }
                return (interval, playback)
            }
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.hlsReviewBusy = false
                guard self.reviewJob === job, self.hlsCapture === capture, self.showingHLSMonitor else { return }
                self.reviewJob = nil
                switch result {
                case .success(let (interval, playback)):
                    self.review = .ready(interval, playback, AVPlayer(url: playback.file.url))
                case .failure:
                    self.review = .failed("Could not play the selected whole HLS TS segments.")
                }
            }
        }
    }

    private func discardHLSCapture() {
        hlsCapture?.cancel()
        hlsCapture = nil
        hlsPlaybackJob?.cancel()
        hlsPlaybackJob = nil
        hlsSample = nil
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
        let wasWriting = report?.recording?.state == "writing"
        setReport(data)
        publishStatus()
        guard !stopping else { return }
        if let destination {
            let writing = data.recording?.state == "writing"
            if writing && !wasWriting {
                openTake = OpenLiveTake(destination: destination)
            } else if !writing && wasWriting {
                openTake = nil
                returnLive()
            }
            if let r = data.recording, let why = r.earlyMessage, ["saved", "empty"].contains(r.state) {
                warning = true
                let result = r.state == "saved" ? "Saved the recorded part." : "No recording was saved."
                message = "\(why) \(result) Monitoring continues."
                return
            }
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
        returnLive()
        openTake = nil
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
        returnLive()
        openTake = nil
        stopping = true
        message = destination == nil ? "Finishing the latest sample…" : "Finishing the recording and sample…"
        if let hlsCapture, clientKind == "hls" { hlsCapture.stop() }
        else if showingClient { stream.stop() } else { receiver.stop() }
    }

    func cancel() {
        guard running else { return }
        let recordingHLS = clientKind == "hls" && destination != nil
        returnLive()
        openTake = nil
        stopSignal()
        receiver.cancel()
        stream.cancel()
        discardHLSCapture()
        clientKind = nil
        running = false
        monitoring = false
        stopping = false
        progress = nil
        rates = []
        setReport(nil)
        warning = false
        message = recordingHLS ? "HLS recording interrupted. Check the destination for saved or partial media." :
            destination == nil ? "Cancelled. No partial recording was kept." :
            "Recording interrupted. Check for a .partial file at the destination."
        destination = nil
        wholeTake = nil
        publishStatus()
    }

    func clear() {
        returnLive()
        runID = UUID()
        cancelIntervalEncode()
        encodedIntervalB = nil
        intervalEncodeMessage = nil
        openTake = nil
        destination = nil
        wholeTake = nil
        stopSignal()
        receiver.discard()
        stream.discard()
        discardHLSCapture()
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
    private var intervalB: Pick?
    func prepareIntervalB(_ file: Pick) {
        prepare(file.url, lease: file as AnyObject, packetsOnly: false, side: "b")
        intervalB = file
    }
    func routeIntervalB(to capture: CaptureBridge) -> [URL]? {
        guard let file = intervalB else { return nil }
        clear()
        return capture.stageLiveIntervalB(file) ? [file.url] : nil
    }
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
    func clear() { selectionID = UUID(); waiting = false; pending = nil; lease = nil; timing = nil; pair = nil; secondTiming = nil; intervalB = nil }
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
            let id = self.intervalB != nil ? "live-interval-b" : self.pair != nil ? "live-pair" :
                self.packetsOnly ? "ts-scan-" + deck : self.side == "both" ? "live-both" : deck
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
        guard multiple == (intervalB == nil && (pair != nil || (side == "b" && !packetsOnly))),
              let window = owner.window, let url = owner.web.url, !owner.isLive,
              owner.server.localPath(url) == "lab/videobench/index.html" else { clear(); completion(nil); return true }
        if intervalB != nil {
            completion(routeIntervalB(to: owner.capture))
            return true
        }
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
    @State private var reviewPosition = Double(OpenLiveTake.latestPosition)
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
                    if live.mode != "hls" || live.continuous {
                        Toggle("Retry once", isOn: $live.retryOnce).toggleStyle(.checkbox)
                            .help("Try once more after a disconnect, timeout or expired live segment. Attempts are never combined.")
                    }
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
                if live.canRecordToDisk {
                    Button("Record to disk…") { live.recordToDisk() }
                        .help(live.mode == "hls" ?
                              "Save verified whole TS segments from a direct HLS media playlist. The rolling sample stays separate." :
                              "Record all accepted TS packets while monitoring. The 32 MiB limit applies only to the rolling sample. Recording reserves 72 MiB of free space.")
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

    @ViewBuilder private var previousReview: some View {
        if let review = live.review {
            HStack(spacing: 12) {
                Button(live.showingHLSCapture ? "Close review" : "Return live") {
                    live.returnLive()
                    if live.showingHLSMonitor { reviewPosition = Double(OpenLiveTake.latestPosition) }
                }
                    .help(live.showingHLSCapture ? "Close playback of the capture." :
                          live.showingHLSMonitor ? "Close playback and keep receiving HLS." :
                          "Close the recorded interval and keep monitoring.")
                switch review {
                case .preparing:
                    ProgressView().controlSize(.small)
                        .accessibilityLabel(live.clientKind == "hls" ? "Preparing HLS review" : "Preparing recorded interval")
                    Text(live.clientKind == "hls" ? "Preparing HLS review…" : "Preparing recorded interval…")
                case .failed(let message):
                    Text(message).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true)
                case .ready(let interval, let playback, _):
                    let program = playback.program.map { " · Program \($0)" } ?? ""
                    Text("\(live.clientKind == "hls" ? "HLS" : "Take") packets \(interval.packets.lowerBound + 1)–\(interval.packets.upperBound)" + program)
                        .monospacedDigit()
                }
                Spacer()
            }
            if case .ready(_, _, let player) = review {
                VideoPlayer(player: player).frame(height: 242)
                    .accessibilityLabel(live.clientKind == "hls" ? "HLS segment playback" : "Recorded interval playback")
                if live.clientKind != "hls" {
                    Text("Playback starts at the first decodable picture and may skip damaged pictures.")
                        .font(.callout).foregroundStyle(quiet)
                }
            }
        } else if live.showingHLSCapture {
            Button("Review HLS capture") { live.reviewHLSCapture() }
                .disabled(!live.hlsReviewAvailable)
        } else if live.showingHLSMonitor {
            let choices = live.hlsSelections
            let selection = live.hlsPinnedSelection ?? choices.last
            let position = Binding(get: { reviewPosition }, set: { position in
                reviewPosition = position
                live.selectHLSReview(at: Int(position), from: choices)
            })
            HStack {
                Text("Earlier")
                Slider(value: position, in: 0...Double(OpenLiveTake.latestPosition), step: 1) {
                    Text("HLS review position")
                }
                .labelsHidden()
                .disabled(choices.count < 2 && live.hlsPinnedSelection == nil)
                Text("Latest")
                Button("Review HLS") {
                    if live.owner?.isLive == true, let selection { live.reviewHLSSegments(selection) }
                }.disabled(selection == nil || live.hlsReviewBusy)
                if let selection {
                    Text("Segments \(selection.sequences.lowerBound)–\(selection.sequences.upperBound)")
                        .foregroundStyle(quiet).monospacedDigit()
                }
            }
        } else {
            let position = Int(reviewPosition)
            let packets = live.reviewPackets(at: position)
            let latestStart = live.reviewPackets(at: OpenLiveTake.latestPosition)?.lowerBound ?? 0
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Start of take")
                    Slider(value: $reviewPosition, in: 0...Double(OpenLiveTake.latestPosition), step: 1) {
                        Text("Review position in take")
                    }
                    .labelsHidden()
                    .accessibilityValue(packets.map { Text("Starts at packet \($0.lowerBound + 1)") } ?? Text("Unavailable"))
                    Text("Latest")
                }
                .disabled(latestStart == 0)
                HStack {
                    Button("Review previous") { live.reviewPrevious(at: position) }
                        .disabled(packets == nil)
                        .help("Play up to 8 MiB of complete packets from this position. Duration varies with the stream.")
                    if let packets {
                        Text("Take packets \(packets.lowerBound + 1)–\(packets.upperBound)")
                            .foregroundStyle(quiet).monospacedDigit()
                    }
                }
            }
        }
    }

    @ViewBuilder private var intervalEncode: some View {
        if case .ready(_, let playback, _) = live.review, live.offersReviewedIntervalEncode {
            if playback.canEncode {
                Button("Encode reviewed interval for B") { live.encodeReviewedIntervalB() }
                    .disabled(live.intervalEncodeBusy)
                    .help("Make a source-size H.264 MP4 from this fixed interval. Load it on B separately.")
            } else {
                Text("B encoding needs a current interval with a verified program copy.")
                    .font(.callout).foregroundStyle(quiet)
            }
        }
        if live.intervalEncodeBusy || live.encodedIntervalB != nil || live.intervalEncodeMessage != nil {
            HStack {
                if let message = live.intervalEncodeMessage {
                    Text(message).font(.callout).fixedSize(horizontal: false, vertical: true)
                }
                if live.intervalEncodeBusy {
                    Button("Cancel encode") { live.cancelIntervalEncode() }
                } else if live.encodedIntervalB != nil {
                    Button("Open encoded take on B") { live.loadEncodedIntervalB() }
                        .help("Return to the decks and add the encoded take to B. The tuner keeps receiving.")
                }
            }
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 13) {
                fields
                status
                if let destination = live.destination {
                    RecordingDestination(destination: destination).id(destination)
                    if live.clientKind != "hls" { previousReview }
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
                if live.showingHLSCapture {
                    Text("Timed HLS review uses whole, unencrypted TS segments from one direct media playlist.")
                        .foregroundStyle(quiet)
                    previousReview
                } else if live.showingClient {
                    DeliveryReadout(live: live)
                    if live.showingHLSMonitor { previousReview }
                } else {
                    if live.report != nil { ArrivalAlarmLog(alarms: live.alarms) }
                    ArrivalGraphs(display: live.arrivalDisplay, toggleFreeze: live.toggleFreeze,
                                  seconds: live.report == nil && !live.running ?
                                  (live.continuous ? 30 : live.seconds) : live.duration,
                                  isRTP: live.mode == "rtp").id(live.runID)
                    Text(diagnostic).font(.system(size: 12, design: .monospaced)).foregroundStyle(quiet)
                }
                intervalEncode
                Divider()
                if live.usesSeparateSample {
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
                    Button(live.usesSeparateSample ? "Save sample…" : "Save TS…") { live.save() }
                }
                .controlSize(.large).disabled(!live.hasSample)
                .padding(.trailing, 85)
                .overlay(alignment: .trailing) {
                    Button("Clear") { live.clear() }.controlSize(.large)
                        .disabled(live.running || (live.wholeTake == nil && live.receipt == nil && live.report == nil &&
                                                  live.progress == nil && !live.hasSample && !live.warning))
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
        .onChange(of: live.runID) { reviewPosition = Double(OpenLiveTake.latestPosition) }
        .onDisappear { live.returnLive() }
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
