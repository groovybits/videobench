import Foundation
import CryptoKit

extension Tape {
    // A loopback port changes on launch. Persist only checked numeric review
    // state outside the tape. Neither keys nor filenames come from the page.
    // Pick holds opaque Foundation identities. Only immutable picks from
    // Tape.reopen are shared with the serial persistence queue.
    final class ReviewGrant: @unchecked Sendable {
        private let opened: Opened
        private let digest: String
        private let count: Int
        private static let limit = 9 * 1024 * 1024

        init?(_ tape: Opened) {
            guard let queue = tape.queue, (1...6).contains(queue.tracks.count),
                  tape.picks.count == queue.tracks.count + 1, tape.checks.count == 3,
                  tape.checks[1].url.lastPathComponent == "Queue.json",
                  queue.queue_sha256.utf8.count == 64,
                  queue.queue_sha256.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
            else { return nil }
            opened = tape
            digest = queue.queue_sha256
            count = queue.tracks.count
        }

        func slot(_ key: String, decks: [String:Pick], variants: [Pick?]) -> Int? {
            let outputs = Array(opened.picks.dropFirst())
            guard key == digest, decks["a"]?.identity == opened.picks[0].identity,
                  let b = decks["b"], let index = outputs.firstIndex(where: { $0.identity == b.identity }),
                  variants.map({ $0?.identity }) == (count > 1 ? outputs.map({ Optional($0.identity) }) : [])
            else { return nil }
            return index
        }

        // Tape.reopen has already checked every movie's SHA-256. Keep that
        // grant tied to *all* file identities, even the inactive variants.
        private func verify() throws {
            let index = opened.checks[1]
            let (file, bytes) = try Tape.readManifest(index.url.deletingLastPathComponent(),
                                                     name: "Queue.json", limit: 65536)
            guard file.identity == index.identity, opened.current,
                  SHA256.hash(data: bytes).map({ String(format: "%02x", $0) }).joined() == digest
            else { throw Failure.changed }
        }

        enum Action {
            case load, save(String), clear
        }

        // Runs on the serial tape review queue. A caller-supplied root is
        // only for isolated native tests and is never exposed to WebKit.
        func perform(_ action: Action, slot: Int, support: URL? = nil) throws -> String? {
            guard (0..<count).contains(slot) else { throw Failure.invalid }
            if case .save(let state) = action { try validate(state, active: slot) }
            try verify()
            let home = try support ?? FileManager.default.url(for: .applicationSupportDirectory,
                in: .userDomainMask, appropriateFor: nil, create: true)
            let root = home.resolvingSymlinksInPath().appendingPathComponent("net.ensomnia.videobench.reviews")
            if mkdir(root.path, 0o700) != 0 && errno != EEXIST { throw Failure.storage }
            let dir = open(root.path, O_DIRECTORY | O_CLOEXEC | O_RDONLY | O_NOFOLLOW)
            guard dir >= 0 else { throw Failure.storage }
            defer { close(dir) }
            var info = stat()
            guard fstat(dir, &info) == 0, info.st_uid == geteuid(), info.st_mode & 0o077 == 0
            else { throw Failure.storage }
            let name = digest + ".json"
            let exists = fstatat(dir, name, &info, AT_SYMLINK_NOFOLLOW) == 0
            guard exists ? (info.st_mode & S_IFMT == S_IFREG && info.st_uid == geteuid() &&
                            info.st_nlink == 1 && info.st_mode & 0o077 == 0) : errno == ENOENT
            else { throw Failure.storage }
            switch action {
            case .load:
                guard exists else { return nil }
                guard (1...Self.limit).contains(Int(info.st_size)) else { throw Failure.invalid }
                let fd = openat(dir, name, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
                guard fd >= 0 else { throw Failure.storage }
                let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
                defer { try? handle.close() }
                var actual = stat()
                guard fstat(fd, &actual) == 0, actual.st_dev == info.st_dev, actual.st_ino == info.st_ino,
                      actual.st_nlink == 1, actual.st_size == info.st_size,
                      let bytes = try handle.read(upToCount: Int(info.st_size) + 1),
                      bytes.count == info.st_size, let state = String(data: bytes, encoding: .utf8)
                else { throw Failure.invalid }
                try validate(state, active: nil)
                return state
            case .save(let state):
                let temp = UUID().uuidString + ".tmp"
                let fd = openat(dir, temp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
                guard fd >= 0 else { throw Failure.storage }
                defer { unlinkat(dir, temp, 0) }
                let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
                try handle.write(contentsOf: Data(state.utf8))
                try handle.synchronize()
                try handle.close()
                guard opened.current, renameat(dir, temp, dir, name) == 0 else { throw Failure.storage }
            case .clear:
                if exists && unlinkat(dir, name, 0) != 0 { throw Failure.storage }
            }
            return nil
        }

        private func validate(_ text: String, active: Int?) throws {
            let ms = 9_007_199_254_740, safe = 9_007_199_254_740_991
            func number(_ value: Any?) -> Double? {
                guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                      n.doubleValue.isFinite else { return nil }
                return n.doubleValue
            }
            func integer(_ value: Any?, _ max: Int) -> Int? {
                guard let n = number(value), let i = Int(exactly: n), (0...max).contains(i) else { return nil }
                return i
            }
            func flag(_ value: Any?) -> Bool {
                guard let n = value as? NSNumber else { return false }
                return CFGetTypeID(n) == CFBooleanGetTypeID()
            }
            func flags(_ value: Any?) -> Bool {
                guard let values = value as? [Any] else { return false }
                return values.count == 2 && values.allSatisfy(flag)
            }
            func ordered(_ times: [Any]) -> Bool {
                guard (1...16000).contains(times.count) else { return false }
                var last = -1
                for time in times {
                    guard let us = integer(time, safe), us > last else { return false }
                    last = us
                }
                return true
            }
            guard text.utf8.count <= Self.limit,
                  let row = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String:Any],
                  row.count == 8, row["schema"] as? String == "videobench.queue-review.v1",
                  row["sha256"] as? String == digest, let selected = integer(row["active"], count - 1),
                  active == nil || selected == active, integer(row["startMs"], ms) != nil,
                  row["lengthMs"] is NSNull || (integer(row["lengthMs"], ms) ?? 0) > 0,
                  integer(row["split"], 100) != nil,
                  let tracks = row["tracks"] as? [[String:Any]], tracks.count == count,
                  let history = row["history"] as? [[Any]], history.count <= 24,
                  history.allSatisfy({ $0.count == 3 && integer($0[0], count - 1) != nil &&
                      integer($0[1], 16000) != nil && integer($0[2], safe) != nil })
            else { throw Failure.invalid }
            var strings = row.count + 2
            for (i,track) in tracks.enumerated() {
                guard track.count == (track["measurement"] == nil ? 2 : 3), integer(track["cueMs"], ms) != nil
                else { throw Failure.invalid }
                strings += track.count
                if let raw = track["measurement"] {
                    guard let queue = opened.queue, JSONSerialization.isValidJSONObject(raw),
                          let source = opened.manifest.decks.first else { throw Failure.invalid }
                    let data = try JSONSerialization.data(withJSONObject:raw)
                    let measurement = try JSONDecoder().decode(TrackMeasurement.self, from:data)
                    let count = ((track["report"] as? [String:Any])?["pairs"] as? [Any])?.count ?? 0
                    // Return the original JSON only when the typed fields
                    // account for every key, rating and graph entry.
                    let encoded = try JSONEncoder().encode(measurement)
                    guard measurement.valid(slot:i, hashes:[source.sha256,queue.tracks[i].sha256], pairs:count),
                          let checked = try JSONSerialization.jsonObject(with:encoded) as? NSDictionary,
                          checked.isEqual(raw) else { throw Failure.invalid }
                    strings += encoded.filter({ $0 == 34 }).count / 2
                }
                if track["report"] is NSNull { continue }
                guard let report = track["report"] as? [String:Any],
                      report.count == (report["gapStep"] == nil ? 6 : 7),
                      flags(report["skipped"]), flags(report["truncated"]), flag(report["seek"]),
                      let times = report["timesUs"] as? [[Any]], times.count == 2,
                      times.allSatisfy(ordered),
                      report["gapStep"] == nil || integer(report["gapStep"], times[0].count + times[1].count - 1) != nil,
                      let pairs = report["pairs"] as? [[Any]], pairs.count <= 16000,
                      integer(report["position"], max(0, pairs.count - 1)) != nil
                else { throw Failure.invalid }
                strings += report.count
                var lastA = -1, lastB = -1
                for pair in pairs {
                    guard pair.count == 4,
                          let a = integer(pair[0], 15999), times[0].indices.contains(a),
                          let b = integer(pair[1], 15999), times[1].indices.contains(b),
                          a > lastA, b > lastB,
                          integer(pair[2], 64) != nil, let mse = number(pair[3]), (0...65025).contains(mse)
                    else { throw Failure.invalid }
                    lastA = a
                    lastB = b
                }
            }
            // The original JSON goes back unchanged. Reject duplicate fields
            // that would otherwise be silently collapsed by JSONSerialization.
            guard text.utf8.filter({ $0 == 34 }).count == 2 * strings else { throw Failure.invalid }
        }
    }
}
