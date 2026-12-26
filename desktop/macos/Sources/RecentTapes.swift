// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// Local menu history only. Never put a location in Tape.json, the page
// bridge or a player URL. Loading the list must not touch any tape volume.
struct RecentTapes {
    static let key = "localTapeHistory.v1"
    private static let limit = 10
    private(set) var entries: [Entry] = []

    struct Entry: Codable, Equatable {
        let path: String
        let title: String
        let date: Date
        let device: dev_t
        let inode: ino_t
        let size: Int
        let modified: Date

        fileprivate var valid: Bool {
            path.hasPrefix("/") && !path.hasPrefix("//") && path != "/" && path.utf8.count <= 4096 &&
                !path.utf8.contains(0) && size > 0 && size <= Tape.manifestLimit &&
                !title.isEmpty && title.utf8.count <= 1024 &&
                !title.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) &&
                date.timeIntervalSinceReferenceDate.isFinite
        }

        // A remembered location is not a grant. A missing, moved or
        // replaced manifest requires an explicit new folder selection.
        func checkedFolder() throws -> URL {
            guard valid else { throw Unavailable() }
            let url = URL(fileURLWithPath: path, isDirectory: true)
            let manifest = url.appendingPathComponent("Tape.json")
            guard url.resolvingSymlinksInPath().path == path,
                  let pick = Pick(manifest), pick.url.path == manifest.path, matches(pick)
            else { throw Unavailable() }
            return url
        }

        private func matches(_ pick: Pick) -> Bool {
            pick.device == device && pick.inode == inode && pick.size == size && pick.modified == modified
        }

        func reopen(progress: Progress) throws -> Tape.Opened {
            let folder = try checkedFolder()
            let verified = try Tape.reopen(folder, progress: progress)
            guard let meta = verified.checks.first, matches(meta),
                  meta.url.deletingLastPathComponent().path == path else { throw Unavailable() }
            return verified
        }
    }

    struct Unavailable: LocalizedError {
        var errorDescription: String? {
            "This tape has moved, changed or is unavailable. Connect its drive or choose File → Open Local Tape… and select the folder containing Tape.json."
        }
    }

    init(data: Data? = nil) {
        guard let data, data.count <= 128 * 1024,
              let saved = try? PropertyListDecoder().decode([Entry].self, from: data) else { return }
        entries = Array(saved.filter(\.valid).prefix(Self.limit))
    }

    var data: Data? {
        entries.isEmpty ? nil : try? PropertyListEncoder().encode(entries)
    }

    mutating func record(manifest: Pick, labels: [String], date: Date = Date()) {
        guard manifest.url.lastPathComponent == "Tape.json" else { return }
        let path = manifest.url.deletingLastPathComponent().path
        let names = labels.prefix(3).map {
            String($0.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) }.prefix(30))
        }
        let entry = Entry(path: path, title: names.joined(separator: "  ·  "), date: date,
                          device: manifest.device, inode: manifest.inode, size: manifest.size, modified: manifest.modified)
        guard entry.valid else { return }
        entries.removeAll { $0.path == path }
        entries.insert(entry, at: 0)
        if entries.count > Self.limit { entries.removeLast() }
    }

    mutating func clear() { entries.removeAll() }
}
