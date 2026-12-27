// SPDX-License-Identifier: LGPL-2.1-or-later
import AppKit
import UniformTypeIdentifiers

private struct ExperimentError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// Only the native picker supplies paths. The settings remain data, passed to
// the same strict validator used on the command line.
struct ExperimentJob: Sendable {
    let directory: URL
    let movies: [URL]
    let output: URL
    let settings: String
    var previous: SavedExperiment? = nil

    static func readSettings(_ url: URL) throws -> String {
        guard try regularLocalFile(url) else {
            throw ExperimentError("Choose a regular local JSON file.")
        }
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        guard let data = try handle.read(upToCount: 8193), data.count <= 8192,
              let text = String(data: data, encoding: .utf8) else {
            throw ExperimentError("Use a nonempty UTF-8 settings file up to 8 KiB.")
        }
        return text
    }

    fileprivate static func regularLocalFile(_ url: URL) throws -> Bool {
        guard url.isFileURL else { return false }
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .volumeIsLocalKey])
        return info.isRegularFile == true && info.isSymbolicLink != true && info.volumeIsLocal == true
    }

    struct SavedExperiment: Sendable {
        let folderName: String
        let settings: String
        let sourceCount: Int
        fileprivate let snapshot: Data

        init(folder: URL) throws {
            guard folder.isFileURL else { throw ExperimentError("Choose a local run folder.") }
            let meta = try folder.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .volumeIsLocalKey])
            let file = folder.appendingPathComponent("results.json")
            guard meta.isDirectory == true, meta.isSymbolicLink != true, meta.volumeIsLocal == true,
                  (try? ExperimentJob.regularLocalFile(file)) == true else {
                throw ExperimentError("Choose a completed local run folder containing results.json.")
            }
            let handle = try FileHandle(forReadingFrom: file)
            defer { try? handle.close() }
            let limit = 1024 * 1024
            guard let data = try handle.read(upToCount: limit + 1), data.count <= limit,
                  let report = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  report["schema"] as? String == "videobench.results.v1",
                  let rows = report["results"] as? [[String: Any]], (1...72).contains(rows.count),
                  let recipe = report["settings"] as? [String: Any],
                  let variants = recipe["variants"] as? [[String: Any]], (1...6).contains(variants.count),
                  rows.count.isMultiple(of: variants.count), (1...12).contains(rows.count / variants.count)
            else { throw ExperimentError("Choose a complete experiment with compatible settings.") }
            self.folderName = folder.lastPathComponent
            self.settings = String(decoding: try JSONSerialization.data(withJSONObject: recipe), as: UTF8.self)
            self.sourceCount = rows.count / variants.count
            // The shared CLI validates the entire report, master digests and settings before encoding.
            // Snapshot exactly what the user opened, without following any path in that report.
            self.snapshot = data
        }
    }

    private struct Results: Decodable {
        struct Row: Decodable {
            let matched_count: Int
            let warnings: String
        }
        struct Comparison: Decodable {
            struct Change: Decodable { let status: String }
            let changes: [Change]
        }
        let schema: String
        let results: [Row]
        let comparison: Comparison?
    }

    func run() throws -> String {
        let fm = FileManager.default
        guard (1...12).contains(movies.count), Set(movies).count == movies.count else {
            throw ExperimentError("Choose 1–12 different movies.")
        }
        for movie in movies {
            guard ["mp4", "mov"].contains(movie.pathExtension.lowercased()),
                  try Self.regularLocalFile(movie) else {
                throw ExperimentError("Use trusted, self-contained local MP4 or MOV files.")
            }
        }
        guard output.isFileURL, !fm.fileExists(atPath: output.path),
              try output.deletingLastPathComponent().resourceValues(forKeys: [.volumeIsLocalKey]).volumeIsLocal == true else {
            throw ExperimentError("Choose a new folder name on a local disk.")
        }
        guard (1...8192).contains(settings.utf8.count) else {
            throw ExperimentError("Use 1–8,192 bytes of JSON settings.")
        }
        let script = directory.appendingPathComponent("framealign-lab")
        guard try Self.regularLocalFile(script),
              try Self.regularLocalFile(directory.appendingPathComponent("encode-variants.py")) else {
            throw ExperimentError("The bundled experiment tools are missing.")
        }
        let paths = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
        let home = fm.homeDirectoryForCurrentUser.path
        func tool(_ name: String) throws -> String {
            let roots = name == "framealign" ? paths + [home + "/bin"] : paths
            for path in roots {
                let candidate = path + "/" + name
                if fm.isExecutableFile(atPath: candidate) { return candidate }
            }
            throw ExperimentError("Missing \(name). Install Python 3, FrameAlign and FFmpeg with FFprobe before running.")
        }
        let python = try tool("python3")
        let matcher = try tool("framealign")
        _ = try tool("ffmpeg")
        _ = try tool("ffprobe")

        let temp = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: temp, withIntermediateDirectories: false,
                               attributes: [.posixPermissions: 0o700])
        defer { try? fm.removeItem(at: temp) }
        let config = temp.appendingPathComponent("settings.json")
        try Data(settings.utf8).write(to: config, options: .withoutOverwriting)
        let process = Process()
        process.executableURL = URL(fileURLWithPath: python)
        var args = ["-I", "-B", script.path, "--config", config.path, "--out", output.path,
                    "--framealign", matcher]
        if let previous {
            let baseline = temp.appendingPathComponent("previous", isDirectory: true)
            try fm.createDirectory(at: baseline, withIntermediateDirectories: false)
            try previous.snapshot.write(to: baseline.appendingPathComponent("results.json"), options: .withoutOverwriting)
            args += ["--from-run", baseline.path]
        }
        process.arguments = args + ["--"] + movies.map(\.path)
        process.environment = ["PATH": paths.joined(separator: ":"), "HOME": home, "TMPDIR": temp.path]
        process.currentDirectoryURL = temp
        process.standardInput = FileHandle.nullDevice
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        try process.run()
        // Drain the pipe before waiting. Keep just the tail for diagnosis.
        var log = Data()
        while let chunk = try pipe.fileHandleForReading.read(upToCount: 4096), !chunk.isEmpty {
            log.append(chunk)
            if log.count > 4096 { log.removeFirst(log.count - 4096) }
        }
        process.waitUntilExit()
        guard process.terminationReason == .exit, process.terminationStatus == 0 else {
            let message = String(decoding: log, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            throw ExperimentError(message.isEmpty ? "Experiment stopped (exit \(process.terminationStatus))." :
                String(message.suffix(800)))
        }
        let json = output.appendingPathComponent("results.json")
        guard try Self.regularLocalFile(json), try Self.regularLocalFile(output.appendingPathComponent("results.csv")) else {
            throw ExperimentError("The run did not produce both reports.")
        }
        let report = try JSONDecoder().decode(Results.self, from: Data(contentsOf: json))
        guard report.schema == "videobench.results.v1", (1...72).contains(report.results.count) else {
            throw ExperimentError("Unexpected experiment results.")
        }
        var comparison = ""
        if previous != nil {
            guard let changes = report.comparison?.changes, changes.count == report.results.count,
                  try Self.regularLocalFile(output.appendingPathComponent("comparison.csv")) else {
                throw ExperimentError("The run did not produce the saved comparison.")
            }
            let comparable = changes.filter { $0.status == "SAME_POPULATION" }.count
            comparison = "\n\nLuma and chroma changes available for \(comparable) of \(changes.count) encodes. See comparison.csv."
        }
        let warnings = report.results.filter { !$0.warnings.isEmpty }.count
        let pairs = report.results.reduce(0) { $0 + $1.matched_count }
        return "Encodes · \(report.results.count)     Warnings · \(warnings)\n\(pairs) accepted pairs.\n\nCheck results.csv for coverage and timing. Pair counts alone cannot establish accuracy." + comparison
    }
}

// Keep the source grant alive while an experiment runs, even if a new
// recording replaces the reference on the bench.
protocol ExperimentInput { var url: URL { get } }

@MainActor
final class ExperimentController {
    private var busy = false

    func start(window: NSWindow, reference: (any ExperimentInput)? = nil, repeating: Bool = false) {
        guard !busy, window.attachedSheet == nil else { NSSound.beep(); return }
        busy = true
        Task {
            defer {
                withExtendedLifetime(reference) {}
                busy = false
            }
            do { try await configure(window, reference: reference?.url, repeating: repeating) }
            catch {
                let alert = NSAlert()
                alert.alertStyle = .warning
                alert.messageText = "Experiment could not finish"
                alert.informativeText = error.localizedDescription
                _ = await alert.beginSheetModal(for: window)
            }
        }
    }

    private func configure(_ window: NSWindow, reference: URL?, repeating: Bool) async throws {
        guard let resources = Bundle.main.resourceURL else { throw ExperimentError("Missing app resources.") }
        let directory = resources.appendingPathComponent("Experiment", isDirectory: true)
        var previous: ExperimentJob.SavedExperiment?
        if repeating {
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.resolvesAliases = false
            panel.message = "Choose the saved experiment folder containing results.json."
            panel.prompt = "Select Experiment"
            guard await panel.beginSheetModal(for: window) == .OK, let folder = panel.url else { return }
            previous = try ExperimentJob.SavedExperiment(folder: folder)
        }
        let inputs: [URL]
        let useReference = (previous?.sourceCount ?? 1) == 1 ? reference : nil
        if let reference = useReference {
            inputs = [reference]
        } else {
            let movies = NSOpenPanel()
            movies.allowedContentTypes = [.mpeg4Movie, .quickTimeMovie]
            movies.allowsMultipleSelection = previous?.sourceCount != 1
            movies.canChooseDirectories = false
            movies.message = previous.map { "Select the same \($0.sourceCount) master file(s) in the original order. Each file will be checked by content." }
                ?? "Choose 1–12 trusted local MP4 or MOV files. Only self-contained movies are supported."
            guard await movies.beginSheetModal(for: window) == .OK else { return }
            inputs = movies.urls
            guard (1...12).contains(inputs.count) else { throw ExperimentError("Choose 1–12 different movies.") }
        }
        if let previous, inputs.count != previous.sourceCount {
            throw ExperimentError("Select all \(previous.sourceCount) masters from the saved run.")
        }
        let source = useReference.map { "Deck A · " + $0.lastPathComponent } ?? "Local movies · \(inputs.count)"

        let save = NSSavePanel()
        save.message = "Name a new folder for the local encodes, settings and reports."
        save.nameFieldLabel = "Folder name"
        save.nameFieldStringValue = "VideoBench Experiment"
        save.prompt = "Choose"
        guard await save.beginSheetModal(for: window) == .OK, let output = save.url else { return }

        let initial = try previous?.settings ?? ExperimentJob.readSettings(directory.appendingPathComponent("framealign-lab.example.json"))
        var form = try SweepForm(initial)
        let text: String
        while true {
            let alert = NSAlert()
            alert.messageText = previous == nil ? "Compare encoding settings" : "Repeat encoding experiment"
            let baseline = previous.map { "Compare with \($0.folderName) by encode slot. The original stays unchanged.\n" } ?? ""
            alert.informativeText = baseline + "\(source) → \(output.lastPathComponent)\n\nUse start 0 and To end for the full master. The selected interval must fit within 100,000 frames per master. Choose up to six encodes per SDR master. Audio is off by default."
            alert.accessoryView = form.view
            alert.addButton(withTitle: "Run Experiment")
            alert.addButton(withTitle: "Reuse Settings…")
            alert.addButton(withTitle: "Cancel").keyEquivalent = "\u{1b}"
            let choice = await alert.beginSheetModal(for: window)
            if choice == .alertFirstButtonReturn {
                do { text = try form.encode(); break }
                catch {
                    let help = NSAlert()
                    help.messageText = "Review your settings"
                    help.informativeText = error.localizedDescription
                    _ = await help.beginSheetModal(for: window)
                    continue
                }
            }
            guard choice == .alertSecondButtonReturn else { return }
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [.json]
            if await panel.beginSheetModal(for: window) == .OK, let file = panel.url {
                form = try SweepForm(ExperimentJob.readSettings(file))
            }
        }

        let job = ExperimentJob(directory: directory, movies: inputs, output: output, settings: text, previous: previous)
        let subtitle = window.subtitle
        window.subtitle = "Running local experiment…"
        defer { window.subtitle = subtitle }
        let summary = try await Task.detached(priority: .utility) { try job.run() }.value
        let result = NSAlert()
        result.messageText = "Experiment complete"
        result.informativeText = summary
        let html = output.appendingPathComponent("results.html")
        let available = (try? ExperimentJob.regularLocalFile(html)) == true
        if available { result.addButton(withTitle: "Open Report") }
        result.addButton(withTitle: "Show in Finder")
        result.addButton(withTitle: "Done").keyEquivalent = "\u{1b}"
        let reply = await result.beginSheetModal(for: window)
        if available && reply == .alertFirstButtonReturn {
            // A local file generated by the bundled CLI. Never open a URL supplied in settings.
            let report = output.appendingPathComponent("results.html")
            guard try ExperimentJob.regularLocalFile(report), NSWorkspace.shared.open(report) else {
                throw ExperimentError("Could not open the local results.html report.")
            }
        } else if reply == (available ? .alertSecondButtonReturn : .alertFirstButtonReturn) {
            NSWorkspace.shared.activateFileViewerSelecting([output.appendingPathComponent("results.csv")])
        }
    }
}

// A small native editor for the same versioned recipe the CLI understands.
@MainActor
final class SweepForm {
    struct Recipe: Codable {
        enum Codec: String, Codable, CaseIterable {
            case libx264, libx265

            var label: String { self == .libx264 ? "H.264" : "HEVC" }
        }
        enum PixelFormat: String, Codable, CaseIterable {
            case yuv420p, yuv420p10le, yuv422p, yuv422p10le, yuv444p, yuv444p10le

            var label: String {
                switch self {
                case .yuv420p: return "4:2:0 8-bit"
                case .yuv420p10le: return "4:2:0 10-bit"
                case .yuv422p: return "4:2:2 8-bit"
                case .yuv422p10le: return "4:2:2 10-bit"
                case .yuv444p: return "4:4:4 8-bit"
                case .yuv444p10le: return "4:4:4 10-bit"
                }
            }
        }
        struct Variant: Codable {
            let crf: Int?
            let bitrate_kbps: Int?
            let preset: String
            let max_gop: Int?
            let max_b_frames: Int?
            var codec: Codec? = nil
            var pixel_format: PixelFormat? = nil

            var width: Int? = nil
            var height: Int? = nil
            var fps: String? = nil
            var audio_kbps: Int? = nil

            static let frameRates = ["24000/1001", "24", "25", "30000/1001", "30", "50", "60000/1001", "60"]
            static let audioRates = [96, 128, 160, 192, 256, 320]

            // JSONDecoder accepts 800.0 as Int. The shared CLI requires integer JSON tokens.
            static func integerFields(_ fields: [String: Any]) -> Bool {
                for key in ["crf", "bitrate_kbps", "max_gop", "max_b_frames", "width", "height", "audio_kbps"] {
                    guard let field = fields[key] else { continue }
                    guard let number = field as? NSNumber,
                          !["c", "B", "d", "f"].contains(String(cString: number.objCType)) else { return false }
                }
                return true
            }

            var validOutput: Bool {
                guard fps.map(Self.frameRates.contains) ?? true,
                      audio_kbps.map(Self.audioRates.contains) ?? true else { return false }
                if width == nil && height == nil { return true }
                guard let width, let height, (16...3840).contains(width), (16...2160).contains(height)
                else { return false }
                switch pixel_format ?? .yuv420p {
                case .yuv420p, .yuv420p10le: return width.isMultiple(of: 2) && height.isMultiple(of: 2)
                case .yuv422p, .yuv422p10le: return width.isMultiple(of: 2)
                case .yuv444p, .yuv444p10le: return true
                }
            }

            var validRate: Bool {
                switch (crf, bitrate_kbps) {
                case (.some(let quality), nil): return (0...51).contains(quality)
                case (nil, .some(let target)): return (1...1_000_000).contains(target)
                default: return false
                }
            }
        }
        enum Length: Codable, Equatable {
            case timed(Int)
            case end

            init(from decoder: Decoder) throws {
                let value = try decoder.singleValueContainer()
                if let seconds = try? value.decode(Int32.self), seconds > 0 {
                    self = .timed(Int(seconds))
                } else if (try? value.decode(String.self)) == "end" {
                    self = .end
                } else {
                    throw DecodingError.dataCorruptedError(in: value, debugDescription: "Expected positive seconds or end.")
                }
            }

            func encode(to encoder: Encoder) throws {
                var value = encoder.singleValueContainer()
                switch self {
                case .timed(let seconds): try value.encode(seconds)
                case .end: try value.encode("end")
                }
            }
        }
        let schema: String
        let start_seconds: Int32?
        let seconds: Length
        let variants: [Variant]
    }
    struct Row {
        let include: NSButton
        let codec: NSPopUpButton
        let format: NSPopUpButton
        let mode: NSPopUpButton
        let crf: NSTextField
        let target: NSTextField
        let preset: NSPopUpButton
        let gop: NSTextField
        let bFrames: NSPopUpButton
        let width: NSTextField
        let height: NSTextField
        let fps: NSPopUpButton
        let audio: NSPopUpButton
    }

    let view = NSView(frame: NSRect(x: 0, y: 0, width: 764, height: 260))
    let section = NSSegmentedControl(labels: ["Encoding", "Size, FPS & Audio"], trackingMode: .selectOne,
                                     target: nil, action: nil)
    private let encoding = NSView(frame: NSRect(x: 70, y: 0, width: 694, height: 228))
    private let output = NSView(frame: NSRect(x: 70, y: 0, width: 694, height: 228))
    let start = NSTextField()
    let seconds = NSTextField()
    let toEnd = NSButton(checkboxWithTitle: "To end", target: nil, action: nil)
    var rows = [Row]()
    let presets = ["ultrafast","superfast","veryfast","faster","fast","medium","slow","slower","veryslow"]

    init(_ text: String) throws {
        let data = Data(text.utf8)
        guard let cfg = try? JSONDecoder().decode(Recipe.self, from: data),
              cfg.schema == "videobench.sweep.v1", (cfg.start_seconds ?? 0) >= 0,
              (1...6).contains(cfg.variants.count),
              let input = try? JSONSerialization.jsonObject(with: data) as? NSDictionary,
              let clean = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(cfg)) as? NSDictionary,
              input == clean, let fields = input["variants"] as? [[String: Any]],
              fields.allSatisfy(Recipe.Variant.integerFields),
              cfg.variants.allSatisfy({
                  $0.validRate && $0.validOutput && presets.contains($0.preset) && ($0.max_b_frames.map((0...16).contains) ?? true)
              })
        else { throw ExperimentError("Choose settings.json from a compatible experiment.") }
        func put(_ v: NSView, _ x: Int, _ y: Int, _ width: Int, on page: NSView? = nil) {
            v.frame = NSRect(x:x, y:y, width:width, height:24)
            (page ?? view).addSubview(v)
        }
        put(NSTextField(labelWithString:"Start · s"),0,230,58)
        start.stringValue = String(cfg.start_seconds ?? 0)
        start.setAccessibilityLabel("Start in whole seconds")
        put(start,60,234,100)
        put(NSTextField(labelWithString:"Length · s"),174,230,72)
        seconds.setAccessibilityLabel("Length in whole seconds")
        switch cfg.seconds {
        case .timed(let duration): seconds.stringValue = String(duration)
        case .end: toEnd.state = .on
        }
        put(seconds,247,234,100)
        toEnd.target = self
        toEnd.action = #selector(updateLength)
        toEnd.toolTip = "Use the rest of each master, starting at the selected time."
        put(toEnd,362,233,110)
        updateLength()
        // Keep the include boxes in place as the user moves between settings for each encode.
        view.addSubview(encoding)
        view.addSubview(output)
        section.target = self
        section.action = #selector(updateSection)
        section.selectedSegment = 0
        section.setAccessibilityLabel("Encode settings")
        put(section,480,233,280)
        updateSection()
        let columns = [("Codec",86), ("Pixel format",122), ("Rate mode",118),
                       ("Value",83), ("Preset",119), ("Max GOP",78), ("B-frames",88)]
        let outputColumns = [("Width (px)",145), ("Height (px)",145), ("Frame rate (fps)",200), ("AAC audio (kb/s)",204)]
        func place(_ controls: [NSView], columns: [(String, Int)], y: Int, on page: NSView) {
            var x = 0
            for (control, column) in zip(controls, columns) {
                put(control,x,y,column.1 - 4,on:page)
                x += column.1
            }
        }
        put(NSTextField(labelWithString:"Include"),0,202,70)
        for (page, headings) in [(encoding, columns), (output, outputColumns)] {
            place(headings.map { NSTextField(labelWithString:$0.0) }, columns:headings, y:202, on:page)
        }
        for i in 0..<6 {
            let y = 176 - 32*i
            let title = String(format:"Row %d",i+1)
            let row = i < cfg.variants.count ? cfg.variants[i] : nil
            let use = NSButton(checkboxWithTitle:title,target:nil,action:nil)
            use.state = row == nil ? .off : .on
            let codec = NSPopUpButton()
            codec.addItems(withTitles: Recipe.Codec.allCases.map(\.label))
            codec.selectItem(withTitle: (row?.codec ?? .libx264).label)
            codec.setAccessibilityLabel(title+" codec")
            codec.toolTip = "H.264 uses libx264. HEVC uses libx265."
            let format = NSPopUpButton()
            format.addItems(withTitles: Recipe.PixelFormat.allCases.map(\.label))
            format.selectItem(withTitle: (row?.pixel_format ?? .yuv420p).label)
            format.setAccessibilityLabel(title+" pixel format")
            format.toolTip = "Output chroma sampling and bit depth. A higher setting cannot recover lost detail."
            let mode = NSPopUpButton()
            mode.addItems(withTitles: ["CRF", "Target kb/s"])
            mode.selectItem(at: row?.bitrate_kbps == nil ? 0 : 1)
            mode.setAccessibilityLabel(title+" rate control mode")
            mode.target = self
            mode.action = #selector(updateRate(_:))
            // Keep the last typed value for each mode. Never reinterpret a CRF as a bitrate.
            let crf = NSTextField(string:String(row?.crf ?? (18+i*3)))
            crf.setAccessibilityLabel(title+" CRF")
            crf.toolTip = "Choose a CRF from 0 to 51. Lower values usually preserve more detail."
            let target = NSTextField(string:row?.bitrate_kbps.map(String.init) ?? "")
            target.placeholderString = "kb/s"
            target.setAccessibilityLabel(title+" target bitrate in kilobits per second")
            target.toolTip = "Target average video bitrate, 1 to 1,000,000 kb/s. The actual rate can differ."
            let speed = NSPopUpButton()
            speed.addItems(withTitles:presets)
            speed.selectItem(withTitle:row?.preset ?? "medium")
            speed.setAccessibilityLabel(title+" speed preset")
            let gop = NSTextField(string:row?.max_gop.map(String.init) ?? "")
            gop.placeholderString = "Auto"
            gop.setAccessibilityLabel(title+" maximum GOP")
            let bFrames = NSPopUpButton()
            bFrames.addItems(withTitles: ["Auto", "0 (off)"] + (1...16).map(String.init))
            bFrames.selectItem(at: row?.max_b_frames.map { $0 + 1 } ?? 0)
            bFrames.setAccessibilityLabel(title+" maximum consecutive B-frames")
            bFrames.toolTip = "Auto uses the encoder preset. Select 0 to disable B-frames."
            put(use,0,y,66)
            place([codec, format, mode, crf, speed, gop, bFrames], columns:columns, y:y, on:encoding)
            target.frame = crf.frame
            encoding.addSubview(target)

            let width = NSTextField(string:row?.width.map(String.init) ?? "")
            let height = NSTextField(string:row?.height.map(String.init) ?? "")
            width.setAccessibilityLabel(title+" output width in pixels")
            height.setAccessibilityLabel(title+" output height in pixels")
            for field in [width, height] {
                field.placeholderString = "Source"
                field.toolTip = "Leave both blank for the source size, or set both width and height."
            }
            let fps = NSPopUpButton()
            fps.addItems(withTitles: ["Source"] + Recipe.Variant.frameRates)
            fps.selectItem(withTitle:row?.fps ?? "Source")
            fps.setAccessibilityLabel(title+" frames per second")
            fps.toolTip = "Source keeps the original timing. A fixed rate may drop or repeat frames."
            let audio = NSPopUpButton()
            audio.addItems(withTitles: ["Silent"] + Recipe.Variant.audioRates.map(String.init))
            audio.selectItem(withTitle:row?.audio_kbps.map(String.init) ?? "Silent")
            audio.setAccessibilityLabel(title+" AAC audio bitrate in kilobits per second")
            audio.toolTip = "Choose Silent for video only, or an AAC bitrate for a master with audio."
            place([width, height, fps, audio], columns:outputColumns, y:y, on:output)
            rows.append(Row(include:use, codec:codec, format:format, mode:mode, crf:crf, target:target,
                            preset:speed, gop:gop, bFrames:bFrames, width:width, height:height, fps:fps, audio:audio))
            updateRate(mode)
        }
    }

    @objc private func updateSection() {
        encoding.isHidden = section.selectedSegment != 0
        output.isHidden = !encoding.isHidden
    }

    @objc private func updateRate(_ sender: NSPopUpButton) {
        guard let row = rows.first(where: { $0.mode === sender }) else { return }
        row.crf.isHidden = sender.indexOfSelectedItem != 0
        row.target.isHidden = !row.crf.isHidden
    }

    @objc private func updateLength() {
        seconds.isEnabled = toEnd.state != .on
        seconds.placeholderString = seconds.isEnabled ? "Seconds" : ""
    }

    func encode() throws -> String {
        guard let offset = Int32(start.stringValue), offset >= 0 else {
            throw ExperimentError("Start must be a whole number of seconds from 0 to 2,147,483,647.")
        }
        let length: Recipe.Length
        if toEnd.state == .on {
            length = .end
        } else if let duration = Int32(seconds.stringValue), duration > 0 {
            length = .timed(Int(duration))
        } else {
            throw ExperimentError("Length must be 1 to 2,147,483,647 whole seconds. Or select To end.")
        }
        func encodingError(_ message: String) -> ExperimentError {
            section.selectedSegment = 0
            updateSection()
            return ExperimentError(message)
        }
        var variants = [Recipe.Variant]()
        for row in rows where row.include.state == .on {
            guard let preset = row.preset.titleOfSelectedItem,
                  row.gop.stringValue.isEmpty || (1...600).contains(Int(row.gop.stringValue) ?? 0)
            else { throw encodingError("Use a maximum GOP from 1 to 600 or leave it blank.") }
            let choice = row.bFrames.indexOfSelectedItem
            guard (0...17).contains(choice) else { throw encodingError("Choose a B-frame limit or Auto.") }
            guard let codec = Recipe.Codec.allCases.first(where: { $0.label == row.codec.titleOfSelectedItem }),
                  let format = Recipe.PixelFormat.allCases.first(where: { $0.label == row.format.titleOfSelectedItem })
            else { throw encodingError("Choose a codec and pixel format for each encode.") }
            let mode = row.mode.indexOfSelectedItem
            let variant = Recipe.Variant(crf:mode == 0 ? Int(row.crf.stringValue) : nil,
                                         bitrate_kbps:mode == 1 ? Int(row.target.stringValue) : nil,
                                         preset:preset, max_gop:Int(row.gop.stringValue),
                                         max_b_frames:choice == 0 ? nil : choice - 1,
                                         codec:codec == .libx264 ? nil : codec,
                                         pixel_format:format == .yuv420p ? nil : format,
                                         width:Int(row.width.stringValue), height:Int(row.height.stringValue),
                                         fps:row.fps.indexOfSelectedItem == 0 ? nil : row.fps.titleOfSelectedItem,
                                         audio_kbps:Int(row.audio.titleOfSelectedItem ?? ""))
            guard variant.validOutput,
                  (variant.width != nil || row.width.stringValue.isEmpty),
                  (variant.height != nil || row.height.stringValue.isEmpty) else {
                section.selectedSegment = 1
                updateSection()
                throw ExperimentError(row.include.title + " needs a width of 16–3840 and a height of 16–2160 pixels. Leave both blank for the source size. Use even dimensions for 4:2:0 and even width for 4:2:2.")
            }
            guard variant.validRate else {
                throw encodingError(row.include.title + (mode == 1
                    ? " needs a whole target bitrate from 1 to 1,000,000 kb/s."
                    : " needs a CRF from 0 to 51."))
            }
            variants.append(variant)
        }
        guard !variants.isEmpty else { throw ExperimentError("Select at least one encode.") }
        return String(decoding:try JSONEncoder().encode(Recipe(schema:"videobench.sweep.v1",
                                                               start_seconds:offset == 0 ? nil : offset,
                                                               seconds:length, variants:variants)),as:UTF8.self)
    }
}
