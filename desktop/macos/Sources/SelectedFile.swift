import Foundation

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
    // Reopened tapes use a different disk name but retain the original label.
    var isPreviewProxy: Bool {
        label.hasSuffix(" (TS preview).mp4") || url.lastPathComponent.hasSuffix(" (TS preview).mp4")
    }

    init?(_ selected: URL, label: String? = nil, retaining backing: AnyObject? = nil) {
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
        guard let now = Pick(url) else { return false }
        return now.inode == inode && now.device == device && now.identity == identity &&
            now.size == size && now.modified == modified
    }
}
