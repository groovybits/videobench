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
