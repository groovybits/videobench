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
            comparison = "\n\nSignal changes available for \(comparable) of \(changes.count) encodes. See comparison.csv."
        }
        let warnings = report.results.filter { !$0.warnings.isEmpty }.count
        let pairs = report.results.reduce(0) { $0 + $1.matched_count }
        return "Encodes · \(report.results.count)     Warnings · \(warnings)\n\(pairs) accepted pairs.\n\nCheck results.csv for coverage and timing. Pair counts alone cannot establish accuracy." + comparison
    }
}

@MainActor
final class ExperimentController {
    private var busy = false

    func start(window: NSWindow, reference: URL? = nil, repeating: Bool = false) {
        guard !busy, window.attachedSheet == nil else { NSSound.beep(); return }
        busy = true
        Task {
            defer { busy = false }
            do { try await configure(window, reference: reference, repeating: repeating) }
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
        save.nameFieldStringValue = "GroovyVideoBench Experiment"
        save.prompt = "Choose"
        guard await save.beginSheetModal(for: window) == .OK, let output = save.url else { return }

        var text = try previous?.settings ?? ExperimentJob.readSettings(directory.appendingPathComponent("framealign-lab.example.json"))
        while true {
            let alert = NSAlert()
            alert.messageText = previous == nil ? "Compare encoding settings" : "Repeat encoding experiment"
            let baseline = previous.map { "Compare with \($0.folderName) by encode slot. The original stays unchanged.\n" } ?? ""
            alert.informativeText = baseline + "\(source) → \(output.lastPathComponent)\n\nUse start 0 and To end for the full master. The selected interval must fit within 100,000 frames per master. Choose up to six x264 encodes, video only, 8-bit SDR."
            let form = try SweepForm(text)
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
                text = try ExperimentJob.readSettings(file)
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
        struct Variant: Codable {
            let crf: Int
            let preset: String
            let max_gop: Int?
            let max_b_frames: Int?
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
    let view = NSView(frame: NSRect(x: 0, y: 0, width: 484, height: 260))
    let start = NSTextField()
    let seconds = NSTextField()
    let toEnd = NSButton(checkboxWithTitle: "To end", target: nil, action: nil)
    var rows = [(NSButton, NSTextField, NSPopUpButton, NSTextField, NSPopUpButton)]()
    let presets = ["ultrafast","superfast","veryfast","faster","fast","medium","slow","slower","veryslow"]

    init(_ text: String) throws {
        let data = Data(text.utf8)
        guard let cfg = try? JSONDecoder().decode(Recipe.self, from: data),
              cfg.schema == "videobench.sweep.v1", (cfg.start_seconds ?? 0) >= 0,
              (1...6).contains(cfg.variants.count),
              let input = try? JSONSerialization.jsonObject(with: data) as? NSDictionary,
              let clean = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(cfg)) as? NSDictionary,
              input == clean, cfg.variants.allSatisfy({
                  presets.contains($0.preset) && ($0.max_b_frames.map((0...16).contains) ?? true)
              })
        else { throw ExperimentError("Choose settings.json from a compatible experiment.") }
        func put(_ v: NSView, _ x: Int, _ y: Int, _ width: Int) {
            v.frame = NSRect(x:x, y:y, width:width, height:24)
            view.addSubview(v)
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
        for (title,x) in [("Include",0),("CRF",86),("Preset",159),("Max GOP",302),("B-frames",394)] {
            put(NSTextField(labelWithString:title),x,202,90)
        }
        for i in 0..<6 {
            let y = 176 - 32*i
            let title = String(format:"Row %d",i+1)
            let row = i < cfg.variants.count ? cfg.variants[i] : nil
            let use = NSButton(checkboxWithTitle:title,target:nil,action:nil)
            use.state = row == nil ? .off : .on
            let crf = NSTextField(string:String(row?.crf ?? (18+i*3)))
            crf.setAccessibilityLabel(title+" CRF")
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
            put(use,0,y,85)
            put(crf,86,y,54)
            put(speed,154,y,136)
            put(gop,302,y,80)
            put(bFrames,390,y,94)
            rows.append((use,crf,speed,gop,bFrames))
        }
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
        var variants = [Recipe.Variant]()
        for (use,quality,speed,gop,bFrames) in rows where use.state == .on {
            guard let crf = Int(quality.stringValue), (0...51).contains(crf),
                  let preset = speed.titleOfSelectedItem,
                  gop.stringValue.isEmpty || (1...600).contains(Int(gop.stringValue) ?? 0)
            else { throw ExperimentError("Use CRF 0–51. Use a maximum GOP from 1 to 600 or leave it blank.") }
            let choice = bFrames.indexOfSelectedItem
            guard (0...17).contains(choice) else { throw ExperimentError("Choose a B-frame limit or Auto.") }
            variants.append(.init(crf:crf, preset:preset, max_gop:Int(gop.stringValue),
                                  max_b_frames:choice == 0 ? nil : choice - 1))
        }
        guard !variants.isEmpty else { throw ExperimentError("Select at least one encode.") }
        return String(decoding:try JSONEncoder().encode(Recipe(schema:"videobench.sweep.v1",
                                                               start_seconds:offset == 0 ? nil : offset,
                                                               seconds:length, variants:variants)),as:UTF8.self)
    }
}
