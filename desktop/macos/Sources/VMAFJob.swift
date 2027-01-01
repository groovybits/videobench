// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation
import Darwin
#if VMAF_DEVELOPMENT
import CryptoKit
#endif

// This adapter accepts native file grants only. The original CLI profile and
// the scaled pair replay both preflight complete movies before scoring.
final class VMAFJob: @unchecked Sendable {
    enum Deck: String, Sendable { case reference = "A", candidate = "B" }

    enum Failure: Error {
        case missing, unsupported, cancelled, timeout, invalid, quickSpace, quickLimit
        case rangeConflict(Deck), cadence(Deck), format(Deck), size(Deck), decode(Deck), profile(Deck), changed(Deck)
        case track(Deck), codec(Deck), pixels(Deck), rotation(Deck)
        case unmatched, model, scoring, space, color(Deck), untagged(Deck)
        var message: String {
            switch self {
            case .missing: return "Install the matching Homebrew FrameAlign and FFmpeg filters with VMAF support, FFprobe, Python 3 and the VMAF model."
            case .format(let side): return "Deck \(side.rawValue) needs a self-contained local MP4, MOV, M4V, QT, MKV, WebM, MXF, NUT, AVI or single-video TS file. The extension must match the container."
            case .size(let side): return "Deck \(side.rawValue) needs a nonempty file up to 256 MiB. Save a shorter clip and select it again."
            case .decode(let side): return "FFmpeg could not decode or prepare deck \(side.rawValue). Check the video stream and file integrity."
            case .track(let side): return "Deck \(side.rawValue) needs exactly one video track. Select a service or extract the required video first."
            case .codec(let side): return "The codec on deck \(side.rawValue) is outside this VMAF profile. Try AVC, HEVC, ProRes, DNx, VP9, AV1, MPEG-2 or FFV1."
            case .pixels(let side): return "Deck \(side.rawValue) needs planar 8, 10 or 12-bit YUV 4:2:0, 4:2:2 or 4:4:4. RGB and alpha need separate preparation."
            case .rangeConflict(let side):
                return "Deck \(side.rawValue) reports both full and limited range. No score was calculated. If you know a Mac camera recording uses limited-range sRGB, load it on A and choose “Prepare Camera Copy from A…” in the File menu. Otherwise verify the original levels first."
            case .cadence(let side): return "Deck \(side.rawValue) exceeds the 60 fps timing limit. Export at 60 fps or lower and check for timestamp bursts."
            case .profile(let side): return "Deck \(side.rawValue) needs progressive pictures from 320×180 to 3840×2160 in either orientation, with even sides, up to 4:1, 60 fps and 4,096 frames. Use automatic sizing for UHD or long clips. Deck trims do not shorten the file."
            case .rotation(let side): return "Deck \(side.rawValue) has an unsupported display transform. Use one fixed right-angle rotation without mirroring, stretching or shifting the picture."
            case .quickSpace: return "Quick encoding needs 336 MiB free on the temporary volume. Free up space and try again."
            case .quickLimit: return "The encoded copies exceed the combined 48 MiB limit. Use a shorter interval, lower bitrate or fewer copies."
            case .space: return "Free space for temporary pictures and both original files. Allow up to 7 GiB plus the two file sizes for high-depth clips."
            case .untagged(let side): return "Deck \(side.rawValue) is missing color tags. Confirm limited-range BT.709 SDR only if you know the source levels."
            case .color(let side): return "Deck \(side.rawValue) needs compatible color tags. Use two BT.709 SDR files or two tagged, limited 10-bit BT.2020 HLG files for a code-value diagnostic. PQ and mixed transfers are unsupported."
            case .changed(let side): return "The file on deck \(side.rawValue) changed while scoring. Wait for it to finish saving and select it again."
            case .unmatched: return "No matching pictures were found. Choose two clips that show the same scene. No VMAF score was calculated."
            case .model: return "The VMAF 3H model is missing or did not verify. Check the Homebrew libvmaf installation."
            case .scoring: return "FFmpeg could not score these files. Check that the clips overlap and that ffmpeg-phalign includes libvmaf."
            case .unsupported: return "FrameAlign could not finish scoring. Try two short, compatible local clips showing the same scene."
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
                case "scaled-format-\(side.rawValue)": return .format(side)
                case "scaled-track-\(side.rawValue)": return .track(side)
                case "scaled-codec-\(side.rawValue)": return .codec(side)
                case "scaled-pixels-\(side.rawValue)": return .pixels(side)
                case "scaled-range-conflict-\(side.rawValue)": return .rangeConflict(side)
                case "scaled-cadence-\(side.rawValue)": return .cadence(side)
                case "scaled-profile-\(side.rawValue)": return .profile(side)
                case "scaled-rotation-\(side.rawValue)": return .rotation(side)
                case "scaled-color-\(side.rawValue)": return .color(side)
                case "scaled-untagged-\(side.rawValue)": return .untagged(side)
                case "scaled-decode-\(side.rawValue)": return .decode(side)
                case "\(name) requires 1-64 progressive frames per input, 1920x1080 YUV420P 8-bit limited-range BT.709 SDR, up to 30 fps, 256 MiB per file maximum.": return .profile(side)
                case "\(name) MP4 decode failed.": return .decode(side)
                case "\(name) must be a regular local .mp4 file.": return .format(side)
                case "\(name) must be nonempty and at most 256 MiB.": return .size(side)
                case "\(name) changed during capture.", "\(name) grew during capture.": return .changed(side)
                default: break
                }
            }
            switch message {
            case "quick-space": return .quickSpace
            case "quick-limit": return .quickLimit
            case "scaled-space": return .space
            case "scaled-invalid": return .invalid
            case "scaled-model": return .model
            case "scaled-scoring": return .scoring
            case "scaled-unmatched", "No usable aligned pairs.": return .unmatched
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
    private var stage = "starting"
    var phase: String { lock.withLock { stage } }

    // The process monitor does this small read off the main thread. Never
    // relay untrusted output, filenames or arbitrary status strings to WebKit.
    private func updatePhase(_ file: URL) {
        let fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { return }
        defer { close(fd) }
        var bytes = [UInt8](repeating: 0, count: 24)
        let count = Darwin.read(fd, &bytes, bytes.count)
        guard count > 0, count < bytes.count,
              let value = String(bytes: bytes.prefix(count), encoding: .ascii),
              ["checking-a", "checking-b", "preparing-a", "preparing-b", "matching",
               "precision-a", "precision-b", "scoring", "verifying"].contains(value) else { return }
        lock.withLock { stage = value }
    }

    private var cancelled = false
    var isCancelled: Bool { lock.withLock { cancelled } }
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

    func score(_ a: URL, _ b: URL, tools: Tools, settings: Data? = nil) throws -> String {
        // The direct CLI recipe has its original MP4-only contract. App jobs
        // always send settings and use the isolated, explicit demuxers.
        let formats = settings == nil ? ["mp4"] : ["mp4","mov","qt","m4v","mkv","webm","mxf","nut","avi","ts"]
        for (side, url) in [(Deck.reference, a), (Deck.candidate, b)] {
            guard url.isFileURL, formats.contains(url.pathExtension.lowercased()) else { throw Failure.format(side) }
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
        if let settings {
            let ffmpeg = try Tools.resolve("opt/ffmpeg/bin/ffmpeg", "ffmpeg")
            guard ffmpeg.deletingLastPathComponent() == tools.probe.deletingLastPathComponent(),
                  let resources = Bundle.main.resourceURL?.resolvingSymlinksInPath(),
                  (1...2048).contains(settings.count) else { throw Failure.invalid }
            let script = resources.appendingPathComponent("Experiment/scaled_vmaf.py")
            guard script.resolvingSymlinksInPath().path == script.path,
                  let info = try? script.resourceValues(forKeys: [.isRegularFileKey, .volumeIsLocalKey]),
                  info.isRegularFile == true, info.volumeIsLocal == true else { throw Failure.missing }
            try settings.write(to: temp.appendingPathComponent("settings.json"), options: .withoutOverwriting)
            let media = ["VB_FFMPEG=" + ffmpeg.path, "VB_FFPROBE=" + tools.probe.path,
                         "VB_PATCHED=" + tools.filter.path, "VB_FRAMEALIGN=" + tools.cli.path,
                         "VB_MODEL=" + tools.model.path]
            try invoke([tools.python.path, "-IB", script.path, a.path, b.path], env + media,
                       temp, diagnose: true, timeoutSeconds: 1200, phaseFile: temp.appendingPathComponent("phase"))
            lock.withLock { stage = "verifying" }
        } else {
            try invoke([tools.cli.path, "--vmaf", "-o", report.path, a.path, b.path], env, temp, diagnose: true)
        }

        let fd = open(report.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw Failure.invalid }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var stat = Darwin.stat()
        let limit = 16 * 1024 * 1024
        guard fstat(fd, &stat) == 0, stat.st_mode & S_IFMT == S_IFREG,
              stat.st_size > 0, stat.st_size <= limit,
              let bytes = try handle.read(upToCount: limit + 1), bytes.count == stat.st_size
        else { throw Failure.invalid }
        return try Self.checkedReport(bytes)
    }

    // Generated from TEST_TAPES in tools/scaled_vmaf.py. Only the exact
    // ordered files and verified presentation clocks permit two-index rows.
    private static let testTapeDigests: [String: [String]] = [
        "audiosides": ["cd3674a7952f0b27701dfb01a181752a13b40ef61d448cc3b3428f1eb16941b8", "beea219802c468bdcf0a6d0d6bb369e3ac32320f884d798e27db62e5957bb998"],
        "avocets": ["d24cf8acd347c65aaec2ef60da823dd97be0963cdc221097bb3cf9d3097a82b7", "de34e4794d26b77289c3bc03c2761b667c53d435d4f7c83c7ee49c3a24c6cb01"],
        "beacon": ["3e434a71a2634255688d9acee69511c8581ba9572e26e8c464bd9a7aeeb540fa", "c61863fca0c3a8aeaa037fd37ebfdbc7b2dc8022c83ccdf58dbe704dc04395c6"],
        "chroma": ["f3d061489ad9e58fb58a1c0969161f9d8c78b34d483b5d6ec605af1b9f4d71b0", "4b14d2c3af1f2a11756b115a94ac3fe2f6b9b00aa6579cd137d63086c226b782"],
        "crawl": ["f5489044fe0cbc72a4692876f79ecbb18120c542aa6478c523bb75dfcaf1eea8", "a425a443048c8c65e638c75087d26371581fc799b3ec93347fffdfbddedb3354"],
        "cutburst": ["58d460efadcbad68b5f3dbf28e00a33868d445cae557531713a4f68a330d2179", "9ef0d5a4c4f66e256f40f89da1253888c7f298271ace44831f2cf46de60176a7"],
        "dipblack": ["915d3a62769f71660a10750dc5deb8bfc2b50feb7af0a510a8c832599418cf3f", "d0e9f7e5de946f67eab4988ccc94ab598b851d28c9a6f66d504ce872b2eeaa48"],
        "dissolve": ["760c81e82ded1d23dfd61161b7888e44734e8aa8bbd49cea2837ca55c5b796e6", "0861f56ff99e4dcaf58cbdfeee76c6659493341e0037a3082a65060a7025594d"],
        "dropout": ["4e3a2ff1e17c6e32973616430892f42961329ea08774bcfd1066722c1ae57b82", "34bafa0a8fa583205751eebf55ab8d0e9cde3f2182c4d9fbc039ac8b546bbfff"],
        "finegrid": ["666ae54828fe5b16a65ab0b3d15910002780eeb7e36d0c259c9e3edba92a4f6c", "050a2c4b0d998d3e69a38aa21b628811c8522ddf6c69640092a6b58f4d0c9baa"],
        "hardcuts": ["1a544f73ed63b4fd4f77d26d015eae193a276464c25c2d2df77e206753b08e50", "57d0bc6a3cec424b564fa577bcbea53ee9ed72196ae5624a3b45b7dd1cccaded"],
        "highlights": ["b531969349d1852c0b915f1f36d604768b92afedf6efb6a1631bfdfa1f79d313", "fb617497a66c2e62187e9e8278140dbc74abf90a8c4457637a95e4a43316c8a2"],
        "lanterns": ["524c87e493febde014e4fd05cebeef4b501965649c9c36221fef8a7175101431", "ccaf62b41761a621558e310b4f1f04c4e7ab3fffb282aa6976e2dbb1583ee59e"],
        "letterbox": ["912155ec7e92efa45d22d0091318b5f1c8dcbe507a75b2f8e32ce174828f5527", "db89d82a24b0f91b0e58c6403fb48c975ccaad79684c26c0fbaccbaf6503fdd7"],
        "levelstep": ["a0f8b369713573a7ebc0760190aa14a32a0ca667ecc4a31a5736e05a8be04576", "5d34d4fd2c4e116b73ac4b8e089a095cfdb3af7a59668ef211899a1f2143e382"],
        "lineart": ["2b3bd046e4ca4b2381aa9cb76cacfec64a2bf32c71a938a3bd3e8a0fd62ebc28", "56ff2893c195e57a4ae81c0d80ccdba22849fa50921baf53a15505010087f313"],
        "nightdrive": ["d57251a4e1b8cdc6f6dcb561b79500f9f8ebb2461d02ad95c2c1346c27c4f04b", "c383e0de18df27596418c76d1bc6e6dd4e1f712fa414a09c27a61ba80c8c697f"],
        "pan": ["b8b7b6ab8a5a47bb2a91e2cb1cd4295624a02ac691fb2e06d46c1eb206e58d23", "be5432aea8ed886843e9802c44450fe97c14f171c08e57bb7d2e3c4d8f6db2bc"],
        "pillar": ["1a4a9218b73efc9bed555f5f957eabfa0f04ee105bd57031aa483f762eb0dbba", "e9bd38fc2f917c3628a3788fffdc28d8c74bead0986493bfb6efaa255c19c3cc"],
        "pulse": ["0d363d891b2aa7edc8935b0e03f238a324f6d75994ca9e62b001aa4f6d631511", "0e242c02362a7dcf1b91c8333a591d490b6a8ba4193c6dd824441be26b051bc8"],
        "river": ["b2fb843b013486e1dbb2e64d951969e51198133a144cba846dbae3ec93cf9f7f", "2924af729be201438d9c8ce17a3660313eebb6807417dc1ecf1dd8df8879df72"],
        "shadows": ["042716513fdf228db547a9b6ac1592b3f371e68ff7d8b6f22414790dffc02e69", "5d3632cfc205c0082c142f743e36c203894553d23254a35df13fc3c1e0406873"],
        "spotlight": ["ddb960d01470f80d73ac7eee03830637910cb8dcc8eb1f1d1a5bd40324ed632c", "edf1485797993ababd4e172bf3286c7769e3378bfc1c00f3336499c36f70b5dd"],
    ]

    static func checkedReport(_ data: Data) throws -> String {
        struct Report: Decodable {
            struct Map: Decodable {
                let reference_count, candidate_count: Int
                let pairs: [[Int]]
                let testTape: String?
                let times_us: [[Int]]?
            }
            struct Frame: Decodable { let frameNum: Int; let metrics: [String: Double] }
            struct Working: Decodable {
                let target: [Int]
                let sources: [[Int]]
                let rotation: [Int]?
                let assumed709: [Bool]
                let kernel: String
                let scoring_format, diagnostic, signal: String?
            }
            let engine: String?
            let working: Working?
            let alignment: Map
            let frames: [Frame]
            let models: [String: String]
            let vmaf_alias: String
            let source_sha256: [String]
        }
        let report = try JSONDecoder().decode(Report.self, from: data)
        let map = report.alignment
        let counts = [map.reference_count, map.candidate_count]
        if let plan = report.working {
            guard plan.sources.count == 2, plan.assumed709.count == 2,
                  counts.allSatisfy({ (1...4096).contains($0) }) else { throw Failure.invalid }
            if plan.kernel == "identity" {
                // A direct score uses tagged SDR originals without a scale
                // or rotation. HLG reports carry a diagnostic field.
                guard report.engine == "videobench-mac-vmaf/2", plan.target == [1920,1080],
                      plan.sources == [plan.target,plan.target], plan.rotation == [0,0],
                      counts.allSatisfy({ $0 <= 64 }), plan.assumed709 == [false,false],
                      plan.diagnostic == nil, (plan.signal ?? "bt709") == "bt709",
                      plan.scoring_format == "yuv420p" else { throw Failure.invalid }
            } else if !["bilinear", "bicubic", "lanczos"].contains(plan.kernel) {
                throw Failure.invalid
            }
            if let degrees = plan.rotation {
                guard degrees.count == 2, degrees.allSatisfy({ [0, 90, 180, 270].contains($0) })
                else { throw Failure.invalid }
            }
            for (k, source) in plan.sources.enumerated() {
                for (index, size) in [source, plan.target].enumerated() {
                    guard size.count == 2,
                          (320...(index == 0 ? 3840 : 1920)).contains(max(size[0],size[1])),
                          (180...(index == 0 ? 2160 : 1080)).contains(min(size[0],size[1])),
                          size.allSatisfy({ $0.isMultiple(of: 2) }),
                          size[0]*size[1]*counts[k] <= (index == 0 ? 4096*3840*2160 : 943_718_400),
                          max(size[0],size[1]) <= 4*min(size[0],size[1]) else { throw Failure.invalid }
                }
            }
        } else {
            guard counts.allSatisfy({ (1...64).contains($0) }) else { throw Failure.invalid }
        }
        let required = ["neg", "legacy", "v1", "psnr_y", "psnr_cb", "psnr_cr", "float_ssim",
                        "cambi", "cambi_source", "cambi_full_reference"]
        guard report.models == ["neg":"vmaf_v0.6.1neg", "legacy":"vmaf_v0.6.1", "v1":"vmaf_v1.0.16_3d0h"],
              report.vmaf_alias == "neg", report.source_sha256.count == 2,
              report.source_sha256.allSatisfy({ $0.utf8.count == 64 && $0.allSatisfy(\.isHexDigit) }),
              (1...min(map.reference_count, map.candidate_count)).contains(report.frames.count),
              map.pairs.count == report.frames.count,
              let json = String(data: data, encoding: .utf8) else { throw Failure.invalid }
        let step: Int
        if let kind = map.testTape {
            step = kind == "pan" ? 3 : 1
            guard report.engine == "videobench-mac-vmaf/2", report.working != nil,
                  testTapeDigests[kind] == report.source_sha256, counts == [120, 120],
                  map.pairs.count == 120 / step, let clocks = map.times_us, clocks.count == 2
            else { throw Failure.invalid }
            for clock in clocks {
                guard clock.count == 120 else { throw Failure.invalid }
                for (i, value) in clock.enumerated() {
                    let expected = (i * 1_000_000 + 15) / 30
                    guard ((expected - 1)...(expected + 1)).contains(value) else { throw Failure.invalid }
                }
            }
        } else {
            step = 0
        }
        var previous = [-1, -1]
        for (i, frame) in report.frames.enumerated() {
            let p = map.pairs[i]
            let valid = step == 0 ? p.count == 3 && (0...64).contains(p[2]) : p == [i * step, i * step]
            guard valid, p[0] > previous[0], p[1] > previous[1],
                  p[0] < map.reference_count, p[1] < map.candidate_count,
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
    func invoke(_ command: [String], _ environment: [String], _ temp: URL, diagnose: Bool = false,
                timeoutSeconds: Int = 300, phaseFile: URL? = nil,
                standardInput: FileHandle? = nil, finishDeadline: (() -> DispatchTime?)? = nil) throws {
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
            if fd == STDIN_FILENO, let standardInput {
                guard posix_spawn_file_actions_adddup2(&actions, standardInput.fileDescriptor, fd) == 0
                    else { throw Failure.invalid }
                continue
            }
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
        let deadline = DispatchTime.now() + .seconds(timeoutSeconds)
        var timedOut = false
        var nextPhase = DispatchTime.now()
        while true {
            if let phaseFile, DispatchTime.now() >= nextPhase {
                updatePhase(phaseFile)
                nextPhase = .now() + .milliseconds(250)
            }
            drain()
            let done = try lock.withLock {
                var status: Int32 = 0
                let result = waitpid(group, &status, WNOHANG)
                if result < 0 && errno == EINTR { return false }
                if result == 0 {
                    if !timedOut {
                        // A delivery writer may ask to stop immediately after a file size check.
                        // Sample the clock after that callback, otherwise its "now" is always ahead.
                        let stopAt = min(deadline, finishDeadline?() ?? deadline)
                        if DispatchTime.now() >= stopAt {
                            timedOut = true
                            kill(-group, SIGKILL)
                        }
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
