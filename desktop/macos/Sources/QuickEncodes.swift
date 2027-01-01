// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
import CryptoKit

// Both snapshots come from our private worker. Never follow a link or read
// unbounded data, even when the worker reports a successful encode.
private func encodeRecord(_ file: URL, limit: Int) -> [String:Any]? {
    let fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
    guard fd >= 0 else { return nil }
    let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? handle.close() }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_uid == geteuid(),
          info.st_nlink == 1, info.st_size > 0, info.st_size <= limit,
          let bytes = try? handle.read(upToCount: Int(info.st_size) + 1), bytes.count == info.st_size
    else { return nil }
    return try? JSONSerialization.jsonObject(with:bytes) as? [String:Any]
}

// Each encoder writes a tiny atomic snapshot in its own private folder.
// The page supplies only a request ID, never a pathname.
final class EncodeProgress {
    let requestID: Int
    private let file: URL
    private let count: Int

    init(folder: URL, requestID: Int, count: Int) {
        self.file = folder.appendingPathComponent("progress.json")
        self.requestID = requestID
        self.count = count
    }

    // WebKit and JSON both bridge true/false as NSNumber. Reject those,
    // fractions and integers that JavaScript cannot represent exactly.
    static func integer(_ value: Any?, minimum: Int = 1) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let i = number as? Int, (minimum...9_007_199_254_740_991).contains(i) else { return nil }
        return i
    }

    func snapshot() -> [String:Any]? {
        guard let row = encodeRecord(file, limit:1024), row.count == 6,
              let stage = row["stage"] as? String, ["reading","encoding","checking","loading"].contains(stage),
              (1...6).contains(count), Self.integer(row["variants"]) == count,
              let variant = Self.integer(row["variant"]), variant <= count,
              let frame = Self.integer(row["frame"], minimum: 0),
              let elapsed = Self.integer(row["elapsedUs"], minimum: 0) else { return nil }
        let duration: Any
        if row["durationUs"] is NSNull { duration = NSNull() }
        else if let us = Self.integer(row["durationUs"]) { duration = us }
        else { return nil }
        return ["stage":stage, "variant":variant, "variants":count, "frame":frame,
                "elapsedUs":elapsed, "durationUs":duration]
    }
}

struct QuickEncodeWatchdog {
    static let totalSeconds = 7200
    private let stall: DispatchTimeInterval
    private let silent: DispatchTimeInterval
    private var deadline: DispatchTime
    private var last = (variant: 0, stage: 0, frame: 0)

    init(now: DispatchTime, stall: DispatchTimeInterval = .seconds(300),
         silent: DispatchTimeInterval = .seconds(3600)) {
        self.stall = stall
        self.silent = silent
        deadline = now + stall
    }

    mutating func stopAt(progress: [String: Any]?, now: DispatchTime) -> DispatchTime {
        // Read only validated snapshots. Repeated or regressing records cannot renew a stall.
        guard now < deadline, let progress,
              let stage = ["reading", "encoding", "checking", "loading"].firstIndex(of: progress["stage"] as? String ?? ""),
              let variant = progress["variant"] as? Int, let frame = progress["frame"] as? Int,
              (variant, stage, frame) > last else { return deadline }
        last = (variant, stage, frame)
        // The single-threaded source audit and decode before the first output frame
        // can run silently for almost the worker's one-hour per-command limit.
        deadline = now + (stage == 0 || (stage == 1 && frame == 0) ? silent : stall)
        return deadline
    }
}

// The window retains only the private folder and native grants. WebKit gets
// the bounded movie bytes once, without a filesystem path or an HTTP endpoint.
final class QuickEncodes {
    static let limit = 48 * 1024 * 1024
    // A second encode can now use a previous output from either deck.
    // Keep its directory alive as long as any deck, variant or job needs it.
    private final class Storage {
        let folder: URL
        init() throws {
            folder = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
                .appendingPathComponent("VideoBench-" + UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                     attributes: [.posixPermissions: 0o700])
        }
        deinit { try? FileManager.default.removeItem(at: folder) }
    }
    private let storage: Storage
    private var folder: URL { storage.folder }
    private(set) var files: [Pick] = []

    init() throws { storage = try Storage() }

    // The page can accept the whole pending batch exactly once, only for
    // the intended deck. A previous request with identical names cannot win.
    struct Replacement {
        let token = UUID().uuidString
        let from: String
        let to: String
        let master: Pick
        let previous: AnyHashable?
        let files: [Pick]

        func selected(_ request: [String:Any], decks: [String:Pick]) -> Pick? {
            let keepB = request["keepB"] as? Bool == true
            guard request.count == (keepB ? 8 : 7), request["op"] as? String == "select",
                  request["source"] as? String == "encode", request["token"] as? String == token,
                  request["side"] as? String == to, decks[to]?.identity == previous,
                  decks[from]?.source.identity == master.identity, master.current,
                  let first = files.first, first.matches(request), files.allSatisfy(\.current),
                  !keepB || (from == "b" && to == "b" && files.count == 1),
                  files.count == 1 || (from == "a" && to == "b") else { return nil }
            return first
        }
    }

    struct Recall {
        let token = UUID().uuidString
        let files: [Pick]

        private func matchesCurrent(_ slot: Int, _ current: Pick) -> Bool {
            guard files.indices.contains(slot) else { return false }
            let pick = files[slot]
            return pick.identity == current.identity && pick.url == current.url &&
                pick.recording === current.recording && pick.playbackGrant == current.playbackGrant &&
                pick.current && (pick.recording == nil || Pick.Download(pick) != nil)
        }

        static func keeping(_ current: Pick, with previous: Recall?, adding copy: Pick) -> Recall? {
            if let previous {
                guard previous.files.count < 6,
                      previous.files.indices.contains(where: { previous.matchesCurrent($0, current) }) else { return nil }
                return Recall(files: previous.files + [copy])
            }
            guard Pick.Download(current) != nil else { return nil }
            return Recall(files: [current, copy])
        }

        func restored(_ request: [String:Any], current: Pick) -> (pick: Pick, ticket: Pick.Download?)? {
            guard request["token"] as? String == token,
                  let from = EncodeProgress.integer(request["previousSlot"], minimum: 0),
                  let to = EncodeProgress.integer(request["slot"], minimum: 0), from != to,
                  matchesCurrent(from, current), files.indices.contains(to) else { return nil }
            // The native token and slot identify the exact retained Pick even
            // when separate encodes have identical picker metadata.
            let target = files[to]
            guard target.matches(request), target.current else { return nil }
            if target.recording != nil {
                guard request.count == 10, let ticket = Pick.Download(target),
                      EncodeProgress.integer(request["originalSize"]) == ticket.recording.size else { return nil }
                return (target, ticket)
            }
            guard request.count == 9, request["originalSize"] == nil else { return nil }
            return (target, nil)
        }
    }

    func progress(requestID: Int, count: Int) -> EncodeProgress {
        EncodeProgress(folder: folder, requestID: requestID, count: count)
    }

    static func settings(_ value: Any?) throws -> Data {
        guard let input = value as? [String:Any], input["schema"] as? String == "videobench.sweep.v1",
              let variants = input["variants"] as? [[String:Any]], (1...6).contains(variants.count),
              JSONSerialization.isValidJSONObject(input) else { throw VMAFJob.Failure.invalid }
        let json = try JSONSerialization.data(withJSONObject: input)
        guard json.count <= 8192 else { throw VMAFJob.Failure.invalid }
        return json
    }

    // Only this fixed table crosses the bridge. Keep the complete command,
    // clocks and hashes in the private manifest. Bind the table to the same
    // output bytes returned to the player, including single-variant replay.
    static func receipt(_ item: [String:Any], request: [String:Any], index: Int,
                        file: Pick, data: Data) -> [String:Any]? {
        let slot = String(format:"VB%02d",index + 1)
        guard item["id"] as? String == slot, item["file"] as? String == file.label,
              file.label.hasPrefix(slot + "-"), EncodeProgress.integer(item["bytes"]) == file.size,
              data.count == file.size,
              item["sha256"] as? String == SHA256.hash(data:data).map({ String(format:"%02x",$0) }).joined(),
              let same = item["same_window_pts"] as? NSNumber, CFGetTypeID(same) == CFBooleanGetTypeID(),
              let receipt = item["receipt"] as? [String:Any], receipt.count == 2,
              receipt["schema"] as? String == "videobench.encode-check.v1",
              let rows = receipt["rows"] as? [[String:String]], rows.count == 8
        else { return nil }
        let timing = request["fps"] == nil && !same.boolValue ? "warning" : "match"
        let options = ["Video","Rate","Preset","Pixel format","Size","Timing","GOP","Audio"]
        let statuses = ["match","info","info","match","match",timing,"info","match"]
        for (i,row) in rows.enumerated() {
            guard row.count == 5, row["option"] == options[i], row["status"] == statuses[i],
                  row["requested"] != nil, row["resolved"] != nil, row["observed"] != nil,
                  row.values.allSatisfy({ (1...128).contains($0.utf8.count) && $0.utf8.allSatisfy { (32...126).contains($0) } })
            else { return nil }
        }
        // Detect receipts swapped between outputs of the same sweep.
        let rate: String
        if let crf = EncodeProgress.integer(request["crf"], minimum:0) { rate = "CRF \(crf)" }
        else if let kbps = EncodeProgress.integer(request["bitrate_kbps"]) { rate = "\(kbps) kb/s" }
        else { return nil }
        guard rows[0]["requested"] == (request["codec"] as? String ?? "libx264"),
              rows[1]["requested"] == rate, rows[2]["requested"] == request["preset"] as? String,
              rows[3]["requested"] == (request["pixel_format"] as? String ?? "yuv420p")
        else { return nil }
        return ["schema":"videobench.encode-check.v1","rows":rows]
    }

    func run(master: Pick, settings: Data, directory: URL, task: VMAFJob) throws -> [[String:Any]] {
        guard master.current, ["mp4","mov"].contains(master.url.pathExtension.lowercased()),
              try master.url.resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true,
              (1...8192).contains(settings.count) else { throw VMAFJob.Failure.invalid }
        let python = try VMAFJob.Tools.resolve("bin/python3", "python")
        let ffmpeg = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
        let probe = try VMAFJob.Tools.resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg")
        let bin = ffmpeg.deletingLastPathComponent()
        guard bin == probe.deletingLastPathComponent() else { throw VMAFJob.Failure.missing }
        let script = directory.appendingPathComponent("quick-encode.py")
        try settings.write(to: folder.appendingPathComponent("settings.json"), options: .withoutOverwriting)
        let input = (try? JSONSerialization.jsonObject(with: settings)) as? [String:Any]
        let requested = input?["variants"] as? [[String:Any]]
        let reader = progress(requestID: 0, count: requested?.count ?? 0)
        var watchdog = QuickEncodeWatchdog(now: .now())
        var nextPoll = DispatchTime.now()
        var stopAt = watchdog.stopAt(progress: nil, now: nextPoll)
        // The worker checks the full CLI schema before starting an encoder.
        try task.invoke([python.path, "-I", "-B", script.path, master.url.path],
                        ["PATH=" + bin.path, "HOME=" + folder.path, "TMPDIR=" + folder.path, "LC_ALL=C"],
                        folder, diagnose: true, timeoutSeconds: QuickEncodeWatchdog.totalSeconds, finishDeadline: {
            let now = DispatchTime.now()
            if now >= nextPoll {
                stopAt = watchdog.stopAt(progress: reader.snapshot(), now: .now())
                nextPoll = now + .milliseconds(250)
            }
            return stopAt
        })
        guard master.current else { throw VMAFJob.Failure.invalid }
        let output = folder.appendingPathComponent("variants", isDirectory: true)
        let info = try output.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard info.isDirectory == true, info.isSymbolicLink == false else { throw VMAFJob.Failure.invalid }
        let urls = try FileManager.default.contentsOfDirectory(at: output, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "mp4" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        // Allow for up to seven clocks of 100,000 timestamps each.
        guard let requested, requested.count == urls.count,
              (1...6).contains(urls.count),
              let worker = encodeRecord(output.appendingPathComponent("manifest.json"),limit:24*1024*1024),
              worker["schema"] as? String == "videobench.variants.v1",
              let source = worker["source"] as? [String:Any], EncodeProgress.integer(source["bytes"]) == master.size,
              let variants = worker["variants"] as? [[String:Any]], variants.count == urls.count
        else { throw VMAFJob.Failure.invalid }
        var remaining = Self.limit
        var verified = [Pick]()
        var payload = [[String:Any]]()
        for (i,url) in urls.enumerated() {
            // FileManager can enumerate /private/var while Pick resolves to /var.
            // Require the exact same regular file without accepting a symlink.
            var entry = stat()
            guard lstat(url.path, &entry) == 0, entry.st_mode & S_IFMT == S_IFREG,
                  entry.st_nlink == 1, entry.st_uid == geteuid(),
                  let pick = Pick(url, retaining: storage), pick.device == entry.st_dev, pick.inode == entry.st_ino,
                  pick.size <= remaining,
                  let data = try? Data(contentsOf: url, options: .mappedIfSafe),
                  let receipt = Self.receipt(variants[i],request:requested[i],index:i,file:pick,data:data),
                  pick.current else { throw VMAFJob.Failure.invalid }
            remaining -= pick.size
            verified.append(pick)
            payload.append(["name":pick.label, "size":pick.size, "mime":"video/mp4",
                            "modified":Int(pick.modified.timeIntervalSince1970 * 1000),
                            "base64":data.base64EncodedString(), "receipt":receipt])
        }
        files = verified
        return payload
    }
}
