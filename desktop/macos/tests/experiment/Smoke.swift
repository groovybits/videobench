// SPDX-License-Identifier: LGPL-2.1-or-later
// From the repository root, build Experiment.swift and Smoke.swift together
// with xcrun swiftc -parse-as-library -framework AppKit. Run the resulting
// binary from here. Pass --headless to skip AppKit form creation. Requires the Mac app tools.
import AppKit

@main
struct Smoke {
    static func rejects(_ phrase: String, _ body: () throws -> Void) {
        do {
            try body()
            fatalError("Expected rejection containing \(phrase)")
        } catch {
            precondition(error.localizedDescription.contains(phrase), error.localizedDescription)
        }
    }

    @MainActor static func main() throws {
        let fm = FileManager.default
        let tools = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first { $0 != "--headless" } ?? "tools")
        let example = try ExperimentJob.readSettings(tools.appendingPathComponent("framealign-lab.example.json"))
        let originalRecipe = try JSONDecoder().decode(SweepForm.Recipe.self, from: Data(example.utf8))
        let originalJSON = try JSONEncoder().encode(originalRecipe)
        precondition(!String(decoding: originalJSON, as: UTF8.self).contains("max_b_frames"))
        precondition(originalRecipe.seconds == .timed(8) && originalRecipe.start_seconds == nil)
        precondition(originalRecipe.variants.allSatisfy { $0.validRate && $0.bitrate_kbps == nil })
        precondition(!String(decoding: originalJSON, as: UTF8.self).contains("bitrate_kbps"))
        precondition(originalRecipe.variants.allSatisfy { $0.codec == nil && $0.pixel_format == nil })
        precondition(originalRecipe.variants.allSatisfy {
            $0.validOutput && $0.width == nil && $0.height == nil && $0.fps == nil && $0.audio_kbps == nil
        })
        var output = originalRecipe.variants[0]
        for (width, height, valid) in [(16, 16, true), (3840, 2160, true), (16, nil, false),
                                        (nil, 16, false), (14, 200, false), (200, 14, false),
                                        (3842, 200, false), (200, 2162, false), (319, 180, false),
                                        (320, 179, false)] as [(Int?, Int?, Bool)] {
            output.width = width
            output.height = height
            precondition(output.validOutput == valid)
        }
        output.pixel_format = .yuv422p
        precondition(output.validOutput)
        output.width = 319
        precondition(!output.validOutput)
        output.pixel_format = .yuv444p
        precondition(output.validOutput)
        for fps in SweepForm.Recipe.Variant.frameRates {
            for rate in SweepForm.Recipe.Variant.audioRates {
                output.fps = fps
                output.audio_kbps = rate
                let data = try JSONEncoder().encode(output)
                let loaded = try JSONDecoder().decode(SweepForm.Recipe.Variant.self, from: data)
                precondition(loaded.validOutput && loaded.fps == fps && loaded.audio_kbps == rate)
            }
        }
        output.fps = "29.97"
        precondition(!output.validOutput)
        output.fps = nil
        output.audio_kbps = 129
        precondition(!output.validOutput)
        for codec in SweepForm.Recipe.Codec.allCases {
            for format in SweepForm.Recipe.PixelFormat.allCases {
                var variant = originalRecipe.variants[0]
                variant.codec = codec
                variant.pixel_format = format
                let data = try JSONEncoder().encode(variant)
                let loaded = try JSONDecoder().decode(SweepForm.Recipe.Variant.self, from: data)
                precondition(loaded.codec == codec && loaded.pixel_format == format)
            }
        }
        for invalid in [#"{"crf":20,"preset":"fast","codec":"hevc"}"#,
                        #"{"crf":20,"preset":"fast","pixel_format":"rgb24"}"#] {
            let value = try? JSONDecoder().decode(SweepForm.Recipe.Variant.self, from: Data(invalid.utf8))
            precondition(value == nil)
        }
        for (crf, target, valid) in [(0,nil,true), (51,nil,true), (52,nil,false),
                                     (nil,1,true), (nil,1_000_000,true), (nil,0,false),
                                     (nil,1_000_001,false), (nil,nil,false), (18,1_000,false)] as [(Int?, Int?, Bool)] {
            let variant = SweepForm.Recipe.Variant(crf: crf, bitrate_kbps: target, preset: "fast",
                                                   max_gop: nil, max_b_frames: nil)
            precondition(variant.validRate == valid)
        }
        for (number, valid) in [("0", true), ("1", true), ("1000000", true), ("800.0", false), ("true", false)] {
            for field in ["bitrate_kbps", "width", "height", "audio_kbps"] {
                let payload = Data("{\"\(field)\":\(number)}".utf8)
                let fields = try JSONSerialization.jsonObject(with: payload) as! [String: Any]
                precondition(SweepForm.Recipe.Variant.integerFields(fields) == valid)
            }
        }
        precondition(!String(decoding: originalJSON, as: UTF8.self).contains("start_seconds"))
        let whole = SweepForm.Recipe(schema: originalRecipe.schema, start_seconds: nil, seconds: .end,
                                     variants: originalRecipe.variants)
        let fullRun = try JSONDecoder().decode(SweepForm.Recipe.self, from: JSONEncoder().encode(whole))
        precondition(fullRun.start_seconds == nil && fullRun.seconds == .end)
        let longest = try JSONDecoder().decode(SweepForm.Recipe.Length.self, from: Data("2147483647".utf8))
        precondition(longest == .timed(2_147_483_647))
        for bad in ["0", "-1", "1.5", "2147483648", "true", #""8""#, #""forever""#] {
            let invalid = try? JSONDecoder().decode(SweepForm.Recipe.Length.self, from: Data(bad.utf8))
            precondition(invalid == nil)
        }
        if !CommandLine.arguments.contains("--headless") {
            precondition(example.contains("videobench.sweep.v1"))
            _ = NSApplication.shared
            let form = try SweepForm(example)
            let savedSettings = try form.encode()
            let loaded = try SweepForm(savedSettings)
            precondition(loaded.seconds.stringValue == "8" && loaded.rows[0].crf.stringValue == "18")
            precondition(loaded.rows[1].crf.stringValue == "26" && loaded.rows[2].include.state == .off)
            precondition(loaded.rows[0].bFrames.titleOfSelectedItem == "Auto")
            loaded.rows[0].bFrames.selectItem(withTitle: "0 (off)")
            loaded.rows[1].bFrames.selectItem(withTitle: "16")
            let explicit = try SweepForm(loaded.encode())
            precondition(explicit.rows[0].bFrames.titleOfSelectedItem == "0 (off)")
            precondition(explicit.rows[1].bFrames.titleOfSelectedItem == "16")
            loaded.rows[1].codec.selectItem(withTitle: "HEVC")
            loaded.rows[1].format.selectItem(withTitle: "4:2:2 10-bit")
            loaded.rows[1].mode.selectItem(withTitle: "Target kb/s")
            loaded.rows[1].target.stringValue = "0"
            rejects("kb/s") { _ = try loaded.encode() }
            loaded.rows[1].target.stringValue = "1000"
            loaded.rows[1].width.stringValue = "160"
            rejects("width") { _ = try loaded.encode() }
            precondition(loaded.section.selectedSegment == 1)
            loaded.rows[1].height.stringValue = "90"
            loaded.rows[1].fps.selectItem(withTitle: "30000/1001")
            loaded.rows[1].audio.selectItem(withTitle: "128")
            let mixed = try SweepForm(loaded.encode())
            precondition(mixed.rows[0].width.stringValue.isEmpty && mixed.rows[0].height.stringValue.isEmpty)
            precondition(mixed.rows[0].fps.titleOfSelectedItem == "Source" && mixed.rows[0].audio.titleOfSelectedItem == "Silent")
            precondition(mixed.rows[1].width.stringValue == "160" && mixed.rows[1].height.stringValue == "90")
            precondition(mixed.rows[1].fps.titleOfSelectedItem == "30000/1001" && mixed.rows[1].audio.titleOfSelectedItem == "128")
            precondition(mixed.rows[0].mode.titleOfSelectedItem == "CRF" && mixed.rows[0].target.isHidden)
            precondition(mixed.rows[1].mode.titleOfSelectedItem == "Target kb/s" && mixed.rows[1].crf.isHidden)
            precondition(mixed.rows[1].target.stringValue == "1000")
            precondition(mixed.rows[0].codec.titleOfSelectedItem == "H.264")
            precondition(mixed.rows[0].format.titleOfSelectedItem == "4:2:0 8-bit")
            precondition(mixed.rows[1].codec.titleOfSelectedItem == "HEVC")
            precondition(mixed.rows[1].format.titleOfSelectedItem == "4:2:2 10-bit")
            precondition(loaded.start.stringValue == "0" && loaded.seconds.isEnabled)
            loaded.start.stringValue = "1"
            loaded.toEnd.performClick(nil)
            precondition(!loaded.seconds.isEnabled)
            let tail = try SweepForm(loaded.encode())
            precondition(tail.start.stringValue == "1" && tail.toEnd.state == .on && !tail.seconds.isEnabled)
            loaded.toEnd.performClick(nil)
            loaded.start.stringValue = "-1"
            rejects("Start") { _ = try loaded.encode() }
            loaded.start.stringValue = "0"
            loaded.seconds.stringValue = "2147483648"
            rejects("Length") { _ = try loaded.encode() }
            loaded.seconds.stringValue = "90"
            let longer = try SweepForm(loaded.encode())
            precondition(longer.seconds.stringValue == "90")
            loaded.rows[0].crf.stringValue = "52"
            rejects("CRF") { _ = try loaded.encode() }
            loaded.rows[0].include.state = .off
            loaded.rows[1].include.state = .off
            rejects("Select at least") { _ = try loaded.encode() }
            print("PASS recipe form, two default rows, reuse, invalid quality and empty selection")
        }
        let work = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try fm.createDirectory(at: work, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: work) }
        let oversized = work.appendingPathComponent("settings.json")
        try Data(repeating: 65, count: 8193).write(to: oversized)
        rejects("8 KiB") { _ = try ExperimentJob.readSettings(oversized) }

        let movie = work.appendingPathComponent("A & B (master).mp4")
        let out = work.appendingPathComponent("Result folder")
        let make = Process()
        let ffmpeg = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].first { fm.isExecutableFile(atPath: $0) }
        guard let ffmpeg else { fatalError("Install FFmpeg before running this check.") }
        make.executableURL = URL(fileURLWithPath: ffmpeg)
        make.arguments = ["-v","error","-nostdin","-n","-f","lavfi","-i",
                          "testsrc2=size=320x180:rate=24:duration=2",
                          "-f","lavfi","-i","sine=frequency=440:sample_rate=48000:duration=2","-c:a","aac",
                          // The first second is black. Reading the wrong half cannot pass the 24-pair check.
                          "-vf", "drawbox=color=black:t=fill:enable='lt(t,1)'",
                          "-threads","1","-c:v","libx264",movie.path]
        try make.run()
        make.waitUntilExit()
        precondition(make.terminationStatus == 0)
        let recipe = #"{"schema":"videobench.sweep.v1","start_seconds":1,"seconds":"end","variants":[{"crf":20,"preset":"fast","max_b_frames":0}]}"#
        let formRecipe = try JSONDecoder().decode(SweepForm.Recipe.self, from: Data(recipe.utf8))
        let json = String(decoding: try JSONEncoder().encode(formRecipe), as: UTF8.self)
        precondition(formRecipe.variants[0].max_b_frames == 0)
        func job(_ settings: String, count: Int = 1) -> ExperimentJob {
            ExperimentJob(directory: tools, movies: Array(repeating: movie, count: count), output: out, settings: settings)
        }
        for count in [0,2,13] {
            rejects("different movies") { _ = try job(json, count: count).run() }
        }
        rejects("videobench.sweep.v1") { _ = try job(#"{"extra":"untrusted"}"#).run() }
        precondition(!fm.fileExists(atPath: out.path))
        let summary = try job(json).run()
        precondition(summary.contains("accepted pairs"))
        let html = try String(contentsOf: out.appendingPathComponent("results.html"), encoding: .utf8)
        precondition(html.contains("VB01") && html.contains("24 / 24 / 24"))
        let csv = out.appendingPathComponent("results.csv")
        let saved = try Data(contentsOf: csv)
        precondition(String(decoding: saved, as: UTF8.self).contains("VB01"))
        rejects("new folder") { _ = try job(json).run() }
        let after = try Data(contentsOf: csv)
        precondition(saved == after)
        print("PASS native runner, settings, counts, actual local encode and reports, existing folder preserved.")
        print(summary)

        let baseline = try ExperimentJob.SavedExperiment(folder: out)
        precondition(baseline.sourceCount == 1)
        let followup = work.appendingPathComponent("Repeated experiment")
        let old = try JSONDecoder().decode(SweepForm.Recipe.self, from: Data(baseline.settings.utf8))
        let first = old.variants[0]
        let target = SweepForm.Recipe.Variant(crf: nil, bitrate_kbps: 1000, preset: first.preset,
                                              max_gop: first.max_gop, max_b_frames: first.max_b_frames,
                                              codec: .libx265, pixel_format: .yuv422p10le)
        var transformed = target
        transformed.width = 160
        transformed.height = 90
        transformed.fps = "30000/1001"
        transformed.audio_kbps = 128
        let changed = SweepForm.Recipe(schema: old.schema, start_seconds: old.start_seconds,
                                       seconds: old.seconds, variants: [target, transformed])
        let updated = String(decoding: try JSONEncoder().encode(changed), as: UTF8.self)
        let rerun = ExperimentJob(directory: tools, movies: [movie], output: followup,
                                  settings: updated, previous: baseline)
        let second = try rerun.run()
        precondition(second.contains("Luma and chroma changes available for 1 of 2 encodes"))
        let change = try String(contentsOf: followup.appendingPathComponent("comparison.csv"), encoding: .utf8)
        precondition(change.contains("SAME_POPULATION") && change.contains("NEW_SLOT"))
        let original = try Data(contentsOf: csv)
        precondition(saved == original)

        let cli = work.appendingPathComponent("Direct CLI")
        let direct = Process()
        direct.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        direct.arguments = ["python3", "-IB", tools.appendingPathComponent("framealign-lab").path,
                            "--from-run", out.path, "--config", followup.appendingPathComponent("settings.json").path,
                            "--out", cli.path, "--", movie.path]
        direct.environment = ["PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" +
                              fm.homeDirectoryForCurrentUser.appendingPathComponent("bin").path]
        direct.standardOutput = FileHandle.nullDevice
        try direct.run()
        direct.waitUntilExit()
        precondition(direct.terminationStatus == 0)
        for folder in [out, followup, cli] {
            let settings = try Data(contentsOf: folder.appendingPathComponent("settings.json"))
            let savedRecipe = try JSONDecoder().decode(SweepForm.Recipe.self, from: settings)
            precondition(savedRecipe.variants[0].max_b_frames == 0)
            precondition(savedRecipe.start_seconds == 1 && savedRecipe.seconds == .end)
            let manifest = try Data(contentsOf: folder.appendingPathComponent("S01/manifest.json"))
            let info = try JSONSerialization.jsonObject(with: manifest) as? [String: Any]
            guard let encodes = info?["variants"] as? [[String: Any]],
                  let args = encodes.first?["encode_argv"] as? [String],
                  let option = args.firstIndex(of: "-bf"), option + 1 < args.count, args[option+1] == "0"
            else { fatalError("The encoder did not receive the zero B-frame limit.") }
            let variant = savedRecipe.variants[0]
            let codec: SweepForm.Recipe.Codec = folder == out ? .libx264 : .libx265
            let format: SweepForm.Recipe.PixelFormat = folder == out ? .yuv420p : .yuv422p10le
            precondition((variant.codec ?? .libx264) == codec && (variant.pixel_format ?? .yuv420p) == format)
            precondition(encodes.first?["codec"] as? String == (folder == out ? "h264" : "hevc"))
            precondition(encodes.first?["pixel_format"] as? String == format.rawValue)
            let data = try Data(contentsOf: folder.appendingPathComponent("results.json"))
            let results = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            let rows = results?["results"] as? [[String: Any]]
            precondition(rows?.first?["codec"] as? String == codec.rawValue)
            precondition(rows?.first?["pixel_format"] as? String == format.rawValue)
            precondition(variant.width == nil && variant.height == nil && variant.fps == nil && variant.audio_kbps == nil)
            if folder == out {
                precondition(variant.crf == 20 && variant.bitrate_kbps == nil)
                precondition(args.contains("-crf") && !args.contains("-b:v"))
            } else {
                precondition(variant.crf == nil && variant.bitrate_kbps == 1000)
                guard let rate = args.firstIndex(of: "-b:v"), rate + 1 < args.count else {
                    fatalError("Missing bitrate option")
                }
                precondition(args[rate+1] == "1000k" && !args.contains("-crf"))
                let extra = savedRecipe.variants[1]
                precondition(extra.width == 160 && extra.height == 90 && extra.fps == "30000/1001" && extra.audio_kbps == 128)
                guard let rows, rows.count == 2, let movie = rows[1]["movie"] as? String else {
                    fatalError("Transformed encode missing from results")
                }
                precondition(rows[1]["left_count"] as? Int == 24 && rows[1]["right_count"] as? Int == 30)
                precondition(rows[1]["fps"] as? String == "30000/1001" && rows[1]["audio_kbps"] as? Int == 128)
                let probe = Process()
                probe.executableURL = URL(fileURLWithPath: ffmpeg).deletingLastPathComponent().appendingPathComponent("ffprobe")
                probe.arguments = ["-v", "error", "-show_entries", "stream=codec_name,width,height,r_frame_rate,nb_frames",
                                   "-of", "json", folder.appendingPathComponent(movie).path]
                let pipe = Pipe()
                probe.standardOutput = pipe
                try probe.run()
                let bytes = pipe.fileHandleForReading.readDataToEndOfFile()
                probe.waitUntilExit()
                precondition(probe.terminationStatus == 0)
                let details = try JSONSerialization.jsonObject(with: bytes) as? [String: Any]
                let streams = details?["streams"] as? [[String: Any]]
                let video = streams?.first(where: { $0["codec_name"] as? String == "hevc" })
                precondition(video?["width"] as? Int == 160 && video?["height"] as? Int == 90)
                precondition(video?["r_frame_rate"] as? String == "30000/1001" && video?["nb_frames"] as? String == "30")
                precondition(streams?.contains(where: { $0["codec_name"] as? String == "aac" }) == true)
            }
        }
        print("PASS H.264 8-bit 4:2:0 by default, HEVC 10-bit 4:2:2 on native and CLI repeats")
        print("PASS old recipes preserve CRF and Auto, native and CLI repeats use 1000 kb/s and retain -bf 0")
        print("PASS selected the final 24 of 48 frames with start 1 and To end")
        let cliChanges = try String(contentsOf: cli.appendingPathComponent("comparison.csv"), encoding: .utf8)
        precondition(cliChanges == change)
        for slot in ["VB01", "VB02"] {
            let nativePairs = try Data(contentsOf: followup.appendingPathComponent("S01/\(slot)-pairs.json"))
            let cliPairs = try Data(contentsOf: cli.appendingPathComponent("S01/\(slot)-pairs.json"))
            precondition(nativePairs == cliPairs)
        }
        print("PASS FFprobe verified 160×90 HEVC at 30000/1001 fps, 30 frames and AAC on both repeats")
        print("PASS native and CLI repeats have identical maps and measurement changes")

        let refused = work.appendingPathComponent("Refused")
        let wrong = work.appendingPathComponent("replacement.mp4")
        var altered = try Data(contentsOf: movie)
        altered.append(0)
        try altered.write(to: wrong)
        rejects("differs from the saved run") {
            _ = try ExperimentJob(directory: tools, movies: [wrong], output: refused,
                                  settings: baseline.settings, previous: baseline).run()
        }
        precondition(!fm.fileExists(atPath: refused.path))
        try fm.createDirectory(at: refused, withIntermediateDirectories: false)
        rejects("completed local run") { _ = try ExperimentJob.SavedExperiment(folder: refused) }
        let link = refused.appendingPathComponent("results.json")
        try fm.createSymbolicLink(at: link, withDestinationURL: out.appendingPathComponent("results.json"))
        rejects("completed local run") { _ = try ExperimentJob.SavedExperiment(folder: refused) }
        print("PASS rejects changed master, incomplete run and linked results")
    }
}
