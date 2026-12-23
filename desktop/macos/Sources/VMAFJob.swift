// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
#if VMAF_DEVELOPMENT
import CryptoKit
#endif

// This adapter accepts native file grants only. FrameAlign owns the scoring
// policy and runs its own bounded, local MP4 preflight before calling FFmpeg.
final class VMAFJob: @unchecked Sendable {
    enum Failure: Error {
        case missing, unsupported, cancelled, timeout, invalid
        var message: String {
            switch self {
            case .missing: return "Install the matching Homebrew FrameAlign and FFmpeg filters with VMAF support, FFprobe, Python 3 and the VMAF model."
            case .unsupported: return "VMAF needs a compatible FrameAlign installation and two short, tagged, progressive 1080p SDR MP4s with matching pictures."
            case .cancelled: return "VMAF cancelled."
            case .timeout: return "VMAF timed out."
            case .invalid: return "VMAF could not verify both clips and a complete quality report."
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
        for url in [a,b] {
            guard url.isFileURL, url.pathExtension.lowercased() == "mp4",
                  let info = try? url.resourceValues(forKeys: [.volumeIsLocalKey, .isRegularFileKey, .isSymbolicLinkKey]),
                  info.volumeIsLocal == true, info.isRegularFile == true, info.isSymbolicLink == false else {
                throw Failure.invalid
            }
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
        try invoke([tools.cli.path, "--vmaf", "-o", report.path, a.path, b.path], env, temp)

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
    func invoke(_ command: [String], _ environment: [String], _ temp: URL) throws {
        var actions: posix_spawn_file_actions_t?
        var attrs: posix_spawnattr_t?
        guard posix_spawn_file_actions_init(&actions) == 0 else { throw Failure.invalid }
        defer { posix_spawn_file_actions_destroy(&actions) }
        guard posix_spawnattr_init(&attrs) == 0 else { throw Failure.invalid }
        defer { posix_spawnattr_destroy(&attrs) }
        guard posix_spawnattr_setflags(&attrs, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT)) == 0,
              posix_spawnattr_setpgroup(&attrs, 0) == 0,
              posix_spawn_file_actions_addchdir_np(&actions, temp.path) == 0 else { throw Failure.invalid }
        for fd in [STDIN_FILENO, STDOUT_FILENO, STDERR_FILENO] {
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
        let deadline = DispatchTime.now() + 300
        var timedOut = false
        while true {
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
                guard result > 0, status == 0 else { throw Failure.unsupported }
                return true
            }
            if done { return }
            usleep(50_000)
        }
    }
}
