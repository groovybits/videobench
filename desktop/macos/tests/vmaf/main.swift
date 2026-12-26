// SPDX-License-Identifier: LGPL-2.1-or-later
// Standalone command-line test only. This is never linked into the app.
// Arguments: development FrameAlign binary, generated reference and encode.
import Foundation

let files = CommandLine.arguments.dropFirst().map { URL(fileURLWithPath: $0) }
precondition(files.count == 3)
let installed = try VMAFJob.Tools.installed()
#if VMAF_DEVELOPMENT
precondition(installed.cli.path == files[0].path)
let tools = installed
#else
precondition(installed.cli.path.contains("/Cellar/framealign/"))
let tools = VMAFJob.Tools(cli: files[0], probe: installed.probe, filter: installed.filter,
                          python: installed.python, model: installed.model)
#endif
let clipA = files[1], clipB = files[2]

let running = VMAFJob(), release = DispatchSemaphore(value: 0)
precondition(running.start { release.wait() })
precondition(!VMAFJob().start { fatalError("unexpected queued job") })
release.signal()
VMAFJob.drainOnQuit()
print("PASS single job across windows")

let bad = Data("{\"frames\":[]}".utf8)
precondition((try? VMAFJob.checkedReport(bad)) == nil)
precondition((try? VMAFJob().score(URL(string:"https://example.invalid/a.mp4")!, clipB, tools: tools)) == nil)
print("PASS invalid report and remote input rejected")

func checkDiagnostics() throws {
    typealias Failure = VMAFJob.Failure
    func reason(_ line: String, code: Int32 = 1) -> String {
        Failure.fromCLI(Data(("framealign: " + line + "\n").utf8), exitCode: code).message
    }
    let limits = "requires 1-64 progressive frames per input, 1920x1080 YUV420P 8-bit limited-range BT.709 SDR, up to 30 fps, 256 MiB per file maximum."
    precondition(reason("reference " + limits) == Failure.profile(.reference).message)
    precondition(reason("candidate " + limits) == Failure.profile(.candidate).message)
    precondition(reason("scaled-range-conflict-A") == Failure.rangeConflict(.reference).message)
    precondition(reason("scaled-cadence-B") == Failure.cadence(.candidate).message)
    let noPairs = "No usable aligned pairs. No VMAF report written."
    precondition(reason(noPairs, code: 2) == Failure.unmatched.message)
    precondition(reason(noPairs) == Failure.unsupported.message)
    precondition(reason("Incorrect VMAF 1.0.16 3H model SHA-256.") == Failure.model.message)
    for text in ["Unknown /private/location.mp4", "candidate " + limits + "\nprivate",
                 String(repeating: "x", count: 513)] {
        precondition(reason(text) == Failure.unsupported.message)
    }
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: false,
                                            attributes: [.posixPermissions: 0o700])
    defer { try? FileManager.default.removeItem(at: temp) }
    let invalid = temp.appendingPathComponent("not-video.mp4")
    try Data("invalid MP4 control".utf8).write(to: invalid)
    do {
        _ = try VMAFJob().score(invalid, clipB, tools: tools)
        fatalError("Invalid MP4 accepted")
    } catch Failure.decode(.reference) {}
    let mov = temp.appendingPathComponent("original.mov")
    try FileManager.default.copyItem(at: clipA, to: mov)
    do {
        _ = try VMAFJob().score(mov, clipB, tools: tools)
        fatalError("MOV accepted")
    } catch Failure.format(.reference) {}
}
try checkDiagnostics()
print("PASS deck-specific profile, format and decode errors, no matches and sanitized diagnostics")

let cancelled = VMAFJob()
cancelled.cancel()
do {
    _ = try cancelled.score(clipA, clipB, tools: tools)
    fatalError("unexpected result")
} catch VMAFJob.Failure.cancelled {}
let interrupted = VMAFJob()
DispatchQueue.global().asyncAfter(deadline: .now()+0.1) { interrupted.cancel() }
do {
    _ = try interrupted.score(clipA, clipB, tools: tools)
    fatalError("unexpected result")
} catch VMAFJob.Failure.cancelled {}
print("PASS cancellation before and during scoring")

let json = try VMAFJob().score(clipA, clipB, tools: tools)
let parsed = try JSONSerialization.jsonObject(with: Data(json.utf8)) as! [String: Any]
let frames = parsed["frames"] as! [Any]
precondition(!json.contains(clipA.path) && !json.contains(clipB.path))
print("PASS scored", frames.count, "verified pairs")
var damaged = parsed
damaged["frames"] = Array(frames.dropLast())
let broken = try JSONSerialization.data(withJSONObject: damaged)
precondition((try? VMAFJob.checkedReport(broken)) == nil)
print("PASS an incomplete report cannot be returned to the page")
