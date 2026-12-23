import Foundation
import WebKit

// Only a file picked in this window can become a deck. No filesystem path or
// network URL is accepted from the page. Forget grants on navigation or close.
private struct Pick {
    let url: URL
    let size: Int
    let modified: Date
    let identity: AnyHashable

    init?(_ selected: URL) {
        guard selected.isFileURL else { return nil }
        let file = selected.resolvingSymlinksInPath()
        guard let info = try? file.resourceValues(forKeys: [
            .isRegularFileKey, .fileSizeKey, .contentModificationDateKey, .fileResourceIdentifierKey
        ]), info.isRegularFile == true, let bytes = info.fileSize, bytes > 0,
        let date = info.contentModificationDate, let id = info.fileResourceIdentifier as? AnyHashable else { return nil }
        url = file
        size = bytes
        modified = date
        identity = id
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
        return now.identity == identity && now.size == size && now.modified == modified
    }
}

// Only the private serial queue touches the reader. Ask for one small batch
// at a time so a covered window cannot leave an unbounded pile of pixel data.
private final class DecodeJob {
    var reader: MovieReader?
    var file: Pick?
    func close() {
        reader?.cancel()
        reader = nil
        file = nil
    }
    func pull() throws -> [String: Any] {
        guard let reader else { throw CocoaError(.fileReadUnknown) }
        var frames = [[String: Any]]()
        var bytes = 0
        while frames.count < 16 && bytes < 768 * 1024 {
            guard let frame = try reader.next() else {
                guard file?.current == true else { throw CocoaError(.fileReadUnknown) }
                close()
                return ["frames":frames, "done":true]
            }
            bytes += frame.rgba.count
            frames.append(["us":frame.timeUs, "pixels":frame.rgba.base64EncodedString()])
        }
        return ["frames":frames, "done":false]
    }
}

final class CaptureBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var owner: BenchWindow?
    private let queue = DispatchQueue(label: "net.ensomnia.videobench.decode", qos: .userInitiated)
    private var pending = [Pick]()
    private var variants = [Pick?]()
    private var decks = [String: Pick]()
    private var job: DecodeJob?
    private var quality: VMAFJob?

    private func cancelVMAF() {
        quality?.cancel()
        quality = nil
    }

    private func scoreSelected(_ reply: @escaping (Any?, String?) -> Void) {
        guard !isActive, quality == nil else { reply(nil, "Another analysis is running."); return }
        guard let a = decks["a"], let b = decks["b"],
              [a,b].allSatisfy({ $0.size <= 256 * 1024 * 1024 && $0.url.pathExtension.lowercased() == "mp4" })
        else { reply(nil, "Choose a local MP4 up to 256 MiB on each deck."); return }
        let task = VMAFJob()
        quality = task
        let started = task.start {
            let result: Result<String, VMAFJob.Failure>
            let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Measure matched video quality in GroovyVideoBench")
            defer { ProcessInfo.processInfo.endActivity(activity) }
            do {
                guard a.current, b.current else { throw VMAFJob.Failure.invalid }
                let json = try task.score(a.url, b.url, tools: .installed())
                guard a.current, b.current else { throw VMAFJob.Failure.invalid }
                result = .success(json)
            } catch {
                result = .failure(error as? VMAFJob.Failure ?? .invalid)
            }
            DispatchQueue.main.async {
                guard self.quality === task else { reply(nil, VMAFJob.Failure.cancelled.message); return }
                self.quality = nil
                switch result {
                case let .success(json): reply(["json": json], nil)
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
    // Available only to an explicit File menu command in this window.
    var experimentMaster: URL? {
        guard let master = decks["a"], master.current else { return nil }
        return master.url
    }

    func authorize(_ url: URL) {
        if let grant = Pick(url) {
            pending = Array(pending.suffix(1)) + [grant]
        }
    }
    func authorizePanel(_ urls: [URL]) {
        // A report is read through the web file input only. It never becomes
        // a native video grant or supersedes a selected deck or variant.
        if urls.count == 1 && urls[0].pathExtension.lowercased() == "json" { return }
        cancelVMAF()
        pending.removeAll()
        if urls.count == 1 { authorize(urls[0]) }
        if (2...6).contains(urls.count) { variants = urls.map { Pick($0) } }
    }
    func stop() {
        if let old = job { queue.async { old.close() } }
        job = nil
        busy = false
        if let activity { ProcessInfo.processInfo.endActivity(activity) }
        activity = nil
    }
    func reset() {
        cancelVMAF()
        stop()
        pending.removeAll()
        variants.removeAll()
        decks.removeAll()
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let owner, message.webView === owner.web, message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url,
              owner.server.localPath(url) == "lab/videobench/index.html",
              let data = message.body as? [String: Any], let op = data["op"] as? String else {
            reply(nil, "Unavailable")
            return
        }
        let side = data["side"] as? String ?? ""
        switch op {
        case "vmaf", "cancelVmaf":
            guard data.count == 1 else { reply(nil, "Unavailable"); return }
            if op == "vmaf" { scoreSelected(reply) }
            else { cancelVMAF(); reply(true, nil) }
            return
        case "select":
            guard !isActive, side == "a" || side == "b" else { reply(false,nil); return }
            cancelVMAF()
            decks[side] = nil
            if side == "b" {
                if let index = data["slot"] as? Int {
                    guard variants.indices.contains(index), let pick = variants[index],
                          pick.matches(data),
                          variants.compactMap({ $0 }).filter({ $0.matches(data) }).count == 1
                    else { reply(false,nil); return }
                    decks[side] = pick
                    reply(true,nil)
                    return
                }
                variants.removeAll()
            }
            let matching = pending.indices.filter { pending[$0].matches(data) }
            guard matching.count == 1, let index = matching.first else { reply(false,nil); return }
            decks[side] = pending.remove(at: index)
            reply(true,nil)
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
        case "begin":
            guard !isActive, quality == nil else { reply(nil,"Already comparing"); return }
            job = DecodeJob()
            activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Compare local video clips in GroovyVideoBench")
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
                    guard job.reader == nil, pick.current,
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
