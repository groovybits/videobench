import AppKit
import WebKit

// Only the private serial queue touches the reader. Ask for one small batch
// at a time so a covered window cannot leave an unbounded pile of pixel data.
private final class DecodeJob {
    var reader: MovieReader?
    var fields: FieldReader?
    var file: Pick?
    func close() {
        reader?.cancel()
        reader = nil
        fields = nil
        file = nil
    }
    func pull() throws -> [String: Any] {
        guard reader != nil || fields != nil else { throw CocoaError(.fileReadUnknown) }
        var frames = [[String: Any]]()
        var bytes = 0
        while frames.count < 16 && bytes < 768 * 1024 {
            if let fields, let frame = try fields.next() {
                frames.append(frame)
                bytes += (frame["pixels"] as? String)?.utf8.count ?? 0
            } else if let frame = try reader?.next() {
                bytes += frame.rgba.count
                frames.append(["us":frame.timeUs, "pixels":frame.rgba.base64EncodedString()])
            } else {
                guard file?.current == true else { throw CocoaError(.fileReadUnknown) }
                close()
                return ["frames":frames, "done":true]
            }
        }
        return ["frames":frames, "done":false]
    }
}

// The desktop decoder, score and encoder need local grants for the very
// same media bytes as the web player. Only the built-in demo modules
// are eligible. Picks retain this private folder until the last job ends.
final class DemoReel {
    private let folder: URL
    private init() throws {
        folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
            .appendingPathComponent("VideoBench-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                 attributes: [.posixPermissions: 0o700])
    }
    deinit { try? FileManager.default.removeItem(at: folder) }

    static func isBroadcast(_ kind: String) -> Bool { kind == "spts" || kind == "mpts" }

    static func load(_ kind: String, from server: StaticServer, single: Bool = false) throws -> [(Pick, [String: Any])] {
        let invalid = CocoaError(.fileReadCorruptFile)
        let broadcast = isBroadcast(kind)
        let ids: [String]
        if single || kind == "master" {
            ids = [kind]
        } else {
            guard let master = StaticServer.demoMasters[kind] else { throw invalid }
            ids = [master, kind]
        }
        let storage = try DemoReel()
        return try ids.map { id in
            // Treat the module as bounded data. Never evaluate script text.
            guard let data = server.demoModule(id), data.count <= 64 * 1024 * 1024,
                  let source = String(data: data, encoding: .ascii) else { throw invalid }
            let module = source.trimmingCharacters(in: .whitespacesAndNewlines)
            guard module.hasPrefix("export default '") && module.hasSuffix("';") ||
                  module.hasPrefix("export default \"") && module.hasSuffix("\";") else { throw invalid }
            let encoded = String(module.dropFirst("export default '".count).dropLast(2))
            guard let bytes = Data(base64Encoded: encoded), bytes.count >= 12 else { throw invalid }
            if broadcast {
                guard bytes.count >= 3 * 188, bytes.count % 188 == 0,
                      stride(from: 0, to: bytes.count, by: 188).allSatisfy({ bytes[$0] == 0x47 })
                else { throw invalid }
            } else if !bytes[4..<8].elementsEqual("ftyp".utf8) { throw invalid }
            let url = storage.folder.appendingPathComponent("VideoBench-\(id)")
                .appendingPathExtension(broadcast ? "ts" : "mp4")
            try bytes.write(to: url, options: .withoutOverwriting)
            guard let pick = Pick(url, retaining: storage), pick.size == bytes.count else { throw invalid }
            return (pick, ["base64": encoded, "modified": floor(pick.modified.timeIntervalSince1970 * 1000)])
        }
    }
}

final class CaptureBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var owner: BenchWindow?
    private let queue = DispatchQueue(label: "net.ensomnia.videobench.decode", qos: .userInitiated)
    private var pending = [Pick]()
    private var tunerPair: AnyHashable?
    private var loadingReel: UUID?
    private var take: CameraTake? { didSet { notifyMedia() } }
    private var writingTake = false { didSet { notifyMedia() } }
    var onMediaChange: ((Bool, Bool, Bool) -> Void)?
    private var tunerRunning = false
    func tunerChanged(_ running: Bool) {
        tunerRunning = running
        notifyMedia()
    }
    private func notifyMedia(changed: Bool = false) {
        onMediaChange?(encoding != nil, take != nil || writingTake || tunerRunning, changed)
    }
    private var variants = [Pick?]()
    private var quickBRecall: QuickEncodes.Recall?
    // The web picker can reject a list before it ever requests slot zero.
    // Keep the previously selected group available until the new one commits.
    private var pendingRecipe = false
    private var pendingVariants = [Pick?]() {
        didSet { pendingRecipe = false }
    }
    private var pendingStopped: StoppedProgram?
    private var pendingSavedB: DeliveryEncode.SavedB? {
        didSet { pendingStopped = nil }
    }
    private var selectedSavedB: DeliveryEncode.SavedB?
    // In creation order, including the active entry. A normal selection on
    // either side ends the run. Only a successful disk commit restores it.
    private var savedHistory = [DeliveryEncode.SavedB]()
    private var deckGeneration = UUID()
    // Rebind only after a verified B switch. Any other deck change revokes the round trip.
    private var originalBRecall: (saved: DeliveryEncode.SavedB, generation: UUID)?
    // Only prepare(recorded:) establishes provenance. Retain both the stopped
    // recording and its lossless program copy across the saved-B round trip.
    private struct StoppedProgram {
        let take: Pick
        let copy: Pick
        let movie: Pick
        let revision: DeliveryEncode.Revision

        init?(_ take: Pick, _ program: Pick) {
            guard take.current, program.current, program.recording != nil,
                  !program.isPreviewProxy, !program.isGeneratedTransportReview,
                  program.original == nil, let movie = Pick(program.url),
                  let revision = DeliveryEncode.Revision(program.url) else { return nil }
            self.take = take
            self.copy = program
            self.movie = movie
            self.revision = revision
        }

        func matches(_ pick: Pick?) -> Bool {
            guard let pick else { return false }
            return pick.identity == copy.identity && pick.url == copy.url &&
                pick.recording === copy.recording && pick.playbackGrant == copy.playbackGrant &&
                take.current && pick.current && movie.current && DeliveryEncode.Revision(movie.url) == revision
        }
    }
    private var pendingPrograms = [StoppedProgram]()
    private var programs = [StoppedProgram]()
    private var stoppedB: (program: StoppedProgram, token: String)?
    private var stoppedRecall: (program: StoppedProgram, choices: [Pick?], programs: [StoppedProgram])?

    private func programReply(_ pick: Pick, ticket: Pick.Download?) -> Any {
        let response: Any = ticket.map { $0.reply as Any } ?? pick.selectionReply
        guard let program = programs.first(where: { $0.matches(pick) }) else { return response }
        let token = UUID().uuidString
        stoppedB = (program, token)
        var result = response as? [String: Any] ?? [:]
        result["selected"] = true
        result["transportProgram"] = true
        result["stoppedProgram"] = token
        return result
    }

    // FolderB accepts ordinary movie picks. Project only the verified MP4,
    // leaving the actual deck and its transport/download grants untouched.
    private func deliveryDecks(_ program: StoppedProgram?) -> [String: Pick] {
        var result = decks
        if let program { result["b"] = program.movie }
        return result
    }

    private var originalBRevision: DeliveryEncode.Revision?
    private var decks = [String: Pick]() {
        didSet {
            pendingVariants.removeAll()
            deckGeneration = UUID()
            originalBRecall = nil
            stoppedRecall = nil
            if oldValue["b"]?.recording !== decks["b"]?.recording || oldValue["b"]?.url != decks["b"]?.url ||
                oldValue["b"]?.playbackGrant != decks["b"]?.playbackGrant {
                stoppedB = nil
                programs.removeAll()
            }
            notifyMedia(changed: true)
            savingTransport?.cancel()
            for side in ["a", "b"] where oldValue[side]?.recording !== decks[side]?.recording ||
                oldValue[side]?.playbackGrant != decks[side]?.playbackGrant ||
                oldValue[side]?.url != decks[side]?.url || oldValue[side]?.identity != decks[side]?.identity {
                originalTickets[side] = nil
                transportReads[side] = nil
            }
            pendingSavedB = nil
            savedHistory.removeAll()
            if oldValue["b"]?.identity != decks["b"]?.identity || oldValue["b"]?.url != decks["b"]?.url {
                quickBRecall = nil
                originalBRevision = decks["b"].flatMap { DeliveryEncode.Revision($0.url) }
            }
            if oldValue["b"]?.identity != decks["b"]?.identity { selectedSavedB = nil }
        }
    }

    func savedPlayback(_ marker: String) -> URL? {
        if marker.hasPrefix("saved-b-review-") {
            return pendingSavedB?.reviewURL(marker, decks: deliveryDecks(pendingStopped), generation: deliveryGeneration(pendingStopped))
                ?? selectedSavedB?.reviewURL(marker, decks: decks)
        }
        return selectedSavedB?.playback(marker, deck: decks["b"])
    }
    private var transportReads = [String: (grant: String, next: Int)]()
    private var job: DecodeJob?
    private var preparation: VMAFJob?
    private var quality: VMAFJob?
    private var transport: VMAFJob?
    private var progress: EncodeProgress?
    private var polling = false
    private var deliveryPanel: NSOpenPanel?
    private var deliveryCheck: UUID?
    private var stopAndSave: DeliveryEncode.StopAndSave?
    private var encoding: VMAFJob? {
        didSet { progress = nil; stopAndSave = nil; notifyMedia() }
    }
    private var pendingEncode: (batch: QuickEncodes.Replacement, pair: Tape.PairGrant?)?
    private var pendingLiveIntervalB: (file: Pick, generation: UUID)?
    private var pendingDelivery: (grant: DeliveryEncode.Replacement, generation: UUID, revisionsCurrent: () -> Bool)?
    #if VB_LIBAV_CHECK
    private var deliveryHandoff: (marker: String, url: () -> URL?)?

    func takeDeliveryHandoff(_ marker: String) -> URL? {
        guard let handoff = deliveryHandoff, handoff.marker == marker else { return nil }
        deliveryHandoff = nil
        return handoff.url()
    }

    private func openDeliveryHandoff(_ data: [String: Any], in owner: BenchWindow,
                                     reply: @escaping (Any?, String?) -> Void) {
        guard data.count == 4, let token = data["token"] as? String, let part = data["part"] as? String,
              let id = data["id"] as? String, UUID(uuidString: id)?.uuidString == id,
              let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html",
              deliveryHandoff == nil else { reply(false, nil); return }
        let generation = deckGeneration
        let marker = "delivery-handoff-" + id
        let current = { [weak self, weak owner] () -> URL? in
            guard let self, let owner, self.deckGeneration == generation, owner.web.url == page,
                  !owner.isLive, self.canSwitchToLive else { return nil }
            if part == "review" { return self.savedPlayback("saved-b-review-" + token) }
            guard let delivery = self.pendingDelivery, delivery.grant.token == token,
                  delivery.generation == generation, delivery.revisionsCurrent() else { return nil }
            if let source = self.pendingDeliverySource, !source.current(self.decks, generation: generation) {
                return nil
            }
            let source = self.pendingDeliverySource?.master ?? self.decks["a"]?.source
            return delivery.grant.handoffURL(part: part, source: source)
        }
        guard current() != nil else { reply(false, nil); return }
        deliveryHandoff = (marker, current)
        // Use the same native-initiated input click as TapeDeck. The panel
        // delegate supplies only this one current URL and presents no UI.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            if self?.deliveryHandoff?.marker == marker { self?.deliveryHandoff = nil }
        }
        owner.web.evaluateJavaScript("""
            (() => {
                const input = document.getElementById('native-delivery-handoff');
                if (input?.dataset.deliveryHandoff !== '\(id)') return false;
                input.click();
                return true;
            })()
            """) { [weak self] value, error in
                let clicked = error == nil && value as? Bool == true
                if !clicked, self?.deliveryHandoff?.marker == marker { self?.deliveryHandoff = nil }
                reply(clicked, nil)
            }
    }
    #endif
    private var pendingDeliverySource: DeliveryEncode.FolderB?
    private var reviewGeneration: UUID?
    private var tapePair: Tape.PairGrant?
    private var reviewGrant: Tape.ReviewGrant?
    private var reviewing = false
    private var ranking: Task<Void, Never>?

    private var originalTickets = [String: Pick.Download]()
    private var savingTransport: Progress?

    private func saveTransport(_ data: [String: Any], side: String,
                               reply: @escaping (Any?, String?) -> Void) {
        guard data.count == 3, side == "a" || side == "b", savingTransport == nil,
              let owner, let window = owner.window, owner.web.window === window,
              let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html",
              window.attachedSheet == nil, let token = data["ticket"] as? String,
              let ticket = originalTickets[side], ticket.accepts(decks[side], token: token)
        else { reply("changed", nil); return }
        let generation = deckGeneration
        let valid = { [weak self, weak owner, weak window] in
            guard let self, let owner, let window, self.owner === owner,
                  owner.web.window === window, owner.web.url == page, !owner.isLive,
                  self.deckGeneration == generation, self.originalTickets[side]?.token == token else { return false }
            return ticket.accepts(self.decks[side], token: token)
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Save original"
        panel.message = "Choose a folder for the full TS recording. All programs and tracks are included. Existing files stay untouched."
        let progress = Progress(totalUnitCount: 1)
        savingTransport = progress
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let folder = panel.url else {
                self.savingTransport = nil
                reply(false, nil)
                return
            }
            guard valid() else { self.savingTransport = nil; reply("changed", nil); return }
            let access = folder.startAccessingSecurityScopedResource()
            // Keep long copies off the picture decoder’s serial queue.
            DispatchQueue.global(qos: .utility).async {
                let copy = Result { try ticket.stage(into: folder) { progress.isCancelled } }
                DispatchQueue.main.async {
                    defer {
                        // Ensure the partial disappears before relinquishing the folder grant.
                        if case .success(let pending) = copy { pending.discard() }
                        self.savingTransport = nil
                        if access { folder.stopAccessingSecurityScopedResource() }
                    }
                    guard valid() else { reply("changed", nil); return }
                    do {
                        try ticket.publish(copy.get(), selected: self.decks[side], canceled: progress.isCancelled)
                        reply(true, nil)
                    } catch CocoaError.fileWriteFileExists {
                        reply("exists", nil)
                    } catch {
                        reply(nil, "Could not save the original TS. Check the file and available space.")
                    }
                }
            }
        }
    }

    // One sequential pull per deck. Never use a caller-supplied path, slot
    // or service ID to look up a recording. Selection owns all three.
    private func transportChunk(_ side: String, _ data: [String: Any],
                                reply: @escaping (Any?, String?) -> Void) {
        let unavailable = "Recording changed or unavailable. Choose the TS file again."
        guard side == "a" || side == "b", let offset = EncodeProgress.integer(data["offset"], minimum: 0),
              data.count == (offset == 0 ? 3 : 4) else { reply(nil, "Unavailable"); return }
        guard let pick = decks[side], let recording = pick.recording else {
            if offset == 0 { reply(NSNull(), nil) } else { reply(nil, unavailable) }
            return
        }
        let grant: String
        if offset == 0 {
            guard transportReads[side]?.next != -1 else { reply(nil, "Read in progress."); return }
            grant = UUID().uuidString
        } else {
            guard let pending = transportReads[side], pending.next == offset,
                  data["grant"] as? String == pending.grant else { reply(nil, unavailable); return }
            grant = pending.grant
        }
        transportReads[side] = (grant, -1)
        queue.async {
            let bytes = pick.current ? try? recording.read(at: offset) : nil
            let encoded = bytes?.base64EncodedString()
            DispatchQueue.main.async {
                guard self.transportReads[side]?.grant == grant,
                      self.decks[side]?.recording === recording else { reply(nil, unavailable); return }
                self.transportReads[side] = nil
                guard let encoded, let count = bytes?.count else { reply(nil, unavailable); return }
                if offset + count < recording.size { self.transportReads[side] = (grant, offset + count) }
                var chunk: [String: Any] = ["grant": grant, "size": recording.size,
                    "program": recording.program, "pid": recording.pid, "data": encoded]
                if offset == 0 {
                    chunk["leadingBytes"] = recording.leadingBytes
                    chunk["audioPID"] = recording.audioPID
                    chunk["picturePackets"] = recording.picturePackets
                }
                reply(chunk, nil)
            }
        }
    }

    // Any newer grant supersedes both kinds of uncommitted recording.
    // Neither can clear a newer picker or consume a stale destination.
    private func clearPendingReplacements() {
        pendingEncode = nil
        pendingLiveIntervalB = nil
        pendingDelivery = nil
        #if VB_LIBAV_CHECK
        deliveryHandoff = nil
        #endif
        pendingDeliverySource = nil
        reviewGeneration = nil
        pendingSavedB = nil
    }

    private func cancelEncode() {
        clearPendingReplacements()
        encoding?.cancel()
        encoding = nil
        deliveryPanel?.cancel(nil)
        deliveryPanel = nil
    }

    private var originalBSelectionGeneration: UUID? {
        deliveryGeneration(nil)
    }

    private func deliveryGeneration(_ program: StoppedProgram?) -> UUID? {
        if let program {
            guard program.matches(decks["b"]), stoppedB?.program.movie.identity == program.movie.identity,
                  variants.isEmpty || variants.contains(where: { program.matches($0) }) else { return nil }
        } else if !variants.isEmpty { return nil }
        guard pending.isEmpty, pendingVariants.isEmpty,
              pendingEncode == nil, pendingDelivery == nil else { return nil }
        return deckGeneration
    }

    private func encodeDelivery(_ settings: Any?, toB: Bool, saveB: Bool, av1Review: Bool, requestID: Int?, owner: BenchWindow,
                                fromB: DeliveryEncode.FolderB? = nil, stopped: StoppedProgram? = nil, mpeg2Review: Bool = false, transportB: Bool = false,
                                reply: @escaping (Any?, String?) -> Void) {
        guard canSwitchToLive, loadingReel == nil, let window = owner.window, owner.web.window === window,
              window.attachedSheet == nil, let page = owner.web.url,
              owner.server.localPath(page) == "lab/videobench/index.html"
        else { reply(nil, "Finish the current job or close the dialog first."); return }
        #if VB_LIBAV_CHECK
        let directAV1FromB = fromB != nil && av1Review && toB && !saveB && !transportB
        #else
        let directAV1FromB = false
        #endif
        let master: Pick
        if let fromB {
            guard pending.isEmpty, pendingEncode == nil, pendingDelivery == nil, pendingSavedB == nil,
                  fromB.current(deliveryDecks(stopped), generation: deckGeneration),
                  saveB ? (!toB && !transportB && requestID != nil && deliveryGeneration(stopped) != nil) :
                    ((!transportB || toB) && (!av1Review || directAV1FromB) && requestID == nil)
            else { reply(nil, DeliveryEncode.FolderB.unavailable); return }
            master = fromB.master
        } else {
            guard let original = decks["a"]?.source, DeliveryEncode.supported(original)
            else { reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.master)); return }
            master = original
        }
        guard let player = owner.server.deliveryPlayer,
              let recipe = try? DeliveryEncode(settings: settings, player: player)
        else { reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.settings)); return }
        let review = toB ? recipe.reviewKind : nil
        #if VB_LIBAV_CHECK
        let movieFromB = toB && !transportB && !directAV1FromB && review != "hls" ? fromB : nil
        if let movieFromB {
            guard recipe.supportsMovieReviewFromB else {
                reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.deckFormat))
                return
            }
            guard selectedSavedB == nil, pendingVariants.isEmpty, movieFromB.revision == originalBRevision else {
                reply(nil, DeliveryEncode.FolderB.unavailable)
                return
            }
        }
        #else
        if fromB != nil, toB, !transportB, !directAV1FromB, review != "hls" {
            reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.deckFormat))
            return
        }
        #endif

        let verifier = av1Review && saveB ? AV1ReviewFile(server: owner.server) : nil
        #if VB_LIBAV_CHECK
        let directVerifier = av1Review && toB ? AV1ReviewFile(server: owner.server) : nil
        let resolveAV1Rate = (directVerifier != nil || verifier != nil) && !transportB && recipe.supportsAV1SourceRate
        #else
        let directVerifier: AV1ReviewFile? = nil
        let resolveAV1Rate = false
        #endif
        guard !directAV1FromB || (directVerifier != nil && (recipe.supportsSavedAV1Review || resolveAV1Rate)) else {
            reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.av1Review))
            return
        }
        guard !av1Review || (saveB ? verifier != nil && (recipe.supportsSavedAV1Review || resolveAV1Rate) :
                                toB && (recipe.supportsAV1Review || resolveAV1Rate) && recipe.supportsDeckB) else {
            reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.av1Review))
            return
        }
        guard !mpeg2Review || (saveB && recipe.supportsMPEG2Review) else {
            reply(nil, "Choose a progressive MPEG-2 TS delivery for review.")
            return
        }
        if saveB, fromB != nil, !av1Review, !mpeg2Review, !recipe.supportsOriginalBDeliveryMP4 {
            reply(nil, "Choose an H.264 or HEVC MP4 delivery for B.")
            return
        }
        if fromB == nil { clearPendingReplacements() }
        let task = VMAFJob()
        guard !saveB || recipe.supportsSavedB else {
            reply(nil, "Select a single-file delivery for B.")
            return
        }
        let previous = stopped?.movie ?? decks["b"]
        #if VB_LIBAV_CHECK
        let retainPriorMovie = mpeg2Review && fromB == nil && selectedSavedB == nil && previous != nil
        if retainPriorMovie && (originalBSelectionGeneration == nil || previous?.recording != nil ||
                                previous?.isPreviewProxy == true || previous?.isGeneratedTransportReview == true) {
            reply(nil, "Save the current B takes before starting an MPEG-2 review.")
            return
        }
        #else
        let retainPriorMovie = false
        #endif
        let priorGeneration = deckGeneration
        guard let masterRevision = DeliveryEncode.Revision(master.url) else {
            reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.master))
            return
        }
        let previousRevision = previous.flatMap { DeliveryEncode.Revision($0.url) }
        func revisionsCurrent() -> Bool {
            DeliveryEncode.Revision(master.url) == masterRevision &&
                previous.flatMap { DeliveryEncode.Revision($0.url) } == previousRevision
        }
        func savedSourceCurrent() -> Bool {
            guard self.deckGeneration == priorGeneration, revisionsCurrent() else { return false }
            if let fromB {
                guard let generation = self.deliveryGeneration(stopped) else { return false }
                return fromB.current(self.deliveryDecks(stopped), generation: generation)
            }
            return self.decks["a"]?.source.identity == master.identity && master.current &&
                self.decks["b"]?.identity == previous?.identity &&
                (verifier == nil || previous?.current != false)
        }
        if toB && (review == nil || transportB) {
            let requestedCodec = (settings as? [String: String])?["codec"]
            guard transportB ? (requestedCodec != nil && recipe.transportCodec?.rawValue == requestedCodec) : recipe.supportsDeckB else {
                reply(nil, DeliveryEncode.Failure.message(DeliveryEncode.Failure.deckFormat))
                return
            }
            encoding = task
            let started = task.start {
                let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                    reason: "Prepare a delivery copy for VideoBench deck B")
                defer { ProcessInfo.processInfo.endActivity(activity) }
                let result = Result { () throws -> (DeliveryEncode.Replacement, [String: Any]) in
                    if transportB {
                        #if VB_LIBAV_CHECK
                        var failure = DeliveryEncode.Failure.deckFormat
                        let result = try recipe.prepareTransportB(master: master, task: task) { _, error in
                            if case DeliveryEncode.Failure.transportReviewSpace = error {
                                failure = .transportReviewSpace
                            }
                        }
                        guard let review = result.review else { throw failure }
                        return review
                        #else
                        guard let review = try recipe.prepareTransportB(master: master, task: task).review
                        else { throw DeliveryEncode.Failure.deckFormat }
                        return review
                        #endif
                    }
                    #if VB_LIBAV_CHECK
                    if let movieFromB { return try movieFromB.prepareMovieReview(recipe, task: task) }
                    if resolveAV1Rate {
                        let (resolved, rate) = try recipe.resolveAV1SourceRate(player: player,
                            master: master, revision: masterRevision, task: task)
                        let (grant, payload) = try resolved.prepareDeckB(master: master, task: task, av1Review: true,
                                                                          verifier: directVerifier)
                        return (grant, payload.merging(["av1SourceRate":rate]) { _, rate in rate })
                    }
                    #endif
                    return try recipe.prepareDeckB(master: master, task: task, av1Review: av1Review,
                                                   verifier: directVerifier)
                }
                DispatchQueue.main.async {
                    guard self.encoding === task else { reply(nil, "Delivery cancelled."); return }
                    self.encoding = nil
                    do {
                        let (grant, payload) = try result.get()
                        let current = fromB?.current(self.decks, generation: self.deckGeneration)
                            ?? (self.decks["a"]?.source.identity == master.identity)
                        guard owner.web.url == page, !owner.isLive, current,
                              master.current, grant.file.current,
                              revisionsCurrent(),
                              !task.isCancelled, self.deckGeneration == priorGeneration else { throw DeliveryEncode.Failure.master }
                        // The page may still fail its own playback check.
                        // Preserve all current deck, variant and tape grants.
                        self.pendingDeliverySource = fromB
                        #if VB_LIBAV_CHECK
                        self.reviewGeneration = priorGeneration
                        #else
                        self.reviewGeneration = av1Review || (transportB && fromB != nil) ? priorGeneration : nil
                        #endif
                        self.pendingDelivery = (grant, priorGeneration, revisionsCurrent)
                        reply(payload, nil)
                    } catch { reply(nil, DeliveryEncode.Failure.message(error)) }
                }
            }
            if !started {
                encoding = nil
                reply(nil, "Another local job is running. Try again after it finishes.")
            }
            return
        }

        let panel = NSOpenPanel()
        encoding = task
        let stop = saveB && !av1Review && recipe.supportsPartial ? requestID.map(DeliveryEncode.StopAndSave.init) : nil
        stopAndSave = stop
        deliveryPanel = panel
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Encode Delivery"
        panel.message = "Encode deck A (\(master.label)) as \(recipe.file) in a new VideoBench Delivery folder. Choose a private destination."
        if fromB != nil {
            panel.prompt = "Encode B to Folder"
            panel.message = "Encode the original on deck B (\(master.label)) as \(recipe.file) in a new VideoBench Delivery folder. Both decks stay unchanged. Choose a private destination."
        }
        if saveB {
            panel.prompt = "Save and inspect on B"
            let side = fromB == nil ? "A" : "B"
            panel.message = av1Review
                ? "Save a verified AV1 review MP4 from deck \(side). B shows the file details even if playback is unavailable."
                : "Save a new delivery folder from deck \(side). Replace B with file details if verified. Playback is optional."
        }
        if mpeg2Review {
            panel.message = "Save the original MPEG-2 TS and prepare a temporary H.264 review for B. Scoring uses the saved TS."
        }
        if let review {
            let format = review == "ts" ? "MPEG-TS" : "HLS"
            let side = fromB == nil ? "A" : "B"
            panel.prompt = "Save \(format) and Review"
            panel.message = "Save a new \(format) folder from deck \(side). VideoBench will also try to open a local MP4 copy on B. The delivery stays saved if playback is unavailable."
        }
        panel.beginSheetModal(for: window) { response in
            if self.deliveryPanel === panel { self.deliveryPanel = nil }
            guard self.encoding === task else { reply(nil, "Delivery cancelled."); return }
            guard response == .OK, let parent = panel.url, owner.web.url == page, !owner.isLive else {
                self.encoding = nil
                reply(nil, "Delivery cancelled.")
                return
            }
            if let fromB, !(saveB ? savedSourceCurrent() : fromB.current(self.decks, generation: self.deckGeneration)) {
                self.encoding = nil
                reply(nil, DeliveryEncode.FolderB.unavailable)
                return
            }
            let started = task.start {
                let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                    reason: fromB == nil ? "Encode delivery from VideoBench deck A" : "Encode delivery from VideoBench deck B")
                defer { ProcessInfo.processInfo.endActivity(activity) }
                if saveB {
                    // Hold the same local worker slot through publication and probing.
                    // After publication even a failed probe must return the save receipt.
                    do {
                        let resolved: DeliveryEncode
                        let sourceRate: String?
                        #if VB_LIBAV_CHECK
                        if resolveAV1Rate {
                            (resolved, sourceRate) = try recipe.resolveAV1SourceRate(player: player,
                                master: master, revision: masterRevision, task: task)
                        } else {
                            (resolved, sourceRate) = (recipe, nil)
                        }
                        #else
                        (resolved, sourceRate) = (recipe, nil)
                        #endif
                        let stage: DeliveryEncode.Staged
                        if let fromB {
                            stage = try fromB.runSaved(resolved, parent: parent, task: task, stop: stop, savedReview: verifier)
                        } else {
                            stage = try resolved.run(master: master, parent: parent, task: task, stop: stop, savedReview: verifier)
                        }
                        let receipt = try DispatchQueue.main.sync { () throws -> [String:Any] in
                            guard self.encoding === task, owner.web.url == page, !owner.isLive,
                                  savedSourceCurrent(), (fromB == nil && sourceRate == nil) || !task.isCancelled
                            else { throw VMAFJob.Failure.cancelled }
                            return try stage.publish()
                        }
                        let saved = try? stage.savedB(master: master, previous: previous, task: task,
                                                      av1Review: av1Review, mpeg2Review: mpeg2Review, originalB: fromB,
                                                      retainPriorMovie: retainPriorMovie)
                        DispatchQueue.main.async {
                            var response = receipt
                            if av1Review { response["av1Review"] = true }
                            if let sourceRate { response["av1SourceRate"] = sourceRate }
                            response["savedB"] = NSNull()
                            if self.encoding === task {
                                self.encoding = nil
                                if let saved, owner.web.url == page, !owner.isLive,
                                   savedSourceCurrent(), (fromB == nil && sourceRate == nil) || !task.isCancelled {
                                    self.pendingSavedB = saved
                                    self.pendingStopped = stopped
                                    response["savedB"] = saved.payload
                                    response["recallSavedB"] = true
                                    if retainPriorMovie, saved.hasOriginalB { response["recallPriorMovie"] = true }
                                }
                            }
                            reply(response, nil)
                        }
                    } catch {
                        DispatchQueue.main.async {
                            if self.encoding === task { self.encoding = nil }
                            reply(nil, DeliveryEncode.Failure.message(error))
                        }
                    }
                    return
                }
                let result = Result { () -> (DeliveryEncode.Staged, DeliveryEncode.Replacement?, [String:Any]?) in
                    if let fromB {
                        if review != nil { return try fromB.prepareHLSReview(recipe, parent: parent, task: task) }
                        return (try fromB.run(recipe, parent: parent, task: task), nil, nil)
                    }
                    if review != nil { return try recipe.prepareReview(master: master, parent: parent, task: task) }
                    return (try recipe.run(master: master, parent: parent, task: task), nil, nil)
                }
                DispatchQueue.main.async {
                    guard self.encoding === task else { reply(nil, "Delivery cancelled."); return }
                    self.encoding = nil
                    do {
                        let (staged, grant, movie) = try result.get()
                        guard owner.web.url == page, !owner.isLive else { throw VMAFJob.Failure.cancelled }
                        let receipt: [String:Any]
                        if let fromB {
                            guard !task.isCancelled else { throw VMAFJob.Failure.cancelled }
                            receipt = try fromB.publish(staged, decks: self.decks, generation: self.deckGeneration)
                        } else {
                            guard self.decks["a"]?.source.identity == master.identity, master.current
                            else { throw DeliveryEncode.Failure.master }
                            receipt = try staged.publish()
                        }
                        guard let review else { reply(receipt, nil); return }
                        guard let grant, grant.file.current, var payload = movie,
                              !task.isCancelled, self.deckGeneration == priorGeneration, revisionsCurrent() else {
                            reply([review: receipt, "reviewUnavailable": true], nil)
                            return
                        }
                        payload[review] = receipt
                        // Validate the complete B list at commit before appending this review.
                        #if VB_LIBAV_CHECK
                        self.reviewGeneration = priorGeneration
                        #else
                        if fromB != nil && review == "hls" { self.reviewGeneration = priorGeneration }
                        #endif
                        self.pendingDeliverySource = fromB
                        self.pendingDelivery = (grant, priorGeneration, revisionsCurrent)
                        reply(payload, nil)
                    } catch DeliveryEncode.Failure.master where fromB != nil {
                        reply(nil, DeliveryEncode.FolderB.unavailable)
                    } catch { reply(nil, DeliveryEncode.Failure.message(error)) }
                }
            }
            if !started {
                self.encoding = nil
                reply(nil, "Another local job is running. Try again after it finishes.")
            }
        }
    }

    private func encodeProgress(_ id: Any?, reply: @escaping (Any?, String?) -> Void) {
        guard !polling, let progress, EncodeProgress.integer(id) == progress.requestID else {
            reply(NSNull(), nil)
            return
        }
        polling = true
        queue.async {
            let snapshot = progress.snapshot()
            DispatchQueue.main.async {
                self.polling = false
                // A cancelled job can finish a read after a different sweep starts.
                guard self.progress === progress, let snapshot else { reply(NSNull(), nil); return }
                reply(snapshot, nil)
            }
        }
    }

    private func encode(_ settings: Any?, from: String, to: String, requestID: Int,
                        reply: @escaping (Any?, String?) -> Void) {
        guard canSwitchToLive else { reply(nil, "Another job is running."); return }
        guard let master = decks[from]?.source, master.current else { reply(nil, "Choose a local source movie."); return }
        guard decks[from]?.isPreviewProxy == false, !master.isPreviewProxy else {
            reply(nil, "Choose the source movie instead of the TS playback preview.")
            return
        }
        let previous = decks[to]?.identity
        clearPendingReplacements()
        guard let recipe = try? QuickEncodes.settings(settings),
              let count = ((settings as? [String:Any])?["variants"] as? [Any])?.count,
              count == 1 || (from == "a" && to == "b"),
              let directory = Bundle.main.resourceURL?.appendingPathComponent("Experiment", isDirectory: true)
        else { reply(nil, "Check the encode settings."); return }
        let task = VMAFJob()
        encoding = task
        let started = task.start {
            let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Encode local VideoBench variants")
            defer { ProcessInfo.processInfo.endActivity(activity) }
            let result = Result { () -> (QuickEncodes, [[String:Any]], Tape.PairGrant?) in
                let batch = try QuickEncodes()
                let reader = batch.progress(requestID: requestID, count: count)
                DispatchQueue.main.async {
                    if self.encoding === task { self.progress = reader }
                }
                var files = try batch.run(master: master, settings: recipe, directory: directory, task: task)
                let pair = try? Tape.PairGrant(master:master, outputs:batch.files, settings:recipe)
                if let pair {
                    for (i,track) in pair.run.tracks.enumerated() {
                        if let ms = track.elapsedMs { files[i]["elapsedMs"] = ms }
                    }
                }
                return (batch, files, pair)
            }
            DispatchQueue.main.async {
                guard self.encoding === task else { reply(nil, "Encoding cancelled."); return }
                self.encoding = nil
                switch result {
                case let .success((batch, files, pair)):
                    guard master.current, self.decks[from]?.source.identity == master.identity,
                          self.decks[to]?.identity == previous
                    else { reply(nil, "The selected decks changed. Choose them again."); return }
                    // Keep both old grants until the player verifies the receipts.
                    guard batch.files.count == count, batch.files.allSatisfy(\.current) else {
                        reply(nil, "An encoded copy changed during verification. Encode again.")
                        return
                    }
                    let grant = QuickEncodes.Replacement(from: from, to: to, master: master,
                                                         previous: previous, files: batch.files)
                    self.pendingEncode = (grant, pair)
                    reply(["files":files, "canSavePair":pair != nil, "token":grant.token], nil)
                case let .failure(error):
                    switch error as? VMAFJob.Failure {
                    case .missing: reply(nil, "Install Homebrew FFmpeg, FFprobe and Python 3.")
                    case .quickSpace: reply(nil, VMAFJob.Failure.quickSpace.message)
                    case .quickLimit: reply(nil, VMAFJob.Failure.quickLimit.message)
                    case .timeout: reply(nil, "Encoding timed out. Choose a shorter interval.")
                    case .cancelled: reply(nil, "Encoding cancelled.")
                    default: reply(nil, "Could not encode. Check the local MP4 or MOV, audio and settings. Keep all outputs under 48 MiB.")
                    }
                }
            }
        }
        if !started {
            encoding = nil
            reply(nil, "Another encode or VMAF measurement is running.")
        }
    }

    private func cancelVMAF() {
        quality?.cancel()
        quality = nil
    }

    private static func playbackChecks(_ pair: [Pick]) throws -> [[String]] {
        let checks = try pair.map { pick -> [String] in
            guard pick.original != nil else { return [] }
            return try PlaybackCopy.hashes(pick)
        }
        guard pair.allSatisfy({ $0.current }) else { throw VMAFJob.Failure.invalid }
        return checks
    }

    // Check the bytes independently of the report, even when WebKit cannot
    // open the picture. The page supplies only the current saved-B grant.
    private func checkSavedOriginal(_ key: String, in owner: BenchWindow, reply: @escaping (Any?, String?) -> Void) {
        let changed = "Saved B changed or is unavailable. Select the original again."
        guard canSwitchToLive, let page = owner.web.url,
              owner.server.localPath(page) == "lab/videobench/index.html",
              let saved = selectedSavedB, saved.payload["scoreOriginal"] as? Bool == true,
              let a = decks["a"], let b = decks["b"], !a.isPreviewProxy, !b.isPreviewProxy,
              b.original == nil, savedPlayback("saved-b-" + key) == b.url
        else { reply(nil, changed); return }
        let task = VMAFJob()
        quality = task
        let started = task.start {
            let digest = try? PlaybackCopy.digest(b)
            DispatchQueue.main.async { [weak owner] in
                guard self.quality === task else { reply(nil, "Cancelled"); return }
                self.quality = nil
                guard let owner, !owner.isLive, owner.web.url == page, let digest,
                      self.decks["a"]?.identity == a.identity, a.current,
                      self.selectedSavedB === saved, self.savedPlayback("saved-b-" + key) == b.url
                else { reply(nil, changed); return }
                reply(digest, nil)
            }
        }
        if !started {
            quality = nil
            reply(nil, "Another local job is running. Try again after it finishes.")
        }
    }

    // Imported reports need the same original-to-copy binding as a new score.
    // Accept no filenames, digests, or deck selectors from the page.
    private func checkPlayback(in owner: BenchWindow, reply: @escaping (Any?, String?) -> Void) {
        guard canSwitchToLive, let page = owner.web.url,
              owner.server.localPath(page) == "lab/videobench/index.html",
              let a = decks["a"], let b = decks["b"], !a.isPreviewProxy, !b.isPreviewProxy
        else { reply(nil, "Choose two local clips to check this report."); return }
        let task = VMAFJob()
        quality = task
        let started = task.start {
            let checks = try? Self.playbackChecks([a, b])
            DispatchQueue.main.async { [weak owner] in
                guard self.quality === task else { reply(nil, "Cancelled"); return }
                self.quality = nil
                guard let owner, !owner.isLive, owner.web.url == page, let checks,
                      self.decks["a"]?.identity == a.identity, self.decks["b"]?.identity == b.identity,
                      a.current, b.current else { reply(nil, "Selection changed. Choose the files again."); return }
                reply(["playbackChecks": checks], nil)
            }
        }
        if !started {
            quality = nil
            reply(nil, "Another local job is running. Try again after it finishes.")
        }
    }

    private func scoreSelected(_ data: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        guard !isActive, encoding == nil, quality == nil else { reply(nil, "Another analysis is running."); return }
        guard let a = decks["a"], let b = decks["b"]
        else { reply(nil, "Choose a local file on both decks before running VMAF."); return }
        guard !a.isPreviewProxy && !b.isPreviewProxy else {
            reply(nil, "VMAF cannot measure a converted TS playback preview. Use Choose file to load two supported progressive original movies.")
            return
        }
        if let saved = selectedSavedB, savedPlayback("saved-b-" + saved.token) == nil {
            reply(nil, "Saved B changed or is unavailable. Select the original again.")
            return
        }
        // Only declarative settings may come from the page. No file paths,
        // filter text, pair indices or executable names can enter the request.
        guard Set(data.keys).isSubset(of: ["op", "assume709", "picture"]) else { reply(nil, "Unavailable"); return }
        var options = data
        options.removeValue(forKey: "op")
        if let flag = options["assume709"] {
            guard let n = flag as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else {
                reply(nil, "Choose whether to assume BT.709 SDR."); return
            }
        }
        if let raw = options["picture"] {
            guard let decks = raw as? [Any], decks.count == 2,
                  decks.allSatisfy({ (try? PicturePlan($0)) != nil }) else {
                reply(nil, "Check Size & luma on both decks."); return
            }
        }
        guard let settings = try? JSONSerialization.data(withJSONObject: options), settings.count <= 2048
        else { reply(nil, "Check the VMAF settings."); return }
        let task = VMAFJob()
        quality = task
        let started = task.start {
            let result: Result<(String, [[String]]), VMAFJob.Failure>
            let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Measure matched video quality in VideoBench")
            defer { ProcessInfo.processInfo.endActivity(activity) }
            do {
                guard a.current, b.current else { throw VMAFJob.Failure.invalid }
                let json = try task.score(a.source.url, b.source.url, tools: .installed(), settings: settings)
                // A compatibility preview is a separate file. Bind both hashes
                // to this native job without changing the original report.
                let checks = try Self.playbackChecks([a, b])
                result = .success((json, checks))
            } catch {
                result = .failure(error as? VMAFJob.Failure ?? .invalid)
            }
            DispatchQueue.main.async {
                guard self.quality === task else { reply(nil, VMAFJob.Failure.cancelled.message); return }
                self.quality = nil
                switch result {
                case let .success((json, checks)): reply(["json": json, "playbackChecks": checks], nil)
                case let .failure(error): reply(nil, error.message)
                }
            }
        }
        if !started {
            quality = nil
            reply(nil, "Another VMAF measurement is running.")
        }
    }

    private var activity: NSObjectProtocol?
    private var busy = false
    var isActive: Bool { activity != nil }
    var canSwitchToLive: Bool {
        !isActive && !busy && encoding == nil && quality == nil && transport == nil && preparation == nil
    }
    // Available only to an explicit File menu command in this window.
    var experimentMaster: Pick? {
        guard decks["a"]?.isPreviewProxy == false, let master = decks["a"]?.source, master.current, !master.isPreviewProxy else { return nil }
        return master
    }

    // Used by the native tape controller. No path crosses the page bridge.
    var tapeFiles: [String:Pick]? {
        guard !isActive, encoding == nil, quality == nil, transport == nil, !decks.isEmpty,
              !decks.values.contains(where: { $0.isPreviewProxy }) else { return nil }
        return decks.mapValues { $0.source }
    }
    func pairedSnapshot(_ data: Data) -> (Tape.Settings,[String:Pick])? {
        guard let tapePair, let selected = tapeFiles else { return nil }
        return try? tapePair.snapshot(data, decks:selected, variants:variants.map { $0?.source })
    }

    func prepareTape(_ tape: Tape.Opened, playback: [Pick]) -> Bool {
        // Opening a saved tape must never discard a recording in progress.
        guard take == nil, !writingTake, canSwitchToLive,
              decks.isEmpty, pending.isEmpty, variants.isEmpty,
              let grants = tape.grants, playback.count == tape.picks.count,
              zip(playback, tape.picks).allSatisfy({ $0.current && $0.source.identity == $1.identity })
        else { return false }
        clearPendingReplacements()
        pending = Array(playback.prefix(grants.pending.count))
        variants = playback.dropFirst(grants.pending.count).map { $0 }
        tapePair = tape.manifest.settings.run.map { Tape.PairGrant(tape, run:$0) }
        reviewGrant = Tape.ReviewGrant(tape)
        return true
    }

    func authorize(_ url: URL) {
        take = nil
        if let grant = Pick(url) {
            clearPendingReplacements()
            reviewGrant = nil
            pending = Array(pending.suffix(1)) + [grant]
        }
    }
    func authorizePanel(_ urls: [URL], recipe: Bool = false) {
        if recipe {
            pendingVariants = urls.filter { $0.pathExtension.lowercased() != "json" }.map { Pick($0) }
            pendingRecipe = true
            return
        }
        pendingVariants.removeAll()
        take = nil
        // A report is read through the web file input only. It never becomes
        // a native video grant or supersedes a selected deck or variant.
        if urls.count == 1 && urls[0].pathExtension.lowercased() == "json" { return }
        cancelVMAF()
        cancelEncode()
        pending.removeAll()
        if urls.count == 1 { authorize(urls[0]) }
        if (2...6).contains(urls.count) {
            pendingVariants = urls.map { Pick($0) }
        }
    }

    // Local open panel or a bundled broadcast test. Keep the existing deck intact
    // until the complete selection has been remuxed and checked.
    func importTransport(_ urls: [URL], in window: NSWindow, demo: Pick? = nil, both: Bool = false, pair: [Pick]? = nil, recorded: Pick? = nil,
                         completion: @escaping ([URL]?) -> Void) {
        take = nil
        let hasTS = urls.contains { $0.pathExtension.lowercased() == "ts" }
        func explain(_ message: String) {
            completion(nil)
            let error = NSAlert()
            error.messageText = hasTS ? "Could not open the TS recording" : "Could not prepare the MP4 for playback"
            error.informativeText = message
            error.beginSheetModal(for: window)
        }
        let busy = "Wait for the current comparison, encode or import to finish, then choose the recording again."
        // The deck picker stays available during automatic analysis. Prepare
        // its TS copy independently; the page ends analysis before selecting it.
        let pickerTS = hasTS && urls.count == 1 && demo == nil && pair == nil && recorded == nil && !both
        guard (!isActive || pickerTS), encoding == nil, quality == nil, transport == nil else { explain(busy); return }
        let task = VMAFJob()
        let sheet = NSAlert()
        sheet.messageText = "Copying TS picture and audio to a temporary MP4…"
        sheet.informativeText = "Video begins at the first keyframe, so audio may start earlier. The MPEG-TS tab reads packets from the original recording."
        if !hasTS {
            sheet.messageText = "Checking AV1 playback on this Mac…"
            sheet.informativeText = "If needed, FFmpeg makes a temporary H.264 copy for playback and preview analysis. VMAF and encodes use the original."
        }
        sheet.addButton(withTitle: "Cancel")
        transport = task
        func showProgress() {
            sheet.beginSheetModal(for: window) { response in
                if response == .alertFirstButtonReturn, self.transport === task {
                    self.transport = nil
                    task.cancel()
                }
            }
        }
        let started = task.start {
            let result = Result {
                let picks = try TransportMovie.prepare(urls, task: task, demo: demo, pair: pair, recorded: recorded, allowPreview: { number, program in
                    DispatchQueue.main.sync {
                        guard self.transport === task else { return false }
                        if window.attachedSheet === sheet.window { window.endSheet(sheet.window, returnCode: .abort) }
                        let ask = NSAlert()
                        ask.messageText = "Make a playback preview for program \(program)?"
                        ask.informativeText = "This Mac needs a playback copy of \(urls[number - 1].lastPathComponent). The temporary H.264 preview starts at the first decodable picture. It keeps picture timing and selected audio. MPEG-2 interlaced pictures are deinterlaced and MP2 audio becomes AAC. The recording stays unchanged. Encoding and VMAF are unavailable for previews."
                        ask.addButton(withTitle: "Create preview")
                        ask.addButton(withTitle: "Cancel")
                        guard ask.runModal() == .alertFirstButtonReturn, self.transport === task else { return false }
                        sheet.messageText = "Creating a temporary TS playback preview…"
                        sheet.informativeText = "Checking frame times and audio timing. The original stays unchanged."
                        showProgress()
                        return true
                    }
                }) { number, options in
                    DispatchQueue.main.sync {
                        guard self.transport === task else { return nil }
                        if window.attachedSheet === sheet.window { window.endSheet(sheet.window, returnCode: .abort) }
                        let chooser = NSAlert()
                        chooser.messageText = "Choose a program for " + (pair == nil ? urls[number - 1].lastPathComponent : (number == 1 ? "deck A" : "deck B"))
                        chooser.informativeText = "Video starts at the first keyframe. Earlier audio stays in place. MPEG-2 video uses an H.264 preview with MP2 audio converted to AAC. AAC, AC-3 and E-AC-3 audio are copied. Other programs may open as video only."
                        let menu = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 535, height: 28), pullsDown: false)
                        menu.addItems(withTitles: options)
                        chooser.accessoryView = menu
                        chooser.addButton(withTitle: "Open program")
                        chooser.addButton(withTitle: "Cancel")
                        guard chooser.runModal() == .alertFirstButtonReturn, self.transport === task else { return nil }
                        showProgress()
                        return menu.indexOfSelectedItem
                    }
                }
                return try picks.map {
                    if demo == nil && pair == nil && !both {
                        return try DeliveryEncode.preparePicker($0, task: task)
                    }
                    return try PlaybackCopy.prepare($0, task: task)
                }
            }
            DispatchQueue.main.async {
                if window.attachedSheet === sheet.window { window.endSheet(sheet.window, returnCode: .abort) }
                guard self.transport === task else { completion(nil); return }
                self.transport = nil
                switch result {
                case .success(let picks):
                    guard picks.allSatisfy({ $0.current }) else {
                        explain("A file changed. Choose the clips again.")
                        return
                    }
                    self.clearPendingReplacements()
                    self.pending = picks.count == 1 || pair != nil ? picks : []
                    self.pendingPrograms = []
                    #if VB_LIBAV_CHECK
                    if let recorded, urls == [recorded.url], demo == nil, pair == nil, !both {
                        self.pendingPrograms = picks.compactMap { StoppedProgram(recorded, $0) }
                    }
                    #endif
                    self.tunerPair = both ? self.pending.first?.identity : nil
                    self.pendingVariants = []
                    if picks.count > 1 && pair == nil {
                        self.pendingVariants = picks
                    } else {
                        self.reviewGrant = nil
                        if picks.count > 1 {
                            self.tapePair = nil
                            self.variants.removeAll()
                        }
                    }
                    completion(picks.map { $0.url })
                case .failure(let error):
                    if case VMAFJob.Failure.cancelled = error { completion(nil) }
                    else if let failure = error as? PlaybackCopy.Failure { explain(failure.localizedDescription) }
                    else if let failure = error as? TransportMovie.Failure { explain(failure.localizedDescription) }
                    else if case VMAFJob.Failure.missing = error { explain("Install Homebrew FFmpeg and FFprobe, then choose the TS recording again.") }
                    else { explain(TransportMovie.Failure.remux.localizedDescription) }
                }
            }
        }
        guard started else { transport = nil; explain(busy); return }
        showProgress()
    }
    // Use the shared local helper slot. Stop/close can cancel both the probe
    // and decoder without waiting for a potentially slow field preparation.
    private func openFields(_ pick: Pick, job: DecodeJob, data: [String: Any],
                            reply: @escaping (Any?, String?) -> Void) {
        let picture: PicturePlan?
        do { picture = try data["picture"].map(PicturePlan.init) }
        catch { reply(nil, PicturePlan.Failure.settings.localizedDescription); return }
        guard data.count == (picture == nil ? 7 : 8),
              let scan = data["scan"] as? String, let mode = FieldReader.Mode(rawValue: scan),
              let start = EncodeProgress.integer(data["startUs"], minimum: 0),
              let end = EncodeProgress.integer(data["endUs"]),
              let width = EncodeProgress.integer(data["width"]),
              let height = EncodeProgress.integer(data["height"])
        else { reply(nil, "Choose a field order and analysis range."); return }
        let task = VMAFJob()
        busy = true
        preparation = task
        let started = task.start {
            let result = Result {
                try FieldReader.open(pick, mode: mode, startUs: start, endUs: end,
                                     width: width, height: height, task: task, picture: picture)
            }
            DispatchQueue.main.async {
                guard self.job === job, self.preparation === task else { reply(nil, "Cancelled"); return }
                self.preparation = nil
                self.busy = false
                switch result {
                case .success(let reader):
                    self.queue.async {
                        job.close()
                        job.file = pick
                        job.fields = reader
                    }
                    var response: [String: Any] = ["active": reader.active, "timeBase": reader.timeBase,
                                                   "override": reader.override]
                    if let p = reader.picture {
                        response["picture"] = ["target": p.target, "summary": p.summary,
                                               "preview": [p.width, p.height]]
                    }
                    reply(response, nil)
                case .failure(let error):
                    if let issue = error as? FieldReader.Failure { reply(nil, issue.localizedDescription) }
                    else if let issue = error as? PicturePlan.Failure { reply(nil, issue.localizedDescription) }
                    else if case VMAFJob.Failure.missing = error {
                        reply(nil, picture == nil ? "Install Homebrew FFmpeg and FFprobe to prepare fields."
                            : "Install Homebrew FFmpeg, FFprobe and Python 3 to prepare pictures.")
                    } else if case VMAFJob.Failure.timeout = error {
                        reply(nil, picture == nil ? "Field preparation timed out. Try a shorter clip."
                            : "Picture preparation timed out. Try a shorter clip.")
                    } else if picture != nil {
                        reply(nil, "Could not prepare the pictures. Check the source format and FFmpeg filters.")
                    } else { reply(nil, FieldReader.Failure.verification.localizedDescription) }
                }
            }
        }
        if !started {
            preparation = nil
            busy = false
            reply(nil, "Another local job is running. Try again after it finishes.")
        }
    }

    func stop() {
        take = nil
        preparation?.cancel()
        preparation = nil
        if let old = job { queue.async { old.close() } }
        job = nil
        busy = false
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        activity = nil
    }
    func reset() {
        owner?.ollamaSetup.reset()
        tunerPair = nil
        loadingReel = nil
        deliveryCheck = nil
        ranking?.cancel()
        ranking = nil
        transport?.cancel()
        transport = nil
        cancelVMAF()
        cancelEncode()
        tapePair = nil
        reviewGrant = nil
        stop()
        pending.removeAll()
        variants.removeAll()
        transportReads.removeAll()
        decks.removeAll()
    }

    // A verified recording or delivery has no matching open-panel request.
    // Replace only the chosen side and invalidate dependent grants at commit.
    private func selectPrivate(_ pick: Pick, side: String) {
        clearPendingReplacements()
        pending.removeAll()
        tunerPair = nil
        transportReads[side] = nil
        if side == "b" {
            variants.removeAll()
            quickBRecall = nil
        }
        tapePair = nil
        reviewGrant = nil
        decks[side] = pick
    }

    func stageLiveIntervalB(_ file: Pick) -> Bool {
        guard canSwitchToLive, file.url.pathExtension == "mp4", file.current else { return false }
        pendingLiveIntervalB = (file, deckGeneration)
        return true
    }

    func selectLiveIntervalB(_ request: [String: Any]) -> Any {
        guard let pending = pendingLiveIntervalB, pending.file.matches(request) else { return false }
        pendingLiveIntervalB = nil
        guard canSwitchToLive, pending.generation == deckGeneration, pending.file.current,
              let prior = request["prior"] as? [[String: Any]], prior.count < 6,
              selectedSavedB == nil else { return false }
        guard let current = decks["b"] else {
            guard prior.isEmpty, variants.isEmpty else { return false }
            selectPrivate(pending.file, side: "b")
            return true
        }
        let choices = variants.isEmpty ? [current] : variants.compactMap { $0 }
        guard (variants.isEmpty || variants.count == choices.count), choices.count == prior.count,
              let active = EncodeProgress.integer(request["active"], minimum: 0),
              choices.indices.contains(active), choices[active].isCurrentTake(current),
              !choices.contains(where: { $0.isCurrentTake(pending.file) }),
              zip(choices, prior).allSatisfy({ pick, stamp in
                  pick.matches(stamp) && pick.current && pick.original == nil &&
                      (pick.recording == nil || Pick.Download(pick) != nil)
              }) else { return false }
        let recall = QuickEncodes.Recall(files: choices + [pending.file])
        selectPrivate(pending.file, side: "b")
        quickBRecall = recall
        variants = recall.files.map(Optional.some)
        return ["recall": recall.token]
    }

    func recallQuickB(_ request: [String: Any]) -> Any {
        guard !isActive, let recall = quickBRecall, let current = decks["b"],
              let restored = recall.restored(request, current: current) else { return false }
        cancelVMAF()
        cancelEncode()
        transportReads["b"] = nil
        decks["b"] = restored.pick
        quickBRecall = recall
        originalTickets["b"] = restored.ticket
        if let ticket = restored.ticket { return ticket.reply }
        return true
    }

    private func cameraMessage(_ data: [String: Any], op: String, owner: BenchWindow,
                               reply: @escaping (Any?, String?) -> Void) {
        if op == "discardTake" {
            guard data.count == 2, let take, data["token"] as? String == take.token
            else { reply(false, nil); return }
            self.take = nil
            reply(true, nil)
            return
        }
        guard canSwitchToLive, loadingReel == nil, deliveryCheck == nil, !writingTake,
              let window = owner.window, owner.web.window === window, window.attachedSheet == nil,
              let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html"
        else { take = nil; reply(false, nil); return }
        if op == "startTake" {
            take = CameraTake(data)
            guard let take else { reply(nil, "Invalid recording."); return }
            reply(take.token, nil)
            return
        }
        if op == "select" {
            defer { take = nil }
            guard let side = data["side"] as? String, let pick = take?.selected(data)
            else { reply(false, nil); return }
            selectPrivate(pick, side: side)
            reply(true, nil)
            return
        }
        guard let take, data["token"] as? String == take.token else { reply(false, nil); return }
        // One write at a time, including validation of the last chunk.
        // Navigation, a new job or cancellation can revoke it while in flight.
        writingTake = true
        queue.async {
            let success = (try? take.append(data)) != nil
            DispatchQueue.main.async {
                self.writingTake = false
                guard self.take === take else { reply(false, nil); return }
                guard success, !owner.isLive, owner.web.url == page, self.canSwitchToLive
                else { self.take = nil; reply(false, nil); return }
                reply(true, nil)
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let owner, !owner.isLive, message.webView === owner.web, message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url,
              owner.server.localPath(url) == "lab/videobench/index.html",
              let data = message.body as? [String: Any], let op = data["op"] as? String else {
            reply(nil, "Unavailable")
            return
        }
        let side = data["side"] as? String ?? ""
        if ["startTake", "appendTake", "discardTake"].contains(op) ||
           (op == "select" && data["source"] as? String == "take") {
            let origin = message.frameInfo.securityOrigin
            guard origin.protocol == "http", origin.host == "127.0.0.1", origin.port == Int(owner.server.port)
            else { reply(nil, "Unavailable"); return }
            cameraMessage(data, op: op, owner: owner, reply: reply)
            return
        }
        if ["ollamaSetupAvailable", "ollamaSetup", "ollamaSetupProgress", "ollamaSetupCancel"].contains(op) {
            let origin = message.frameInfo.securityOrigin
            guard data.count == 1, origin.protocol == "http", origin.host == "127.0.0.1",
                  origin.port == Int(owner.server.port), let page = owner.web.url,
                  owner.server.localPath(page) == "lab/videobench/index.html",
                  let window = owner.window, owner.web.window === window
            else { reply(nil, "Unavailable"); return }
            owner.ollamaSetup.handle(op, window: window, current: { [weak self, weak owner, weak window] in
                guard let self, let owner, let window else { return false }
                return self.owner === owner && !owner.isLive && owner.web.window === window && owner.web.url == page
            }, reply: reply)
            return
        }
        if op == "ollamaChoice" {
            let origin = message.frameInfo.securityOrigin
            guard origin.protocol == "http", origin.host == "127.0.0.1", origin.port == Int(owner.server.port),
                  let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html",
                  let tag = OllamaChoice.handle(data, defaults: .standard)
            else { reply(nil, "Unavailable"); return }
            reply(tag, nil)
            return
        }
        if op == "forgetDelivery", data.count == 1 {
            owner.forgetDelivery()
            reply(true, nil)
            return
        }
        switch op {
        case "select", "begin", "openLiveInput", "demoReel", "demoSource", "openLocalTape", "saveLocalTape",
             "saveLocalPair", "compareTape", "deliveryCapabilities", "encodeDeliveryFromB", "encodeDelivery", "encodeDeliveryToB", "encodeTransportToB", "encodeAV1ReviewToB", "encodeDeliveryFileB", "encodeMPEG2ReviewFileB", "encodeAV1ReviewFileB", "selectSavedB",
             "encode", "cancelEncode", "playbackChecks", "vmaf", "cancelVmaf":
            take = nil
        default: break
        }
        switch op {
        case "openLiveInput":
            // Only the destination deck crosses this bridge. The native
            // tuner still requires a separate explicit Start for any I/O.
            guard data.count == 2, side == "a" || side == "b", canSwitchToLive,
                  loadingReel == nil, let window = owner.window, owner.web.window === window,
                  let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html"
            else { reply(nil, "Live tuner unavailable."); return }
            owner.openTuner(side: side) { opened in reply(opened, nil) }
            return
        case "modelAvailability", "rankNotes", "answerReport", "cancelRank":
            guard let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html"
            else { reply(nil, "Unavailable"); return }
            if op == "cancelRank" {
                guard data.count == 1 else { reply(nil, "Unavailable"); return }
                ranking?.cancel()
                ranking = nil
                reply(true, nil)
                return
            }
            if op == "modelAvailability" {
                guard data.count == 1 else { reply(nil, "Unavailable"); return }
                reply(NativeNoteModel.availability, nil)
                return
            }
            guard ranking == nil, let request = NativeNoteModel.Request(data) else { reply(NSNull(), nil); return }
            ranking = Task { @MainActor [weak self] in
                let result = await request.response()
                guard !Task.isCancelled, let self else { reply(NSNull(), nil); return }
                self.ranking = nil
                reply(result ?? NSNull(), nil)
            }
            return
        case "saveOriginalTS":
            saveTransport(data, side: side, reply: reply)
            return
        case "transportChunk":
            transportChunk(side, data, reply: reply)
            return
        case "loadRatings", "saveRatings", "clearRatings":
            guard let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html",
                  let request = Ratings(data) else { reply(nil, "Invalid ratings request."); return }
            request.submit(reply: reply)
            return
        case "loadQueueReview", "saveQueueReview", "clearQueueReview":
            guard let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html",
                  let grant = reviewGrant, let key = data["sha256"] as? String,
                  let slot = grant.slot(key, decks: decks.mapValues { $0.source }, variants: variants.map { $0?.source }),
                  data.count == (op == "saveQueueReview" ? 3 : 2), !reviewing
            else { reply(nil, "Reopen the verified worker export to review it."); return }
            let action: Tape.ReviewGrant.Action
            if op == "saveQueueReview" {
                guard let state = data["state"] as? String else { reply(nil, "Invalid review."); return }
                action = .save(state)
            } else {
                action = op == "loadQueueReview" ? .load : .clear
            }
            reviewing = true
            TapeController.review(grant, action, slot: slot) { [weak self] result in
                guard let self else { reply(nil, "Window closed."); return }
                self.reviewing = false
                guard self.reviewGrant === grant,
                      grant.slot(key, decks: self.decks.mapValues { $0.source }, variants: self.variants.map { $0?.source }) == slot
                else { reply(nil, "Selection changed."); return }
                switch result {
                case .success(let state):
                    if let state { reply(state, nil) }
                    else if op == "loadQueueReview" { reply(NSNull(), nil) }
                    else { reply(true, nil) }
                case .failure:
                    reply(nil, "Could not access the local review. Check the export and available storage.")
                }
            }
            return
        case "openLocalTape", "saveLocalTape", "saveLocalPair", "compareTape":
            guard data.count == 1, let window = owner.window, owner.web.window === window,
                  let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html"
            else { reply(nil, "Unavailable"); return }
            guard !isActive, !busy, encoding == nil, quality == nil, transport == nil,
                  window.attachedSheet == nil
            else { reply(nil, "Finish the current task or close the dialog first."); return }
            if op == "compareTape" {
                let origin = message.frameInfo.securityOrigin
                guard origin.protocol == "http", origin.host == "127.0.0.1", origin.port == Int(owner.server.port)
                else { reply(nil, "Unavailable"); return }
                guard preparation == nil, loadingReel == nil, deliveryCheck == nil, !reviewing
                else { reply(nil, "Finish the current task first."); return }
                let selection = decks.mapValues { $0.source.identity }
                owner.tapes.compare(owner) { [weak self, weak owner] text, error in
                    guard let self, let owner, !owner.isLive, owner.web.window === window, owner.web.url == page
                    else { reply(false, nil); return }
                    if let error { reply(nil, error); return }
                    guard let text else { reply(false, nil); return }
                    guard self.canSwitchToLive, self.loadingReel == nil,
                          self.decks.mapValues({ $0.source.identity }) == selection
                    else { reply(nil, "Selection changed. Choose the tape again."); return }
                    reply(text, nil)
                }
                return
            }
            // Use exactly the File menu path. Only the native panel can grant
            // a folder. Acknowledgment means requested, never saved or opened.
            if op == "openLocalTape" {
                owner.tapes.open(owner)
            } else {
                guard let clips = tapeFiles, clips.values.allSatisfy({ $0.current }) else {
                    reply(nil, "Choose local clips to save a tape. TS playback previews cannot be saved.")
                    return
                }
                if op == "saveLocalPair" && tapePair == nil {
                    reply(nil, "Encode two copies together or reopen a two-encode tape first.")
                    return
                }
                owner.tapes.save(owner, pair:op == "saveLocalPair")
            }
            reply(true, nil)
            return
        case "demoReel", "demoSource":
            guard data.count == 2, let kind = data["kind"] as? String, loadingReel == nil,
                  !isActive, !busy, encoding == nil, transport == nil,
                  let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html"
            else { reply(nil, "Unavailable"); return }
            let request = UUID(), server = owner.server
            loadingReel = request
            queue.async {
                let loaded = try? DemoReel.load(kind, from: server, single: op == "demoSource")
                DispatchQueue.main.async {
                    guard self.loadingReel == request else { reply(nil, "Cancelled"); return }
                    self.loadingReel = nil
                    guard let loaded else { reply(nil, "Demo reel unavailable"); return }
                    if DemoReel.isBroadcast(kind) {
                        // Only the bundled recording can enter this route. The normal
                        // program picker and lossless remux issue the playback grant.
                        guard let window = owner.window, owner.web.window === window,
                              owner.web.url == page, let source = loaded.first?.0
                        else { reply(nil, "Unavailable"); return }
                        self.importTransport([source.url], in: window, demo: source) { urls in
                            guard let url = urls?.first, let pick = self.pending.first,
                                  pick.url == url, pick.recording != nil, pick.current,
                                  pick.size <= 8 * 1024 * 1024, owner.web.url == page,
                                  let bytes = try? Data(contentsOf: url), bytes.count == pick.size
                            else { reply(nil, "Broadcast test unavailable"); return }
                            let payload: [String: Any] = ["name": url.lastPathComponent,
                                "modified": floor(pick.modified.timeIntervalSince1970 * 1000),
                                "base64": bytes.base64EncodedString()]
                            reply([payload], nil)
                        }
                        return
                    }
                    self.clearPendingReplacements()
                    self.pending = loaded.map { $0.0 }
                    self.reviewGrant = nil
                    reply(loaded.map { $0.1 }, nil)
                }
            }
            return
        case "deliveryCapabilities":
            guard data.count == 1, let page = owner.web.url,
                  owner.server.localPath(page) == "lab/videobench/index.html"
            else { reply(nil, "Unavailable"); return }
            let id = UUID()
            guard deliveryCheck == nil, VMAFJob().start({
                let result = Result { try DeliveryEncode.capabilities() }
                DispatchQueue.main.async {
                    guard self.deliveryCheck == id else { reply(nil, "Cancelled"); return }
                    self.deliveryCheck = nil
                    guard !owner.isLive, owner.web.url == page else { reply(nil, "Cancelled"); return }
                    switch result {
                    case .success(let report):
                        var payload = report.payload
                        payload["mpeg2ReviewFileB"] = report.encoders.contains("mpeg2video") &&
                            report.encoders.contains("libx264") && report.encoders.contains("aac") &&
                            report.muxers.contains("mpegts") && report.muxers.contains("mp4")
                        if report.encoders.contains("libx264") && report.pixelFormats["libx264"]?.contains("yuv420p") == true &&
                            report.muxers.contains("mpegts") && report.muxers.contains("mp4") {
                            payload["h264TransportToBVersion"] = 1
                        }
                        if report.encoders.contains("libx265"),
                           report.pixelFormats["libx265"]?.contains(where: { ["yuv420p", "yuv420p10le"].contains($0) }) == true,
                           report.muxers.contains("mpegts"), report.muxers.contains("mp4") {
                            payload["hevcTransportToBVersion"] = 1
                        }
                        payload["originalFileBVersion"] = 1
                        payload["transportFromBVersion"] = 1
                        payload["transportRecallVersion"] = 1
                        payload["hlsFromBVersion"] = 1
                        #if VB_LIBAV_CHECK
                        payload["movieReviewFromBVersion"] = 1
                        #endif
                        payload["deliveryFromB"] = true
                        payload["deliveryFromAV1Original"] = true
                        payload["deliveryFromPickedAV1"] = true
                        payload["av1ReviewFileB"] = report.av1ReviewFileB && AV1ReviewFile(server: owner.server) != nil
                        #if VB_LIBAV_CHECK
                        if payload["av1ReviewFileB"] as? Bool == true {
                            payload["av1ReviewFromBVersion"] = 1
                            payload["av1ReviewSourceRateVersion"] = 1
                        }
                        #endif
                        reply(payload, nil)
                    case .failure(let error): reply(nil, DeliveryEncode.Failure.message(error))
                    }
                }
            }) else { reply(nil, "Another local job is running. Try again after it finishes."); return }
            deliveryCheck = id
            return
        #if VB_LIBAV_CHECK
        case "openDeliveryHandoff":
            openDeliveryHandoff(data, in: owner, reply: reply)
            return
        #endif
        case "selectSavedB":
            guard data.count == 2, let key = data["token"] as? String, canSwitchToLive,
                  loadingReel == nil, let saved = pendingSavedB,
                  pendingStopped == nil || deliveryGeneration(pendingStopped) != nil,
                  let pick = saved.select(key, decks: deliveryDecks(pendingStopped), generation: deliveryGeneration(pendingStopped)) else { reply(false, nil); return }
            let recent = Array(savedHistory.suffix(5))
            let fromOriginal = selectedSavedB == nil && saved.hasOriginalB
            let context = pendingStopped.map { (program: $0, choices: variants, programs: programs) }
            guard context == nil || fromOriginal else { reply(false, nil); return }
            selectPrivate(pick, side: "b")
            selectedSavedB = saved
            savedHistory = recent + [saved]
            if fromOriginal {
                originalBRecall = (saved, deckGeneration)
                stoppedRecall = context
            }
            reply(true, nil)
            return
        case "recallOriginalB", "recallSavedB":
            guard let current = data["current"] as? String,
                  canSwitchToLive, loadingReel == nil, deliveryCheck == nil, deliveryPanel == nil,
                  !reviewing, !writingTake, take == nil, pending.isEmpty,
                  variants.isEmpty || (op == "recallSavedB" && stoppedRecall != nil && selectedSavedB == nil),
                  pendingSavedB == nil, pendingEncode == nil, pendingDelivery == nil,
                  let window = owner.window, owner.web.window === window, window.attachedSheet == nil,
                  let page = owner.web.url, owner.server.localPath(page) == "lab/videobench/index.html"
            else { reply(false, nil); return }
            if op == "recallOriginalB" {
                guard data.count == 2, let recall = originalBRecall,
                      recall.generation == originalBSelectionGeneration, recall.saved.token == current,
                      selectedSavedB === recall.saved, savedHistory.contains(where: { $0 === recall.saved }),
                      let original = recall.saved.originalForRecall(from: decks["b"])
                else { reply(false, nil); return }
                let recent = savedHistory
                let context = stoppedRecall
                if let context {
                    guard original.identity == context.program.movie.identity,
                          context.program.matches(context.program.copy) else { reply(false, nil); return }
                }
                selectPrivate(context?.program.copy ?? original, side: "b")
                selectedSavedB = nil
                savedHistory = recent
                originalBRecall = (recall.saved, deckGeneration)
                if let context {
                    stoppedRecall = context
                    variants = context.choices
                    programs = context.programs
                    let pick = context.program.copy
                    let stamp: [String: Any] = ["name": pick.url.lastPathComponent, "size": pick.size,
                                                "modified": floor(pick.modified.timeIntervalSince1970 * 1000)]
                    let ticket = Pick.restored([pick], at: 0, for: stamp)?.ticket
                    originalTickets["b"] = ticket
                    reply(programReply(pick, ticket: ticket), nil)
                } else { reply(true, nil) }
                return
            }
            guard data.count == 3, let token = data["token"] as? String
            else { reply(false, nil); return }
            if token == current {
                let context = stoppedRecall
                guard selectedSavedB == nil, let recall = originalBRecall,
                      recall.generation == deliveryGeneration(context?.program), recall.saved.token == token,
                      let slot = savedHistory.firstIndex(where: { $0 === recall.saved }),
                      let (pick, renewed) = recall.saved.recallFromOriginal(decks: deliveryDecks(context?.program))
                else { reply(false, nil); return }
                var recent = savedHistory
                recent[slot] = renewed
                selectPrivate(pick, side: "b")
                selectedSavedB = renewed
                savedHistory = recent
                originalBRecall = (renewed, deckGeneration)
                stoppedRecall = context
                reply(renewed.payload, nil)
                return
            }
            guard let active = selectedSavedB, active.token == current,
                  savedHistory.contains(where: { $0 === active }),
                  let slot = savedHistory.firstIndex(where: { $0.token == token }),
                  let (pick, renewed) = savedHistory[slot].recall(from: active, decks: decks)
            else { reply(false, nil); return }
            var recent = savedHistory
            recent[slot] = renewed
            selectPrivate(pick, side: "b")
            selectedSavedB = renewed
            savedHistory = recent
            reply(renewed.payload, nil)
            return
        case "savedOriginalDigest":
            guard data.count == 2, let key = data["token"] as? String else { reply(nil, "Unavailable"); return }
            checkSavedOriginal(key, in: owner, reply: reply)
            return
        case "verifySavedBPicture":
            guard data.count == 5, let key = data["token"] as? String,
                  let pick = decks["b"], pick.matches(data),
                  savedPlayback("saved-b-" + key) != nil else { reply(false, nil); return }
            reply(true, nil)
            return
        case "savedBStill":
            guard data.count == 2, let key = data["token"] as? String, canSwitchToLive,
                  let saved = selectedSavedB, key == saved.token,
                  let pick = decks["b"], savedPlayback("saved-b-" + key) != nil
            else { reply(NSNull(), nil); return }
            let task = VMAFJob()
            preparation = task
            let started = task.start {
                let image = try? saved.thumbnail(task: task)
                DispatchQueue.main.async {
                    guard self.preparation === task else { reply(NSNull(), nil); return }
                    self.preparation = nil
                    guard let image, self.selectedSavedB === saved, self.decks["b"]?.identity == pick.identity,
                          self.savedPlayback("saved-b-" + key) != nil else { reply(NSNull(), nil); return }
                    reply(["base64":image], nil)
                }
            }
            if !started { preparation = nil; reply(NSNull(), nil) }
            return
        case "canStopDelivery", "stopAndSaveDelivery":
            guard data.count == 2, let stop = stopAndSave,
                  EncodeProgress.integer(data["requestId"]) == stop.requestID else { reply(false, nil); return }
            reply(op == "canStopDelivery" ? stop.available : stop.request(), nil)
            return
        case "encodeDeliveryFromB":
            // Distinguish a changed original from a cancelled destination.
            // The latter can still be retried with the same selection.
            let finish: (Any?, String?) -> Void = { [weak self] value, failure in
                if failure != nil, let token = data["pickedAV1"] as? String,
                   self?.decks["b"]?.pickedAV1 != token {
                    reply(["stalePickedAV1": true], nil)
                } else { reply(value, failure) }
            }
            guard let source = DeliveryEncode.FolderB(data, decks: decks, generation: deckGeneration,
                                                      saved: selectedSavedB)
            else { finish(nil, DeliveryEncode.FolderB.unavailable); return }
            encodeDelivery(data["settings"], toB: false, saveB: false, av1Review: false,
                           requestID: nil, owner: owner, fromB: source, reply: finish)
            return
        case "encodeDelivery", "encodeDeliveryToB", "encodeTransportToB", "encodeAV1ReviewToB", "encodeDeliveryFileB", "encodeMPEG2ReviewFileB", "encodeAV1ReviewFileB":
            #if VB_LIBAV_CHECK
            if op == "encodeAV1ReviewToB", data["source"] != nil {
                guard selectedSavedB == nil, pendingVariants.isEmpty,
                      let source = DeliveryEncode.FolderB(data, decks: decks, generation: deckGeneration),
                      source.revision == originalBRevision
                else { reply(nil, DeliveryEncode.FolderB.unavailable); return }
                encodeDelivery(data["settings"], toB: true, saveB: false, av1Review: true,
                               requestID: nil, owner: owner, fromB: source, reply: reply)
                return
            }
            #endif
            if (op == "encodeTransportToB" || op == "encodeDeliveryToB"), data["source"] != nil {
                guard selectedSavedB == nil,
                      let source = DeliveryEncode.FolderB(data, decks: decks, generation: deckGeneration)
                else { reply(nil, DeliveryEncode.FolderB.unavailable); return }
                encodeDelivery(data["settings"], toB: true, saveB: false, av1Review: false,
                               requestID: nil, owner: owner, fromB: source, transportB: op == "encodeTransportToB", reply: reply)
                return
            }
            let requestID = EncodeProgress.integer(data["requestId"])
            let mpeg2Review = op == "encodeMPEG2ReviewFileB"
            let savedReview = op == "encodeAV1ReviewFileB"
            let saveB = DeliveryEncode.FolderB.savedFileOperations.contains(op)
            if saveB, data["source"] != nil {
                var request = data
                var program: StoppedProgram?
                if decks["b"]?.recording != nil || data["stoppedProgram"] != nil {
                    guard op == "encodeDeliveryFileB", selectedSavedB == nil,
                          let settings = data["settings"] as? [String: Any],
                          settings["codec"] as? String == "h264", settings["container"] as? String == "mp4",
                          let grant = stoppedB, request.removeValue(forKey: "stoppedProgram") as? String == grant.token,
                          let stamp = data["source"] as? [String: Any], grant.program.copy.matches(stamp)
                    else { reply(nil, DeliveryEncode.FolderB.unavailable); return }
                    program = grant.program
                }
                guard let generation = deliveryGeneration(program), let requestID,
                      let source = DeliveryEncode.FolderB(request, decks: deliveryDecks(program), generation: generation, saved: selectedSavedB),
                      source.revision == originalBRevision
                else { reply(nil, DeliveryEncode.FolderB.unavailable); return }
                encodeDelivery(data["settings"], toB: false, saveB: true, av1Review: savedReview,
                               requestID: requestID, owner: owner, fromB: source, stopped: program, mpeg2Review: mpeg2Review, reply: reply)
                return
            }
            guard let settings = data["settings"], (data.count == 2 && !savedReview && !mpeg2Review) ||
                  (data.count == 3 && saveB && requestID != nil)
            else { reply(nil, "Unavailable"); return }
            encodeDelivery(settings, toB: op == "encodeTransportToB" || op == "encodeDeliveryToB" || op == "encodeAV1ReviewToB",
                           saveB: saveB,
                           av1Review: op == "encodeAV1ReviewToB" || savedReview,
                           requestID: requestID, owner: owner, mpeg2Review: mpeg2Review,
                           transportB: op == "encodeTransportToB", reply: reply)
            return
        case "encode":
            guard data.count == 5, data["settings"] != nil, let id = EncodeProgress.integer(data["requestId"]),
                  let from = data["from"] as? String, from == "a" || from == "b",
                  let to = data["to"] as? String, to == "a" || to == "b"
            else { reply(nil, "Unavailable"); return }
            encode(data["settings"], from: from, to: to, requestID: id, reply: reply)
            return
        case "encodeProgress":
            guard data.count == 2 else { reply(nil, "Unavailable"); return }
            encodeProgress(data["requestId"], reply: reply)
            return
        case "cancelEncode":
            guard data.count == 1 else { reply(nil, "Unavailable"); return }
            cancelEncode()
            reply(true, nil)
            return
        case "playbackChecks":
            guard data.count == 1 else { reply(nil, "Unavailable"); return }
            checkPlayback(in: owner, reply: reply)
            return
        case "vmafProgress":
            guard data.count == 1 else { reply(nil, "Unavailable"); return }
            reply(["phase": quality?.phase ?? "idle"], nil)
            return
        case "vmaf", "cancelVmaf":
            if op == "vmaf" { scoreSelected(data, reply) }
            else if data.count == 1 { cancelVMAF(); reply(true, nil) }
            else { reply(nil, "Unavailable") }
            return
        case "selectRecipe":
            guard pendingRecipe else { reply(false,nil); return }
            let picks = pendingVariants
            pendingVariants.removeAll()
            if data["discard"] as? Bool == true { reply(true,nil); return }
            guard canSwitchToLive, let requested = data["b"] as? [[String: Any]], requested.count <= 6
            else { reply(false,nil); return }
            let reference = (data["a"] as? [String: Any]).flatMap { Pick.recipePick(picks, for: $0) }
            let takes = requested.compactMap { Pick.recipePick(picks, for: $0) }
            guard (data["a"] == nil || reference != nil), takes.count == requested.count,
                  reference != nil || !takes.isEmpty,
                  Set(takes.map(\.identity)).count == takes.count
            else { reply(false,nil); return }
            // Commit both decks before the page replaces its working tape.
            clearPendingReplacements()
            pending.removeAll()
            pendingPrograms.removeAll()
            tunerPair = nil
            tapePair = nil
            reviewGrant = nil
            quickBRecall = nil
            selectedSavedB = nil
            stoppedB = nil
            programs.removeAll()
            originalTickets.removeAll()
            transportReads.removeAll()
            take = nil
            variants = takes.count > 1 ? takes.map { Optional($0) } : []
            decks = ["a": reference, "b": takes.first].compactMapValues { $0 }
            reply(true,nil)
            return
        case "select":
            guard !isActive, side == "a" || side == "b" else { reply(false,nil); return }
            if data["source"] as? String == "liveInterval" {
                reply(side == "b" ? selectLiveIntervalB(data) : false, nil)
                return
            }
            if data["source"] as? String == "encode" {
                guard canSwitchToLive, let prepared = pendingEncode,
                      let first = prepared.batch.selected(data, decks: decks) else { reply(false,nil); return }
                if data["keepB"] as? Bool == true {
                    guard let current = decks["b"],
                          quickBRecall != nil || variants.isEmpty,
                          let recall = QuickEncodes.Recall.keeping(current, with: quickBRecall, adding: first)
                    else { reply(false,nil); return }
                    selectPrivate(first, side: side)
                    quickBRecall = recall
                    variants = recall.files.map(Optional.some)
                    reply(["recall":recall.token],nil)
                    return
                }
                selectPrivate(first, side: side)
                if prepared.batch.files.count > 1 {
                    variants = prepared.batch.files
                    tapePair = prepared.pair
                }
                reply(true,nil)
                return
            }
            if data["source"] as? String == "quickRecall" {
                reply(side == "b" ? recallQuickB(data) : false, nil)
                return
            }
            // A delayed delivery reply cannot consume a picker grant or
            // clear a more recent selection, even for an identical filename.
            if data["source"] != nil {
                var request = data
                var prior = [Pick?]()
                if let generation = reviewGeneration {
                    // Keep each complete Pick, including any underlying original.
                    guard generation == deckGeneration else { reply(false,nil); return }
                    if let current = decks["b"] {
                        prior = variants.isEmpty ? [current] : variants
                        guard let records = request.removeValue(forKey:"before") as? [[String:Any]],
                              prior.count == records.count, prior.count < 6,
                              prior.contains(where: { $0?.identity == current.identity }),
                              prior.indices.allSatisfy({ i in
                                  Pick.canRetainForDelivery(prior, at: i, before: records[i], replacingWith: request)
                              }) else { reply(false,nil); return }
                    }
                }
                if let source = pendingDeliverySource, !source.current(decks, generation: deckGeneration) {
                    reply(false, nil)
                    return
                }
                let master = pendingDeliverySource?.master ?? decks["a"]?.source
                guard canSwitchToLive, let delivery = pendingDelivery, delivery.generation == deckGeneration,
                      delivery.revisionsCurrent(),
                      let pick = delivery.grant.selected(request, source: master)
                else { reply(false,nil); return }
                let ticket = Pick.Download(reviewB: pick)
                guard !pick.isGeneratedTransportReview || ticket != nil else { reply(false, nil); return }
                selectPrivate(pick, side: "b")
                if !prior.isEmpty { variants = prior + [pick] }
                if let ticket {
                    originalTickets["b"] = ticket
                    reply(ticket.reply, nil)
                    return
                }
                reply(true,nil)
                return
            }
            if data["slot"] != nil {
                let opening = data["pickerSlots"] != nil
                let choices = opening ? pendingVariants : variants
                guard side == "b", opening || quickBRecall == nil,
                      let index = EncodeProgress.integer(data["slot"], minimum: 0),
                      let restored = Pick.restored(choices, at: index, for: data)
                else { reply(false,nil); return }
                let transportRecall = choices.contains { $0?.isGeneratedTransportReview == true }
                let previewRecall = !opening && choices.contains { $0?.isPreviewProxy == true && $0?.original != nil }
                if transportRecall || previewRecall || data["previousSlot"] != nil {
                    guard let previous = EncodeProgress.integer(data["previousSlot"], minimum: 0),
                          variants.indices.contains(previous), let prior = variants[previous],
                          previous != index, let current = decks[side],
                          prior.identity == current.identity, prior.recording === current.recording,
                          !(transportRecall || previewRecall) || prior.isCurrentTake(current)
                    else { reply(false,nil); return }
                }
                if restored.pick.isGeneratedTransportReview || data["originalSize"] != nil {
                    guard let size = EncodeProgress.integer(data["originalSize"]),
                          restored.ticket?.recording.size == size else { reply(false,nil); return }
                }
                if opening {
                    guard index == 0, data["previousSlot"] == nil,
                          let slots = data["pickerSlots"] as? [[String: Any]],
                          Pick.matchesGroup(choices, slots) else { reply(false,nil); return }
                    variants = choices
                    quickBRecall = nil
                    reviewGrant = nil
                    tapePair = nil
                }
                cancelVMAF()
                cancelEncode()
                transportReads[side] = nil
                let group = opening ? pendingPrograms : programs
                decks[side] = restored.pick
                programs = group.filter { candidate in choices.contains { $0?.recording === candidate.copy.recording } }
                if opening { pendingPrograms.removeAll() }
                stoppedB = nil
                originalTickets[side] = restored.ticket
                reply(programReply(restored.pick, ticket: restored.ticket), nil)
                return
            }
            // A stopped recording can change while WebKit opens the remux.
            // Validate its ticket before replacing the deck, as for variant recall.
            let matching = pending.indices.filter { pending[$0].matches(data) }
            var ticket: Pick.Download?
            if data["name"] != nil && pending.contains(where: { $0.offersOriginalTS }) {
                guard let index = matching.first, let verified = Pick.restored(pending, at: index, for: data)
                else { reply(false,nil); return }
                ticket = verified.ticket
            }
            cancelVMAF()
            cancelEncode()
            transportReads[side] = nil
            if side == "a" && decks[side] != nil { tapePair = nil }
            decks[side] = nil
            if side == "b" {
                tapePair = nil
                variants.removeAll()
            }
            guard matching.count == 1, let index = matching.first else { reply(false,nil); return }
            // Load A+B explicitly authorizes one shared remux. The ordinary
            // selection path takes the grant once for A and once more for B.
            let pick = pending.remove(at: index)
            if side == "a", tunerPair == pick.identity { pending.append(pick) }
            tunerPair = nil
            decks[side] = pick
            originalTickets[side] = ticket
            if side == "b" {
                programs = pendingPrograms.filter { $0.matches(pick) }
                pendingPrograms.removeAll()
                reply(programReply(pick, ticket: ticket), nil)
            } else if let ticket { reply(ticket.reply,nil) }
            else { reply(pick.selectionReply,nil) }
            return
        case "current":
            // A cached preview is useful only while the original grant is live.
            guard isActive, !busy, side == "a", let pick = decks[side], let job else {
                reply(false,nil)
                return
            }
            busy = true
            queue.async {
                let current = pick.current
                DispatchQueue.main.async {
                    guard self.job === job else { reply(false,nil); return }
                    self.busy = false
                    reply(current,nil)
                }
            }
            return
        case "scanOpen":
            guard let job, !busy, let pick = decks[side] else { reply(nil,"Unavailable clip"); return }
            openFields(pick, job: job, data: data, reply: reply)
            return
        case "begin":
            guard !isActive, encoding == nil, quality == nil else { reply(nil,"Already comparing"); return }
            job = DecodeJob()
            activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Compare local video clips in VideoBench")
            reply(true,nil)
            return
        case "end":
            stop()
            reply(true,nil)
            return
        default: break
        }
        guard let job, !busy, let pick = decks[side], ["inspect","open","pull"].contains(op)
            else { reply(nil,"Unavailable clip"); return }
        busy = true
        queue.async {
            let response: [String: Any]
            do {
                switch op {
                case "inspect":
                    job.close()
                    guard pick.current else { throw CocoaError(.fileReadUnknown) }
                    let details = try MovieReader.inspect(url: pick.url)
                    response = ["width": details.width, "height": details.height, "durationUs": details.durationUs]
                case "open":
                    guard job.reader == nil, job.fields == nil, pick.current,
                          let start = data["startUs"] as? Int, let end = data["endUs"] as? Int,
                          let width = data["width"] as? Int, let height = data["height"] as? Int
                    else { throw CocoaError(.fileReadUnknown) }
                    job.file = pick
                    job.reader = try MovieReader(url: pick.url, startUs: start, endUs: end, width: width, height: height)
                    response = ["opened":true]
                default:
                    guard job.file?.identity == pick.identity else { throw CocoaError(.fileReadUnknown) }
                    response = try job.pull()
                }
            } catch {
                job.close()
                DispatchQueue.main.async {
                    if self.job === job { self.busy = false }
                    reply(nil, "Cannot read this local video")
                }
                return
            }
            DispatchQueue.main.async {
                guard self.job === job else { reply(nil,"Cancelled"); return }
                self.busy = false
                reply(response,nil)
            }
        }
    }
}

extension Pick: ExperimentInput {}
