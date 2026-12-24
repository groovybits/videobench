import Foundation
import CryptoKit

// A user-selected folder. The manifest carries no paths, bookmarks or grants.
// Every member has a fixed name derived from a deck and a supported extension.
enum Tape {
    enum Failure: LocalizedError {
        case invalid, changed, cancelled, unsupported, storage
        var errorDescription: String? {
            switch self {
            case .invalid: return "Choose a complete VideoBench Tape folder with its original files and Tape.json."
            case .changed: return "A clip changed or could not be verified. Choose the original files again."
            case .cancelled: return "Tape operation cancelled."
            case .unsupported: return "Select local MP4, M4V, MOV or WebM clips with Choose File before saving a tape."
            case .storage: return "Could not save the complete tape. Check free space and folder permissions."
            }
        }
    }

    struct Preview: Codable {
        let timesUs: [[Int]]
        let pairs: [[Int]]
        let skipped, partial, truncated: [Bool]
        let seek: Bool

        var valid: Bool {
            guard timesUs.count == 2, pairs.count <= 16000,
                  [skipped,partial,truncated].allSatisfy({ $0.count == 2 }),
                  timesUs.allSatisfy({ $0.count <= 16000 && $0.allSatisfy { $0 >= 0 && $0 <= 9007199254740991 } })
            else { return false }
            return pairs.allSatisfy { row in
                row.count == 2 && timesUs[0].indices.contains(row[0]) && timesUs[1].indices.contains(row[1])
            }
        }

        // Only use after validating both column counts and pair indices.
        var strictlyOrdered: Bool {
            timesUs.allSatisfy { zip($0, $0.dropFirst()).allSatisfy(<) } &&
                zip(pairs, pairs.dropFirst()).allSatisfy { $0[0] < $1[0] && $0[1] < $1[1] }
        }

        func within(startMs: [Int], lengthMs: Int?) -> Bool {
            guard strictlyOrdered else { return false }
            return zip(timesUs,startMs).allSatisfy { times, start in
                guard let first = times.first, let last = times.last, first >= start * 1000 else { return false }
                return lengthMs.map { last - start * 1000 < $0 * 1000 } ?? true
            }
        }
    }

    // Only the numeric evidence survives a round trip. The pair index refers
    // to the saved preview, whose two columns index the original decks.
    struct Experiment: Codable, Equatable {
        let rates: [Int]
        let pairIndex: Int
        let mse: Double
        let distance: Int

        fileprivate func valid(for settings: Settings) -> Bool {
            guard rates.count == 2, 1 <= rates[0], rates[0] < rates[1], rates[1] <= 20000,
                  (0...64).contains(distance), mse.isFinite, mse > 0, mse <= 65025,
                  settings.sides == ["a","b"], settings.startMs[0].isMultiple(of: 1000),
                  settings.lengthMs?.isMultiple(of: 1000) ?? true,
                  let preview = settings.preview, preview.pairs.count >= 3,
                  preview.pairs.indices.contains(pairIndex),
                  !preview.seek, !preview.skipped.contains(true), !preview.partial.contains(true)
            else { return false }

            guard preview.strictlyOrdered else { return false }
            let timeUs = preview.timesUs[0][preview.pairs[pairIndex][0]]
            let elapsedUs = timeUs - settings.startMs[0] * 1000
            return elapsedUs >= 0 && (settings.lengthMs.map { elapsedUs < $0 * 1000 } ?? true)
        }
    }

    struct Settings: Codable {
        let sides: [String]
        let startMs: [Int]
        let lengthMs: Int?
        let preview: Preview?
        var experiment: Experiment? = nil
        var run: Run? = nil

        // A and B remain the two logical decks. Only an explicit two-encode
        // save uses three physical members, in the original encode order.
        var members: [String] { run == nil ? sides : ["a","b1","b2"] }
        var format: String { run == nil ? "groovy-tape/1" : "groovy-tape/2" }

        var valid: Bool {
            let bound = 9007199254740
            guard [["a"],["b"],["a","b"]].contains(sides), startMs.count == 2,
                  startMs.allSatisfy({ (0...bound).contains($0) }),
                  lengthMs.map({ (1...bound).contains($0) }) ?? true,
                  preview?.valid ?? true else { return false }
            if let run {
                return sides == ["a","b"] && preview == nil && experiment == nil &&
                    run.valid && run.tracks[run.active].cueMs == startMs[1] &&
                    run.tracks.allSatisfy { $0.preview?.within(startMs:[startMs[0],$0.cueMs], lengthMs:lengthMs) ?? true }
            }
            return experiment?.valid(for: self) ?? true
        }
    }

    struct Deck: Codable {
        let side, label, ext: String
        let bytes: Int
        let sha256: String

        var filename: String { side.uppercased() + "." + ext }
    }

    struct Manifest: Codable {
        let format: String
        let settings: Settings
        let decks: [Deck]

        var valid: Bool {
            guard format == settings.format, settings.valid,
                  decks.map({ $0.side }) == settings.members else { return false }
            return settings.run?.matches(decks) ?? true
        }
    }

    struct Opened {
        let manifest: Manifest
        let picks: [Pick]
        var queue: WorkerReview? = nil
        var checks: [Pick] = []

        // Only typed settings and numeric readback cross the bridge. A disk
        // manifest alone can never opt itself into a multi-encode handoff.
        struct Transfer: Encodable {
            let format: String
            let settings: Settings
            let decks: [Deck]
            let queue: WorkerReview?
        }
        var transfer: Transfer {
            Transfer(format:manifest.format, settings:manifest.settings, decks:manifest.decks, queue:queue)
        }
        var current: Bool { (checks + picks).allSatisfy { $0.current } }
        // Grant slots once, after verification and only to the empty target
        // window. A simple pair still uses two ordinary pending selections.
        var grants: (pending:[Pick], variants:[Pick])? {
            let count = queue?.tracks.count ?? (manifest.settings.run != nil ? 2 : 0)
            guard current, picks.count == (count == 0 ? manifest.decks.count : count + 1)
            else { return nil }
            return count > 1 ? ([picks[0]], Array(picks.dropFirst())) : (picks, [])
        }
    }

    struct WorkerTrack: Codable {
        let id, codec, sha256, manifest_sha256: String
        let bytes, width, height, frames, attempts: Int
        let elapsed_ms: Int?
    }
    struct WorkerReview: Encodable {
        let tracks: [WorkerTrack]
        let recipe: Recipe
        let queue_sha256: String
        let variant = "VB01"
        let history: [Int] = []
    }
    private struct WorkerIndex: Decodable {
        struct Master: Decodable { let sha256: String; let bytes: Int }
        let schema, sweep_sha256: String
        let source: Master
        let variants: [WorkerTrack]
    }

    static let manifestLimit = 4 * 1024 * 1024
    private static let formats = ["mp4","m4v","mov","webm"]
    private static let chunk = 1024 * 1024

    private static func check(_ progress: Progress) throws {
        if progress.isCancelled { throw Failure.cancelled }
    }

    // Foundation shortens /private/var to /var. Resolve the parent with
    // the OS before asking open to reject symlinks throughout the path.
    private static func nativePath(_ url: URL) throws -> String {
        guard let path = realpath(url.deletingLastPathComponent().path,nil) else { throw Failure.invalid }
        defer { free(path) }
        return String(cString:path) + "/" + url.lastPathComponent
    }

    // Never read a manifest-provided path. Refuse links, devices and pipes
    // before reading. Keep each open file tied to the checked native selection.
    private static func input(_ file: Pick, archived: Bool) throws -> FileHandle {
        guard file.current else { throw Failure.changed }
        let fd = open(try nativePath(file.url), O_RDONLY | O_CLOEXEC | O_NOFOLLOW_ANY | O_NONBLOCK)
        guard fd >= 0 else { throw Failure.changed }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var st = stat()
        guard fstat(fd, &st) == 0, st.st_mode & S_IFMT == S_IFREG,
              !archived || st.st_nlink == 1, st.st_size == file.size, file.current,
              file.inode == st.st_ino, file.device == st.st_dev else {
            try? handle.close()
            throw Failure.changed
        }
        return handle
    }

    private static func digest(_ file: Pick, copyTo target: URL?, progress: Progress) throws -> String {
        let source = try input(file, archived: target == nil)
        defer { try? source.close() }
        var output: FileHandle?
        if let target {
            let fd = open(try nativePath(target), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW_ANY, 0o600)
            guard fd >= 0 else { throw Failure.storage }
            output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        }
        defer { try? output?.close() }
        var hash = SHA256()
        var remaining = file.size
        while remaining > 0 {
            try check(progress)
            try autoreleasepool {
                guard let data = try source.read(upToCount: min(remaining,chunk)), !data.isEmpty else {
                    throw Failure.changed
                }
                hash.update(data: data)
                try output?.write(contentsOf: data)
                remaining -= data.count
                progress.completedUnitCount += Int64(data.count)
            }
        }
        try output?.synchronize()
        try output?.close()
        output = nil
        guard file.current else { throw Failure.changed }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private static func checkedSize(_ sizes: [Int]) throws -> Int64 {
        var total: Int64 = 0
        for size in sizes {
            guard size > 0, Int64(size) <= Int64.max - total else { throw Failure.invalid }
            total += Int64(size)
        }
        return total
    }

    static func save(_ settings: Settings, files: [String:Pick], inside parent: URL,
                     progress: Progress, available: Int64? = nil) throws -> URL {
        guard settings.valid, parent.isFileURL, files.keys.sorted() == settings.members else { throw Failure.invalid }
        let total = try checkedSize(files.values.map { $0.size })
        progress.totalUnitCount = total
        // Some volumes report zero for important-usage capacity even when
        // writes are possible. Treat an absent estimate as unknown. Actual
        // write and sync errors still abort the entire staged directory.
        let capacity = try? parent.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity
        let space = available ?? capacity.flatMap { $0 > 0 ? Int64($0) : nil }
        if let space, total > space { throw Failure.storage }
        try check(progress)
        let root = parent.resolvingSymlinksInPath()
        let id = UUID().uuidString
        let staging = root.appendingPathComponent(".groovy-tape-" + id, isDirectory: true)
        let destination = root.appendingPathComponent("VideoBench Tape " + id, isDirectory: true)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        var committed = false
        defer { if !committed { try? FileManager.default.removeItem(at: staging) } }
        var records = [Deck]()
        for side in settings.members {
            guard let file = files[side] else { throw Failure.invalid }
            let ext = file.url.pathExtension.lowercased()
            guard formats.contains(ext) else { throw Failure.unsupported }
            let member = staging.appendingPathComponent(side.uppercased() + "." + ext)
            let hash = try digest(file, copyTo: member, progress: progress)
            records.append(Deck(side: side, label: file.label, ext: ext, bytes: file.size, sha256: hash))
        }
        let manifest = Manifest(format: settings.format, settings: settings, decks: records)
        // A paired archive must still contain the exact three files read back
        // by the encoder, even if a same-size file changed before this copy.
        guard manifest.valid else { throw Failure.changed }
        let data = try JSONEncoder().encode(manifest)
        guard data.count <= manifestLimit else { throw Failure.invalid }
        try data.write(to: staging.appendingPathComponent("Tape.json"), options: .withoutOverwriting)
        guard files.values.allSatisfy({ $0.current }) else { throw Failure.changed }
        try check(progress)
        // Same-volume rename, exclusively to a fresh name. Never replace another tape.
        guard renamex_np(staging.path, destination.path, UInt32(RENAME_EXCL)) == 0 else { throw Failure.storage }
        committed = true
        return destination
    }

    private static func member(_ directory: URL, _ name: String, label: String? = nil) throws -> Pick {
        let target = directory.appendingPathComponent(name)
        guard let file = Pick(target, label: label), file.url.path == target.path else { throw Failure.invalid }
        return file
    }

    static func readManifest(_ root: URL, name: String, limit: Int) throws -> (Pick,Data) {
        let meta = try member(root, name)
        guard meta.size <= limit else { throw Failure.invalid }
        let input = try input(meta, archived: true)
        defer { try? input.close() }
        guard let data = try input.read(upToCount: meta.size), data.count == meta.size, meta.current
        else { throw Failure.invalid }
        return (meta,data)
    }

    // Queue.json indexes a complete export. Derive every member from the
    // numeric slot, never from a manifest path. Keep metadata out of grants.
    private static func worker(_ root: URL, manifest: Manifest, names: Set<String>) throws
        -> (WorkerReview, [Pick], [Deck]) {
        let (index, raw) = try readManifest(root, name:"Queue.json", limit:65536)
        let (sweep, settings) = try readManifest(root, name:"sweep.json", limit:8192)
        func hash(_ bytes: Data) -> String {
            SHA256.hash(data:bytes).map { String(format:"%02x",$0) }.joined()
        }
        guard let queue = try? JSONDecoder().decode(WorkerIndex.self,from:raw),
              queue.schema == "videobench.queue-tape.v1", hash(settings) == queue.sweep_sha256,
              let recipe = try? JSONDecoder().decode(Recipe.self,from:settings),
              recipe.schema == "videobench.sweep.v1", (0...2147483647).contains(recipe.start_seconds ?? 0),
              (1...6).contains(queue.variants.count), queue.variants.count == recipe.variants.count,
              manifest.format == "groovy-tape/1", manifest.settings.sides == ["a","b"],
              manifest.settings.preview == nil, manifest.settings.experiment == nil,
              manifest.settings.startMs == [(recipe.start_seconds ?? 0)*1000,0],
              manifest.decks.map(\.ext) == ["mp4","mp4"],
              manifest.decks.map(\.label) == ["master.mp4","VB01.mp4"],
              manifest.decks.map(\.bytes) == [queue.source.bytes,queue.variants[0].bytes],
              manifest.decks.map(\.sha256) == [queue.source.sha256,queue.variants[0].sha256]
        else { throw Failure.invalid }
        let length: Int?
        switch recipe.seconds {
        case .end: length = nil
        case .seconds(let n): length = n*1000
        }
        guard manifest.settings.lengthMs == length else { throw Failure.invalid }
        var members = manifest.decks
        for (i,v) in queue.variants.enumerated() {
            let slot = String(format:"VB%02d",i+1)
            let track = Run.Track(width:v.width,height:v.height,frames:v.frames,codec:v.codec,
                                  sha256:v.sha256,elapsedMs:v.elapsed_ms)
            guard v.id == slot, v.attempts > 0, track.valid, recipe.variants[i].valid(for:track),
                  v.manifest_sha256.count == 64, v.manifest_sha256.allSatisfy({ $0.isHexDigit })
            else { throw Failure.invalid }
            if i > 0 {
                members.append(Deck(side:slot,label:slot+".mp4",ext:"mp4",bytes:v.bytes,sha256:v.sha256))
            }
        }
        guard names == Set(members.map(\.filename) + ["Queue.json","sweep.json","Tape.json"])
        else { throw Failure.invalid }
        return (WorkerReview(tracks:queue.variants,recipe:recipe,queue_sha256:hash(raw)),[index,sweep],members)
    }

    static func reopen(_ directory: URL, progress: Progress) throws -> Opened {
        guard directory.isFileURL else { throw Failure.invalid }
        try check(progress)
        let root = directory.resolvingSymlinksInPath()
        let (meta,data) = try readManifest(root, name:"Tape.json", limit:manifestLimit)
        guard let manifest = try? JSONDecoder().decode(Manifest.self, from: data),
              manifest.valid else { throw Failure.invalid }
        var checks = [meta], members = manifest.decks
        var review: WorkerReview?
        let names = Set(try FileManager.default.contentsOfDirectory(atPath:root.path)).subtracting([".DS_Store"])
        if names.contains("Queue.json") || names.contains(where: { $0.hasPrefix("VB0") && $0.hasSuffix(".mp4") }) {
            let (queue,metadata,decks) = try worker(root,manifest:manifest,names:names)
            review = queue
            checks += metadata
            members = decks
        }
        progress.totalUnitCount = try checkedSize(members.map { $0.bytes })
        var picks = [Pick]()
        for deck in members {
            guard formats.contains(deck.ext), !deck.label.isEmpty, deck.label.utf8.count <= 1024,
                  !deck.label.contains("/"), deck.sha256.count == 64 else { throw Failure.invalid }
            let file = try member(root, deck.filename, label: deck.label)
            guard file.size == deck.bytes, try digest(file, copyTo: nil, progress: progress) == deck.sha256
                else { throw Failure.changed }
            picks.append(file)
        }
        try check(progress)
        let opened = Opened(manifest:manifest,picks:picks,queue:review,checks:checks)
        guard opened.current else { throw Failure.changed }
        return opened
    }
}

extension Tape.Experiment {
    // Synthesized Decodable silently drops extra fields. Reject them in this
    // small fixed record before accepting it from the web view or a tape.
    private struct Field: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue: Int) { return nil }
    }

    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: Field.self)
        guard fields.allKeys.count == 4 else { throw Tape.Failure.invalid }
        let values = try decoder.container(keyedBy: CodingKeys.self)
        rates = try values.decode([Int].self, forKey: .rates)
        pairIndex = try values.decode(Int.self, forKey: .pairIndex)
        mse = try values.decode(Double.self, forKey: .mse)
        distance = try values.decode(Int.self, forKey: .distance)
    }
}
