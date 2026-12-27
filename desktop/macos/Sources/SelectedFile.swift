import Foundation
import Darwin

// The playable deck can be a remux or a preview. Packet evidence must come
// from the exact recording granted by the user, even when the programs differ.
final class TransportRecording {
    private let source: Pick
    private let fromPicker: Bool
    var currentPickerProgram: Bool { fromPicker && source.current }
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
         leadingBytes: Int = 0, picturePackets: [[Int]] = [], fromPicker: Bool = false) {
        self.source = source
        self.fromPicker = fromPicker
        self.program = program
        self.pid = pid
        self.audioPID = audioPID
        self.leadingBytes = leadingBytes
        self.picturePackets = picturePackets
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
        let source: Pick
        init(_ source: Pick) { self.source = source }
    }
    private let originalGrant: Original?
    var original: Pick? { originalGrant?.source }
    var source: Pick { original ?? self }
    // Reopened tapes use a different disk name but retain the original label.
    var isPreviewProxy: Bool {
        label.hasSuffix(" (TS preview).mp4") || url.lastPathComponent.hasSuffix(" (TS preview).mp4")
    }
    // Keep ordinary grants Boolean. Reopening a copy by name cannot recreate
    // the original picker grant, and a converted preview is playback-only.
    var selectionReply: Any {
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
    var current: Bool {
        guard original?.current != false, let now = Pick(url) else { return false }
        return now.inode == inode && now.device == device && now.identity == identity &&
            now.size == size && now.modified == modified
    }
}
