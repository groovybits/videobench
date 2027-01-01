// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

// Only the temporary build copies call these hooks. The real writer, guard,
// child cancellation, and temporary-stage cleanup run normally.
enum GuardProbe {
    enum Scenario: String, CaseIterable {
        case baseline, beforeStart, finalization, cancellation
    }

    static let reserve = 128 * 1024 * 1024
    static var scenario = Scenario.baseline
    static var startedWriter = false
    static var completedMovie: Pick?
    static var lowSamples = 0

    static func reset(_ next: Scenario) {
        scenario = next
        startedWriter = false
        completedMovie = nil
        lowSamples = 0
    }

    static func capacity(at folder: URL) -> Int? {
        guard folder.lastPathComponent.hasPrefix(".videobench-delivery-") else { return nil }
        if scenario == .beforeStart || (scenario == .finalization && completedMovie != nil) {
            lowSamples += 1
            return reserve - 1
        }
        return reserve
    }

    private static func writerOutput(_ command: [String]) -> String? {
        guard let name = command.last, name.hasPrefix("VideoBench-B-"), name.hasSuffix(".mp4") else {
            return nil
        }
        return name
    }

    static func started(_ command: [String], task: VMAFJob) {
        guard writerOutput(command) != nil else { return }
        startedWriter = true
        if scenario == .cancellation { task.cancel() }
    }

    static func finished(_ command: [String], in folder: URL) {
        guard let name = writerOutput(command) else { return }
        completedMovie = Pick(folder.appendingPathComponent(name))
    }
}

struct CheckFailure: Error, CustomStringConvertible {
    let description: String
}

func require(_ condition: @autoclosure () throws -> Bool, _ message: String) throws {
    guard try condition() else { throw CheckFailure(description: message) }
}

func check() throws {
    let files = FileManager.default
    let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true).resolvingSymlinksInPath()
    try require(files.temporaryDirectory.resolvingSymlinksInPath().path == root.path,
                "Delivery scratch must stay in the test directory")
    let player = try Data(contentsOf: URL(fileURLWithPath: "../../lab/videobench/bench.js"))
    guard let source = Pick(root.appendingPathComponent("source.mov")) else {
        throw CheckFailure(description: "Missing generated source")
    }

    func plan(_ codec: String) throws -> DeliveryEncode {
        try DeliveryEncode(settings: [
            "container": "mp4", "codec": codec, "pixel": "yuv420p", "size": "320x180",
            "fps": "24", "speed": "ultrafast", "mode": "crf", "crf": "23", "audio": "none"
        ], player: player)
    }

    let sourceBytes = try Data(contentsOf: source.url)
    let (priorGrant, payload) = try plan("h264").prepareDeckB(master: source, task: VMAFJob())
    var request = payload.filter { ["name", "modified", "size"].contains($0.key) }
    request["op"] = "select"
    request["source"] = "delivery"
    request["side"] = "b"
    let wire = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: request)) as! [String: Any]
    guard let prior = priorGrant.selected(wire, source: source) else {
        throw CheckFailure(description: "Could not select the prior B grant at exactly 128 MiB")
    }
    let priorBytes = try Data(contentsOf: prior.url)
    let previousEntries = Set(try files.contentsOfDirectory(atPath: root.path))

    for codec in ["h264", "hevc"] {
        let recipe = try plan(codec)
        for scenario in [GuardProbe.Scenario.beforeStart, .finalization, .cancellation] {
            let label = "\(codec) \(scenario.rawValue)"
            GuardProbe.reset(scenario)
            let job = VMAFJob()
            do {
                _ = try recipe.prepareDeckB(master: source, task: job)
                throw CheckFailure(description: "\(label): produced a replacement grant")
            } catch DeliveryEncode.Failure.directMP4Space where scenario != .cancellation {
                try require(GuardProbe.lowSamples == 1, "\(label): expected one rejection-level capacity sample")
                if scenario == .beforeStart {
                    try require(!GuardProbe.startedWriter, "\(label): spawned the writer below the reserve")
                } else {
                    try require(GuardProbe.startedWriter && (GuardProbe.completedMovie?.size ?? 0) > 0,
                                "\(label): writer did not finish a nonempty MP4 before capacity fell")
                }
            } catch VMAFJob.Failure.cancelled where scenario == .cancellation {
                try require(GuardProbe.startedWriter && job.isCancelled && GuardProbe.completedMovie == nil,
                            "\(label): cancellation did not stop the spawned writer path")
            } catch {
                throw CheckFailure(description: "\(label): \(error)")
            }
            try require(source.current && (try Data(contentsOf: source.url)) == sourceBytes,
                        "\(label): source changed")
            try require(prior.current && priorGrant.selected(wire, source: source)?.identity == prior.identity &&
                        (try Data(contentsOf: prior.url)) == priorBytes, "\(label): prior B changed")
            try require(Set(files.contentsOfDirectory(atPath: root.path)) == previousEntries,
                        "\(label): leaked staged files")
            print("PASS \(label): source and prior B intact, stage cleaned")
        }
    }
}

do {
    try check()
} catch {
    fputs("FAIL direct MP4 B guards: \(error)\n", stderr)
    exit(1)
}
