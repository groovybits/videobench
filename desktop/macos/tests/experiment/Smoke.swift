// SPDX-License-Identifier: LGPL-2.1-or-later
// From the repository root, build Experiment.swift and Smoke.swift together
// with xcrun swiftc -parse-as-library -framework AppKit. Run the resulting
// binary from here. Requires the same local tools as the Mac app.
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
        let tools = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? "tools")
        let example = try ExperimentJob.readSettings(tools.appendingPathComponent("framealign-lab.example.json"))
        precondition(example.contains("videobench.sweep.v1"))
        _ = NSApplication.shared
        let form = try SweepForm(example)
        let savedSettings = try form.encode()
        let loaded = try SweepForm(savedSettings)
        precondition(loaded.seconds.stringValue == "8" && loaded.rows[0].1.stringValue == "18")
        precondition(loaded.rows[1].1.stringValue == "26" && loaded.rows[2].0.state == .off)
        loaded.rows[0].1.stringValue = "52"
        rejects("CRF") { _ = try loaded.encode() }
        loaded.rows[0].0.state = .off
        loaded.rows[1].0.state = .off
        rejects("Select at least") { _ = try loaded.encode() }
        print("PASS recipe form, two default rows, reuse, invalid quality and empty selection")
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
                          "testsrc2=size=320x180:rate=24:duration=1","-threads","1","-c:v","libx264",movie.path]
        try make.run()
        make.waitUntilExit()
        precondition(make.terminationStatus == 0)
        let json = #"{"schema":"videobench.sweep.v1","seconds":1,"variants":[{"crf":20,"preset":"fast"}]}"#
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
    }
}
