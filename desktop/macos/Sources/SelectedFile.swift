import Foundation
import Darwin

// The playable deck can be a remux or a preview. Packet evidence must come
// from the exact recording granted by the user, even when the programs differ.
final class TransportRecording {
    fileprivate let source: Pick
    private let fromPicker: Bool
    var currentPickerProgram: Bool { fromPicker && source.current }
    var grantsOriginal: Bool { fromPicker }
    fileprivate let isStoppedTake: Bool
    let program: Int
    let pid: Int
    let audioPID: Int?
    let leadingBytes: Int
    // Rows are [MP4 PTS, original TS PTS, verified PES byte offset].
    // Both clocks are in 90 kHz ticks. No path crosses the bridge.
    let picturePackets: [[Int]]
    var size: Int { source.size }
    static let chunkSize = 512 * 1024

    init(_ source: Pick, program: Int, pid: Int, audioPID: Int? = nil,
         leadingBytes: Int = 0, picturePackets: [[Int]] = [], fromPicker: Bool = false, stoppedTake: Bool = false) {
        self.source = source
        self.fromPicker = fromPicker
        self.isStoppedTake = stoppedTake
        self.program = program
        self.pid = pid
        self.audioPID = audioPID
        self.leadingBytes = leadingBytes
        self.picturePackets = picturePackets
    }

    // Write a sibling scratch file in the chosen directory. No recording bytes
    // cross the JS bridge. A stale selection can never replace an existing file.
    final class Copy {
        private let recording: TransportRecording
        private let scratch: URL
        private let destination: URL
        private var finished = false

        fileprivate init(_ recording: TransportRecording, folder: URL, canceled: () -> Bool) throws {
            guard recording.source.current, folder.isFileURL else { throw CocoaError(.fileReadUnknown) }
            self.recording = recording
            let name = recording.source.url.lastPathComponent
            destination = folder.appendingPathComponent(name, isDirectory: false)
            scratch = folder.appendingPathComponent(".studio-\(UUID().uuidString).partial", isDirectory: false)
            guard !FileManager.default.fileExists(atPath: destination.path) else { throw CocoaError(.fileWriteFileExists) }
            let fd = open(scratch.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
            guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
            let writer = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            do {
                var offset = 0
                while offset < recording.size {
                    guard !canceled() else { throw CocoaError(.userCancelled) }
                    try autoreleasepool {
                        let part = try recording.read(at: offset)
                        try writer.write(contentsOf: part)
                        offset += part.count
                    }
                }
                try writer.synchronize()
                try writer.close()
                guard !canceled() else { throw CocoaError(.userCancelled) }
                guard recording.source.current, offset == recording.size else { throw CocoaError(.fileReadUnknown) }
            } catch {
                try? writer.close()
                try? FileManager.default.removeItem(at: scratch)
                throw error
            }
        }

        func publish(for current: TransportRecording?) throws {
            guard !finished, current === recording, recording.source.current else { throw CocoaError(.fileReadUnknown) }
            guard renamex_np(scratch.path, destination.path, UInt32(RENAME_EXCL)) == 0 else {
                throw CocoaError(errno == EEXIST ? .fileWriteFileExists : .fileWriteUnknown)
            }
            finished = true
        }

        func discard() {
            guard !finished else { return }
            if (try? FileManager.default.removeItem(at: scratch)) != nil { finished = true }
        }

        deinit { discard() }
    }

    func copyOriginal(into folder: URL, canceled: () -> Bool = { false }) throws -> Copy {
        guard currentPickerProgram else { throw CocoaError(.fileReadUnknown) }
        return try Copy(self, folder: folder, canceled: canceled)
    }

    // Generated deliveries never acquire picker privileges.
    static func saveGenerated(_ original: Pick, into folder: URL, canceled: () -> Bool) throws {
        guard !canceled() else { throw CocoaError(.userCancelled) }
        let recording = TransportRecording(original, program: 0, pid: 0)
        let copy = try Copy(recording, folder: folder, canceled: canceled)
        guard !canceled() else { throw CocoaError(.userCancelled) }
        try copy.publish(for: recording)
    }

    func read(at offset: Int) throws -> Data {
        let invalid = CocoaError(.fileReadUnknown)
        guard (0..<size).contains(offset), source.current else { throw invalid }
        let fd = open(source.url.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { throw invalid }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        // Check the opened descriptor as well as the pathname. A replacement
        // between authorization and open must never supply bytes to the page.
        var st = stat()
        guard fstat(fd, &st) == 0, st.st_mode & S_IFMT == S_IFREG,
              st.st_dev == source.device, st.st_ino == source.inode, st.st_size == size
        else { throw invalid }
        try handle.seek(toOffset: UInt64(offset))
        let length = min(Self.chunkSize, size - offset)
        guard let data = try handle.read(upToCount: length), data.count == length, source.current
        else { throw invalid }
        return data
    }
}

// File grants for one panel in one player window. The shared player validates
// the receipt and digests. Its subsequent request can only name a granted slot.
struct DeliverySelection {
    private let receipt: Pick
    private let streams: [String: Pick]

    init?(_ urls: [URL]) {
        guard (2...7).contains(urls.count) else { return nil }
        var files = [String: Pick]()
        for url in urls {
            let name = url.lastPathComponent
            guard name == "receipt.json" || (1...6).contains(where: { name == "VB0\($0).ts" }),
                  files[name] == nil, url.isFileURL,
                  (try? url.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true,
                  let pick = Pick(url), pick.url.lastPathComponent == name else { return nil }
            files[name] = pick
        }
        guard let receipt = files.removeValue(forKey: "receipt.json") else { return nil }
        self.receipt = receipt
        streams = files
    }

    func stream(for marker: String, multiple: Bool) -> Pick? {
        let prefix = multiple ? "delivery-b-" : "delivery-a-"
        guard marker.hasPrefix(prefix), let pick = streams[String(marker.dropFirst(prefix.count)) + ".ts"],
              receipt.current, pick.current else { return nil }
        return pick
    }
}

// Only a file picked in this window can become a deck. No filesystem path or
// network URL is accepted from the page. Forget grants on navigation or close.
struct Pick {
    let url: URL
    let label: String
    let inode: ino_t
    let device: dev_t
    let size: Int
    let modified: Date
    let identity: AnyHashable
    // Keep a private remux alive through selection, decoding, encoding and scoring.
    private let backing: AnyObject?
    let recording: TransportRecording?
    // Playback can require a local compatibility copy. Preserve the original
    // grant separately for encoding, VMAF and saving the experiment.
    private final class Original {
        let id = UUID()
        let source: Pick
        init(_ source: Pick) { self.source = source }
    }
    private let originalGrant: Original?
    var original: Pick? { originalGrant?.source }
    var source: Pick { original ?? self }

    private var generatedTS: TransportRecording?
    var isGeneratedTransportReview: Bool { generatedTS != nil }

    func retainingTransport(_ transport: Pick) -> Pick? {
        guard original == nil, recording == nil, let backing,
              transport.url.pathExtension == "ts", transport.original == nil,
              var movie = Pick(url, retaining: backing, original: transport),
              movie.identity == identity, current, movie.current else { return nil }
        movie.generatedTS = TransportRecording(transport, program: 0, pid: 0)
        return movie
    }

    // Only the retained delivery stage can attest to this exact playback
    // grant. Reimporting either pathname creates no such association.
    protocol DirectReviewOwner: AnyObject {
        func confirmsReview(_ playback: Pick, grant: UUID) -> Bool
    }
    var playbackGrant: UUID? { originalGrant?.id }
    var currentDirectReview: Bool {
        guard let grant = originalGrant, let owner = grant.source.backing as? DirectReviewOwner
        else { return false }
        return owner.confirmsReview(self, grant: grant.id)
    }
    // A file-panel AV1 import can authorize folder encoding but never
    // recreate a direct Review, a saved take or a download.
    protocol ImportProof {
        func confirms(_ playback: Pick) -> Bool
    }
    var importProof: ImportProof?
    var pickedAV1: String? {
        guard let grant = playbackGrant, importProof?.confirms(self) == true else { return nil }
        return grant.uuidString
    }
    // Reopened tapes use a different disk name but retain the original label.
    var isPreviewProxy: Bool {
        label.hasSuffix(" (TS preview).mp4") || url.lastPathComponent.hasSuffix(" (TS preview).mp4")
    }
    // A picker MPEG-2 review retains the exact TS as both its original and
    // its packet source. Never issue a download for an unbound preview.
    var offersOriginalTS: Bool {
        guard let recording, recording.grantsOriginal else { return false }
        return !isPreviewProxy || (original?.identity == recording.source.identity &&
            original?.url == recording.source.url && original?.url.pathExtension.lowercased() == "ts")
    }

    // Reopening a copy by name cannot recreate the original picker grant.

    // A fresh ticket for each actual picker selection, including a later
    // selection of the same variant. Its lifetime is the current deck grant.
    struct Download {
        let token = UUID().uuidString
        let recording: TransportRecording
        private let generated: Bool
        private let playbackGrant: UUID?
        private let playbackURL: URL
        private let playbackIdentity: AnyHashable
        init?(reviewB pick: Pick) {
            guard let ts = pick.generatedTS, pick.current else { return nil }
            recording = ts
            generated = true
            playbackGrant = pick.playbackGrant
            playbackURL = pick.url
            playbackIdentity = pick.identity
        }
        init?(_ pick: Pick) {
            generated = false
            playbackGrant = pick.playbackGrant
            playbackURL = pick.url
            playbackIdentity = pick.identity
            guard let original = pick.recording, original.currentPickerProgram,
                  pick.current, pick.offersOriginalTS else { return nil }
            recording = original
        }
        var reply: [String: Any] {
            if generated { return ["selected": true, "originalTS": token, "originalSize": recording.size] }
            return ["selected": true, "transportProgram": true,
             "originalTS": token, "originalSize": recording.size]
        }
        func stage(into folder: URL, canceled: () -> Bool) throws -> TransportRecording.Copy {
            guard !canceled() else { throw CocoaError(.userCancelled) }
            return try TransportRecording.Copy(recording, folder: folder, canceled: canceled)
        }
        func publish(_ copy: TransportRecording.Copy, selected: Pick?, canceled: Bool) throws {
            defer { copy.discard() }
            guard !canceled else { throw CocoaError(.userCancelled) }
            guard accepts(selected, token: token) else { throw CocoaError(.fileReadUnknown) }
            try copy.publish(for: recording)
        }
        func accepts(_ pick: Pick?, token requested: String) -> Bool {
            guard requested == token, let pick, pick.current, pick.url == playbackURL,
                  pick.identity == playbackIdentity, pick.playbackGrant == playbackGrant else { return false }
            if generated { return pick.generatedTS === recording }
            return pick.recording === recording && pick.offersOriginalTS && recording.currentPickerProgram
        }
    }

    // Resolve a B take and its original together, before canceling jobs or
    // invalidating the current deck. A lost grant cannot become a preview.
    static func restored(_ variants: [Pick?], at slot: Int, for data: [String: Any])
        -> (pick: Pick, ticket: Download?)? {
        guard variants.indices.contains(slot), let pick = variants[slot],
              pick.matches(data), pick.current,
              !variants.indices.contains(where: { $0 != slot && variants[$0]?.matches(data) == true })
        else { return nil }
        if pick.isGeneratedTransportReview {
            guard let ticket = Download(reviewB: pick) else { return nil }
            return (pick, ticket)
        }
        if pick.isPreviewProxy, pick.original != nil, pick.recording?.grantsOriginal == true,
           !pick.offersOriginalTS { return nil }
        if pick.offersOriginalTS {
            guard let ticket = Download(pick) else { return nil }
            return (pick, ticket)
        }
        return (pick, nil)
    }

    func isCurrentTake(_ current: Pick) -> Bool {
        identity == current.identity && recording === current.recording &&
            url == current.url && playbackGrant == current.playbackGrant && self.current && current.current
    }

    static func matchesGroup(_ picks: [Pick?], _ slots: [[String: Any]]) -> Bool {
        (2...6).contains(picks.count) && slots.count == picks.count &&
            slots.indices.allSatisfy { restored(picks, at: $0, for: slots[$0]) != nil }
    }

    static func recipePick(_ picks: [Pick?], for data: [String: Any]) -> Pick? {
        guard data.count == 3, let slot = picks.firstIndex(where: { $0?.matches(data) == true }),
              let selection = restored(picks, at: slot, for: data), selection.ticket == nil,
              selection.pick.url.pathExtension.lowercased() != "ts"
        else { return nil }
        return selection.pick
    }

    static func canRetainForDelivery(_ picks: [Pick?], at index: Int, before: [String: Any],
                                     replacingWith request: [String: Any]) -> Bool {
        guard let prior = restored(picks, at: index, for: before),
              !prior.pick.isPreviewProxy, !prior.pick.matches(request) else { return false }
        #if VB_LIBAV_CHECK
        return prior.pick.recording == nil ||
            (prior.pick.recording?.isStoppedTake == true && prior.ticket != nil)
        #else
        return prior.pick.recording == nil
        #endif
    }

    var selectionReply: Any {
        if let token = pickedAV1 { return ["selected": true, "pickedAV1": token] }
        guard recording?.currentPickerProgram == true, !isPreviewProxy, current else { return true }
        return ["selected": true, "transportProgram": true]
    }

    init?(_ selected: URL, label: String? = nil, retaining backing: AnyObject? = nil,
          recording: TransportRecording? = nil, original: Pick? = nil) {
        guard selected.isFileURL else { return nil }
        let file = selected.resolvingSymlinksInPath()
        guard let info = try? file.resourceValues(forKeys: [
            .isRegularFileKey, .fileSizeKey, .contentModificationDateKey, .fileResourceIdentifierKey
        ]), info.isRegularFile == true, let bytes = info.fileSize, bytes > 0,
        let date = info.contentModificationDate, let id = info.fileResourceIdentifier as? AnyHashable else { return nil }
        var st = stat()
        guard lstat(file.path, &st) == 0, st.st_mode & S_IFMT == S_IFREG else { return nil }
        inode = st.st_ino
        device = st.st_dev
        url = file
        self.label = label ?? file.lastPathComponent
        size = bytes
        modified = date
        identity = id
        self.backing = backing
        self.recording = recording
        originalGrant = original.map(Original.init)
    }
    func matches(_ data: [String: Any]) -> Bool {
        guard let name = data["name"] as? String, name == url.lastPathComponent,
              data["size"] as? Int == size, let ms = data["modified"] as? Double else { return false }
        // macOS WebKit may expose only the whole Unix second for an
        // input selected through WKOpenPanel. Accept that exact projection,
        // never an arbitrary time within a one-second tolerance. The grant
        // still checks the native identifier and full timestamp on each read.
        let seconds = modified.timeIntervalSince1970
        return abs(ms - seconds * 1000) < 2 || ms == floor(seconds) * 1000
    }
    #if VB_LIBAV_CHECK
    var deliveryCurrent: (() -> Bool)?
    #endif

    var current: Bool {
        #if VB_LIBAV_CHECK
        guard deliveryCurrent?() != false else { return false }
        #endif
        guard original?.current != false, let now = Pick(url) else { return false }
        return now.inode == inode && now.device == device && now.identity == identity &&
            now.size == size && now.modified == modified
    }
}
