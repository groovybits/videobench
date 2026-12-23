// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
#if VMAF_DEVELOPMENT
import CryptoKit
#endif

// This adapter accepts native file grants only. FrameAlign owns the scoring
// policy and runs its own bounded, local MP4 preflight before calling FFmpeg.
final class VMAFJob: @unchecked Sendable {
    enum Deck: String, Sendable { case reference = "A", candidate = "B" }

    enum Failure: Error {
        case missing, unsupported, cancelled, timeout, invalid
        case format(Deck), size(Deck), decode(Deck), profile(Deck), changed(Deck)
        case unmatched, model, scoring
        var message: String {
            switch self {
            case .missing: return "Install the matching Homebrew FrameAlign and FFmpeg filters with VMAF support, FFprobe, Python 3 and the VMAF model."
            case .format(.reference): return "Deck A needs a local MP4 for VMAF. Encoding to B leaves A unchanged. Export the original as a compatible MP4 and select it again."
            case .format(.candidate): return "Deck B needs a local MP4 for VMAF. Choose a compatible MP4 copy or use Encode to B."
            case .size(let side): return "Deck \(side.rawValue) needs a nonempty MP4 up to 256 MiB. Save a shorter clip and select it again."
            case .decode(let side): return "Could not decode the MP4 on deck \(side.rawValue). Try a self-contained 1080p H.264 MP4."
            case .profile(let side): return "Deck \(side.rawValue) is outside this VMAF profile. Use 1–64 progressive 1920×1080 frames, up to 30 fps, tagged limited-range BT.709 SDR, 8-bit 4:2:0. Preview trims do not shorten the file."
            case .changed(let side): return "The file on deck \(side.rawValue) changed while scoring. Wait for it to finish saving and select it again."
            case .unmatched: return "No matching pictures were found. Choose two clips that show the same scene. No VMAF score was calculated."
            case .model: return "The VMAF 3H model is missing or did not verify. Check the Homebrew libvmaf installation."
            case .scoring: return "FFmpeg could not score these files. Check that the clips overlap and that ffmpeg-phalign includes libvmaf."
            case .unsupported: return "FrameAlign could not finish scoring. Try two short, compatible MP4 clips showing the same scene."
            case .cancelled: return "VMAF cancelled."
            case .timeout: return "VMAF timed out."
            case .invalid: return "VMAF could not verify both clips and a complete quality report."
            }
        }

        // Recognize complete FrameAlign diagnostics only. Paths, Python errors
        // and other untrusted text must never cross the WebKit bridge.
        static func fromCLI(_ data: Data, exitCode: Int32) -> Failure {
            guard data.count <= 512, let text = String(data: data, encoding: .utf8),
                  text.hasPrefix("framealign: "), text.hasSuffix("\n") else { return .unsupported }
            let message = String(text.dropFirst("framealign: ".count).dropLast())
            if exitCode == 2 && message == "No usable aligned pairs. No VMAF report written." { return .unmatched }
            guard exitCode == 1 else { return .unsupported }
            for (name, side) in [("reference", Deck.reference), ("candidate", Deck.candidate)] {
                switch message {
                case "\(name) requires 1-64 progressive frames per input, 1920x1080 YUV420P 8-bit limited-range BT.709 SDR, up to 30 fps, 256 MiB per file maximum.": return .profile(side)
                case "\(name) MP4 decode failed.": return .decode(side)
                case "\(name) must be a regular local .mp4 file.": return .format(side)
                case "\(name) must be nonempty and at most 256 MiB.": return .size(side)
                case "\(name) changed during capture.", "\(name) grew during capture.": return .changed(side)
                default: break
                }
            }
            switch message {
            case "No usable aligned pairs.": return .unmatched
            case "VMAF comparison timed out.": return .timeout
            case "VMAF comparison interrupted.": return .cancelled
            case "Set FRAMEALIGN_VMAF_MODEL to vmaf_v1.0.16_3d0h.json.",
                 "Incorrect VMAF 1.0.16 3H model SHA-256.": return .model
            case "Missing ffprobe. Check FRAMEALIGN_FFPROBE or PATH.",
                 "Missing ffmpeg-phalign. Check FRAMEALIGN_PATCHED or PATH.": return .missing
            case "Scoring failed. Check ffmpeg-phalign, libvmaf and matching content.": return .scoring
            case "Missing or oversized VMAF report. Check matching content.",
                 "Missing or ambiguous framealign summary.", "Decoded counts differ from probe.",
                 "Malformed FFmpeg progress.", "Incomplete alignment or VMAF output.",
                 "Invalid or unordered frame mapping.", "Invalid per-frame metrics.": return .invalid
            default: return .unsupported
            }
        }
    }

    private let lock = NSLock()
    private var cancelled = false
    private var group: pid_t = 0
    private static let queue = DispatchQueue(label: "net.ensomnia.videobench.vmaf", qos: .userInitiated)

    // All windows share one slot. Never queue a second request behind one
    // that still owns its process group or temporary files.
    private static let slot = DispatchSemaphore(value: 1)
    func start(_ work: @escaping () -> Void) -> Bool {
        guard Self.slot.wait(timeout: .now()) == .success else { return false }
        Self.queue.async {
            defer { Self.slot.signal() }
            work()
        }
        return true
    }
    static func drainOnQuit() {
        // Called after every bridge has cancelled. Allow cleanup on last close.
        if slot.wait(timeout: .now() + 2) == .success { slot.signal() }
    }
    func cancel() {
        lock.withLock {
            cancelled = true
            if group > 0 { kill(-group, SIGKILL) }
        }
    }

    struct Tools {
        let cli, probe, filter, python, model: URL
        static func resolve(_ relative: String, _ formula: String, executable: Bool = true) throws -> URL {
            #if arch(arm64)
            let brew = "/opt/homebrew"
            #else
            let brew = "/usr/local"
            #endif
            let url = URL(fileURLWithPath: brew + "/" + relative).resolvingSymlinksInPath()
            let parts = url.pathComponents
            let cellar = URL(fileURLWithPath: brew + "/Cellar").pathComponents
            guard parts.starts(with: cellar), parts.count > cellar.count + 2,
                  parts[cellar.count] == formula ||
                    (formula == "python" && parts[cellar.count].hasPrefix("python@3.")),
                  let info = try? url.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
                  info.isRegularFile == true, info.volumeIsLocal == true,
                  !executable || FileManager.default.isExecutableFile(atPath: url.path) else {
                throw Failure.missing
            }
            return url
        }
        static func installed() throws -> Tools {
            #if VMAF_DEVELOPMENT
            // An explicitly separate development bundle can carry just the
            // pinned CLI. Never fall back to PATH or a page-provided command.
            let bundle = Bundle.main
            let cli = bundle.bundleURL.appendingPathComponent("Contents/Helpers/framealign")
            guard bundle.bundleIdentifier == "net.ensomnia.videobench.desktop.preview.vmaf",
                  let expected = bundle.object(forInfoDictionaryKey: "VideoBenchDevelopmentHelperSHA256") as? String,
                  cli.resolvingSymlinksInPath().path == cli.path,
                  let info = try? cli.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .volumeIsLocalKey]),
                  info.isRegularFile == true, info.volumeIsLocal == true, let bytes = info.fileSize,
                  (1...32 * 1024 * 1024).contains(bytes), FileManager.default.isExecutableFile(atPath: cli.path),
                  let helper = try? Data(contentsOf: cli, options: .mappedIfSafe),
                  SHA256.hash(data: helper).map({ String(format: "%02x", $0) }).joined() == expected
            else { throw Failure.missing }
            #else
            let cli = try resolve("opt/framealign/bin/framealign", "framealign")
            #endif
            return try Tools(cli: cli,
                             probe: resolve("opt/ffmpeg/bin/ffprobe", "ffmpeg"),
                             filter: resolve("opt/ffmpeg-phalign/bin/ffmpeg-phalign", "ffmpeg-phalign"),
                             python: resolve("bin/python3", "python"),
                             model: resolve("opt/libvmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json",
                                            "libvmaf", executable: false))
        }
    }

    func score(_ a: URL, _ b: URL, tools: Tools) throws -> String {
        for (side, url) in [(Deck.reference, a), (Deck.candidate, b)] {
            guard url.isFileURL, url.pathExtension.lowercased() == "mp4" else { throw Failure.format(side) }
            guard let info = try? url.resourceValues(forKeys: [.volumeIsLocalKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
                  info.volumeIsLocal == true, info.isRegularFile == true, info.isSymbolicLink == false else {
                throw Failure.invalid
            }
            guard let size = info.fileSize, (1...256 * 1024 * 1024).contains(size) else { throw Failure.size(side) }
        }
        let fm = FileManager.default
        let temp = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: temp, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: temp) }
        // Only an approved Python interpreter can be found by name. Other
        // binaries and the model are selected by their absolute keg paths.
        try fm.createSymbolicLink(at: temp.appendingPathComponent("python3"), withDestinationURL: tools.python)
        let report = temp.appendingPathComponent("quality.json")
        let env = ["PATH=" + temp.path, "TMPDIR=" + temp.path, "HOME=" + temp.path, "LC_ALL=C",
                   "FRAMEALIGN_FFPROBE=" + tools.probe.path, "FRAMEALIGN_PATCHED=" + tools.filter.path,
                   "FRAMEALIGN_VMAF_MODEL=" + tools.model.path]
        try invoke([tools.cli.path, "--vmaf", "-o", report.path, a.path, b.path], env, temp, diagnose: true)

        let fd = open(report.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.invalid }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var stat = Darwin.stat()
        let limit = 4 * 1024 * 1024
        guard fstat(fd, &stat) == 0, stat.st_mode & S_IFMT == S_IFREG,
              stat.st_size > 0, stat.st_size <= limit,
              let bytes = try handle.read(upToCount: limit + 1), bytes.count == stat.st_size
        else { throw Failure.invalid }
        return try Self.checkedReport(bytes)
    }

    static func checkedReport(_ data: Data) throws -> String {
        struct Report: Decodable {
            struct Map: Decodable { let reference_count, candidate_count: Int; let pairs: [[Int]] }
            struct Frame: Decodable { let frameNum: Int; let metrics: [String: Double] }
            let alignment: Map
            let frames: [Frame]
            let models: [String: String]
            let vmaf_alias: String
            let source_sha256: [String]
        }
        let report = try JSONDecoder().decode(Report.self, from: data)
        let map = report.alignment
        let required = ["neg", "legacy", "v1", "psnr_y", "psnr_cb", "psnr_cr", "float_ssim",
                        "cambi", "cambi_source", "cambi_full_reference"]
        guard report.models == ["neg":"vmaf_v0.6.1neg", "legacy":"vmaf_v0.6.1", "v1":"vmaf_v1.0.16_3d0h"],
              report.vmaf_alias == "neg", report.source_sha256.count == 2,
              report.source_sha256.allSatisfy({ $0.utf8.count == 64 && $0.allSatisfy(\.isHexDigit) }),
              (1...64).contains(map.reference_count), (1...64).contains(map.candidate_count),
              (1...min(map.reference_count, map.candidate_count)).contains(report.frames.count),
              map.pairs.count == report.frames.count,
              let json = String(data: data, encoding: .utf8) else { throw Failure.invalid }
        var previous = [-1, -1]
        for (i, frame) in report.frames.enumerated() {
            let p = map.pairs[i]
            guard p.count == 3, p[0] > previous[0], p[1] > previous[1],
                  p[0] < map.reference_count, p[1] < map.candidate_count, (0...64).contains(p[2]),
                  frame.frameNum == i, let neg = frame.metrics["neg"], frame.metrics["vmaf"] == neg,
                  required.allSatisfy({ frame.metrics[$0]?.isFinite == true }) else { throw Failure.invalid }
            previous = p
        }
        return json
    }

    // Start a separate process group. Cancelling only the Rust process would
    // leave its Python or FFmpeg child running. Reap and clear under one lock
    // so a later cancellation can never target a recycled PID.
    // Also used for the bundled quick-encode script, under the same slot.
    func invoke(_ command: [String], _ environment: [String], _ temp: URL, diagnose: Bool = false) throws {
        var actions: posix_spawn_file_actions_t?
        var attrs: posix_spawnattr_t?
        guard posix_spawn_file_actions_init(&actions) == 0 else { throw Failure.invalid }
        defer { posix_spawn_file_actions_destroy(&actions) }
        guard posix_spawnattr_init(&attrs) == 0 else { throw Failure.invalid }
        defer { posix_spawnattr_destroy(&attrs) }
        guard posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawnattr_setpgroup(&attrs, 0) == 0,
              posix_spawn_file_actions_addchdir_np(&actions, temp.path) == 0 else { throw Failure.invalid }
        let errors = diagnose ? Pipe() : nil
        if let errors {
            guard fcntl(errors.fileHandleForReading.fileDescriptor, F_SETFL, O_NONBLOCK) == 0,
                  posix_spawn_file_actions_adddup2(&actions, errors.fileHandleForWriting.fileDescriptor,
                                                   STDERR_FILENO) == 0 else { throw Failure.invalid }
        }
        for fd in [STDIN_FILENO, STDOUT_FILENO, STDERR_FILENO] where fd != STDERR_FILENO || !diagnose {
            guard posix_spawn_file_actions_addopen(&actions, fd, "/dev/null", O_RDWR, 0) == 0
                else { throw Failure.invalid }
        }
        var argv = command.map { strdup($0) } + [nil]
        var envp = environment.map { strdup($0) } + [nil]
        defer { for p in argv + envp { free(p) } }
        guard !argv.dropLast().contains(nil), !envp.dropLast().contains(nil) else { throw Failure.invalid }
        try lock.withLock {
            if cancelled { throw Failure.cancelled }
            var pid: pid_t = 0
            guard posix_spawn(&pid, command[0], &actions, &attrs, &argv, &envp) == 0 else { throw Failure.missing }
            group = pid
        }
        errors?.fileHandleForWriting.closeFile()
        // Drain without waiting on the child or a descendant that kept a pipe open.
        // Keep one byte beyond the limit so oversized messages cannot match.
        var diagnostic = Data()
        func drain() {
            guard let errors else { return }
            var bytes = [UInt8](repeating: 0, count: 8192)
            let count = Darwin.read(errors.fileHandleForReading.fileDescriptor, &bytes, bytes.count)
            if count > 0 { diagnostic.append(contentsOf: bytes.prefix(min(count, 513 - diagnostic.count))) }
        }
        let deadline = DispatchTime.now() + 300
        var timedOut = false
        while true {
            drain()
            let done = try lock.withLock {
                var status: Int32 = 0
                let result = waitpid(group, &status, WNOHANG)
                if result < 0 && errno == EINTR { return false }
                if result == 0 {
                    if !timedOut && DispatchTime.now() >= deadline {
                        timedOut = true
                        kill(-group, SIGKILL)
                    }
                    return false
                }
                group = 0
                if cancelled { throw Failure.cancelled }
                if timedOut { throw Failure.timeout }
                guard result > 0, status & 0x7f == 0 else { throw Failure.unsupported }
                if status != 0 {
                    drain()
                    throw Failure.fromCLI(diagnostic, exitCode: (status >> 8) & 0xff)
                }
                return true
            }
            if done { return }
            usleep(50_000)
        }
    }
}
