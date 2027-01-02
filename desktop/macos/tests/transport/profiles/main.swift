// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let out = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
var failed = false
for name in CommandLine.arguments.dropFirst(3) {
    let multi = name.hasPrefix("service")
    let second = name == "service202"
    let url = (multi ? root : out).appendingPathComponent(multi ? "multiprogram.ts" : name + ".ts")
    let program = second ? 202 : multi ? 101 : 1
    let pid = second ? 512 : 256
    do {
        let pick = try TransportMovie.prepare([url], task: VMAFJob(), allowPreview: { _, p in p == program },
            choose: { _, choices in
                choices.firstIndex { option in
                    option.hasPrefix("Program \(program) ·") &&
                        (name != "limited" || (option.contains("Video only") && option.contains("S302M PID 257")))
                }
            })[0]
        precondition(name != "mixed" && pick.isPreviewProxy && pick.offersOriginalTS)
        let recording = Pick.Download(pick)!.recording
        precondition(recording.program == program && recording.pid == pid)
        precondition(recording.audioPID == (name == "limited" ? nil : pid + 1))
        if name == "limited" { precondition(pick.label.contains("video only")) }
        var bytes = Data()
        while bytes.count < recording.size { bytes.append(try recording.read(at: bytes.count)) }
        let original = try Data(contentsOf: url)
        precondition(original == bytes && pick.source.identity == Pick(url)!.identity)
        let info = try MovieReader.inspect(url: pick.url)
        let w = Int((Double(info.width) * 144 / Double(info.height)).rounded())
        let sd = ["480i-bff", "576i-tff", "mp2", "ac3", "limited"].contains(name)
        precondition(w == (sd ? 192 : 256), "Unexpected native display aspect for \(name)")
        let reader = try MovieReader(url: pick.url, startUs: 0, endUs: 3_000_000, width: w, height: 144)
        var times = [Int]()
        while let frame = try reader.next() {
            if times.isEmpty {
                precondition(frame.rgba.count == w * 144 * 4)
                if name != "service101" {
                    precondition(stride(from: 0, to: frame.rgba.count, by: 4).contains { frame.rgba[$0] > 100 })
                }
            }
            times.append(frame.timeUs)
        }
        print(name, info.width, info.height, times.count, times.prefix(3))
        try JSONEncoder().encode(times).write(to: out.appendingPathComponent(name + ".json"))
        try FileManager.default.copyItem(at: pick.url, to: out.appendingPathComponent(name + ".mp4"))
    } catch TransportMovie.Failure.cadence where name == "mixed" {
        print("Rejected mixed scan")
    } catch {
        print("FAIL", name, error)
        failed = true
    }
}
if failed { exit(1) }
