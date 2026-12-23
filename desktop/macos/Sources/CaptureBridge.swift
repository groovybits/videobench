import Foundation
import WebKit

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
    private var encoding: VMAFJob?
    private var generated: QuickEncodes?

    private func cancelEncode() {
        encoding?.cancel()
        encoding = nil
    }

    private func encode(_ settings: Any?, reply: @escaping (Any?, String?) -> Void) {
        guard !isActive, encoding == nil, quality == nil else { reply(nil, "Another job is running."); return }
        guard let master = decks["a"], master.current else { reply(nil, "Choose a local reference in A."); return }
        guard let recipe = try? QuickEncodes.settings(settings),
              let directory = Bundle.main.resourceURL?.appendingPathComponent("Experiment", isDirectory: true)
        else { reply(nil, "Check the encode settings."); return }
        let task = VMAFJob()
        encoding = task
        let started = task.start {
            let activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep],
                reason: "Encode local GroovyVideoBench variants")
            defer { ProcessInfo.processInfo.endActivity(activity) }
            let result = Result { () -> (QuickEncodes, [[String:Any]]) in
                let batch = try QuickEncodes()
                let files = try batch.run(master: master, settings: recipe, directory: directory, task: task)
                return (batch, files)
            }
            DispatchQueue.main.async {
                guard self.encoding === task else { reply(nil, "Encoding cancelled."); return }
                self.encoding = nil
                switch result {
                case let .success((batch, files)):
                    guard master.current else { reply(nil, "Reference A changed. Choose it again."); return }
                    self.pending.removeAll()
                    self.decks["b"] = nil
                    self.generated = batch
                    self.variants = batch.files
                    reply(["files":files], nil)
                case let .failure(error):
                    switch error as? VMAFJob.Failure {
                    case .missing: reply(nil, "Install Homebrew FFmpeg, FFprobe and Python 3.")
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

    private func scoreSelected(_ reply: @escaping (Any?, String?) -> Void) {
        guard !isActive, encoding == nil, quality == nil else { reply(nil, "Another analysis is running."); return }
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

    // Used by this window’s File menu only. No path crosses the page bridge.
    var tapeFiles: [String:Pick]? {
        guard !isActive, encoding == nil, quality == nil, !decks.isEmpty else { return nil }
        return decks
    }
    func prepareTape(_ files: [Pick]) -> Bool {
        guard !isActive, encoding == nil, quality == nil, decks.isEmpty, pending.isEmpty, files.allSatisfy({ $0.current })
        else { return false }
        pending = files
        return true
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
        cancelEncode()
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
        cancelEncode()
        generated = nil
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
        case "encode":
            guard data.count == 2 else { reply(nil, "Unavailable"); return }
            encode(data["settings"], reply: reply)
            return
        case "cancelEncode":
            guard data.count == 1 else { reply(nil, "Unavailable"); return }
            cancelEncode()
            reply(true, nil)
            return
        case "vmaf", "cancelVmaf":
            guard data.count == 1 else { reply(nil, "Unavailable"); return }
            if op == "vmaf" { scoreSelected(reply) }
            else { cancelVMAF(); reply(true, nil) }
            return
        case "select":
            guard !isActive, side == "a" || side == "b" else { reply(false,nil); return }
            cancelVMAF()
            cancelEncode()
            decks[side] = nil
            if side == "b" {
                if let index = data["slot"] as? Int {
                    guard variants.indices.contains(index), let pick = variants[index],
                          pick.matches(data),
                          variants.compactMap({ $0 }).filter({ $0.matches(data) }).count == 1
                    else { reply(false,nil); return }
                    if generated?.files.contains(where: { $0.identity == pick.identity }) == false { generated = nil }
                    decks[side] = pick
                    reply(true,nil)
                    return
                }
                // A single generated File follows the normal non-slot B path.
                if pending.isEmpty, let batch = generated, batch.files.count == 1,
                   let only = batch.files.first, only.matches(data), only.current {
                    decks[side] = only
                    reply(true,nil)
                    return
                }
                generated = nil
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
            guard !isActive, encoding == nil, quality == nil else { reply(nil,"Already comparing"); return }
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
