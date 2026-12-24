// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let args = CommandLine.arguments
let tools = URL(fileURLWithPath: args[1], isDirectory: true)
let master = Pick(URL(fileURLWithPath: args[2]))!
let recipe: [String:Any] = ["schema":"videobench.sweep.v1", "seconds":"end", "start_seconds":0,
    "variants":[["crf":21,"preset":"fast"], ["crf":27,"preset":"fast"]]]
let config = try QuickEncodes.settings(recipe)
let stopped = VMAFJob()
stopped.cancel()
do {
    _ = try QuickEncodes().run(master:master, settings:config, directory:tools, task:stopped)
    fatalError("Cancelled request started")
} catch VMAFJob.Failure.cancelled {}
var invalid = recipe
invalid["path"] = "/unexpected"
let rejected = try QuickEncodes.settings(invalid)
precondition((try? QuickEncodes().run(master:master, settings:rejected, directory:tools, task:VMAFJob())) == nil)
precondition((try? QuickEncodes.settings(["schema":"videobench.sweep.v1","variants":[]])) == nil)
print("PASS cancel, unknown fields and empty sweep rejected")

func encode() throws -> URL {
    let batch = try QuickEncodes()
    let payload = try batch.run(master:master, settings:config, directory:tools, task:VMAFJob())
    precondition(payload.count == 2 && batch.files.count == 2 && master.current)
    let folder = batch.files[0].url.deletingLastPathComponent().deletingLastPathComponent()
    let attributes = try FileManager.default.attributesOfItem(atPath: folder.path)
    precondition(attributes[.posixPermissions] as? Int == 0o700)
    for i in [0, 1, 0] {
        let pick = batch.files[i]
        var metadata = payload[i]
        metadata["modified"] = Double(metadata["modified"] as! Int)
        precondition(metadata.keys.sorted() == ["base64","mime","modified","name","size"])
        precondition(pick.current && pick.matches(metadata) && !batch.files[1-i].matches(metadata))
        let bytes = try Data(contentsOf: pick.url)
        precondition(metadata["mime"] as? String == "video/mp4" &&
                     Data(base64Encoded:metadata["base64"] as! String) == bytes)
    }
    try checkPair(master: master, outputs: batch.files, recipe: config)
    if args.contains("--score") {
        let result = try VMAFJob().score(master.url, batch.files[0].url, tools: .installed())
        let report = try JSONSerialization.jsonObject(with:Data(result.utf8)) as! [String:Any]
        precondition((report["frames"] as? [Any])?.count == 16)
        print("PASS VMAF scored all 16 generated tagged SDR pictures")
    }
    return folder
}
let folder = try encode()
precondition(!FileManager.default.fileExists(atPath:folder.path))
print("PASS two encodes, private folder, exact bridge bytes, native B1/B2/B1 grants and cleanup")

func checkProgram() throws {
    let multiplex = tools.deletingLastPathComponent().appendingPathComponent("programs.ts")
    let copies = try TransportMovie.prepare([multiplex], task:VMAFJob(), choose:{ _,choices in
        precondition(choices.count == 3)
        return choices.firstIndex { $0.hasPrefix("Program 1 ·") }
    })
    let pick = copies[0]
    precondition(pick.recording?.program == 1 && pick.recording?.pid == 257 && !pick.isPreviewProxy)
    let settings = try QuickEncodes.settings(["schema":"videobench.sweep.v1","seconds":"end",
        "variants":[["crf":22,"preset":"fast","max_gop":48]]] as [String:Any])
    let batch = try QuickEncodes()
    let files = try batch.run(master:pick, settings:settings, directory:tools, task:VMAFJob())
    precondition(files.count == 1 && batch.files.count == 1 && pick.current)
    let reader = try MovieReader(url:batch.files[0].url, startUs:0, endUs:2_000_000, width:64, height:36)
    var count = 0
    while try reader.next() != nil { count += 1 }
    precondition(count == 16)
    print("PASS native first program from three-service TS, encoded and decoded 16 pictures")
}
try checkProgram()
for (tag, expected) in [("quick-space","336 MiB"), ("quick-limit","48 MiB")] {
    let code = Data(("framealign: " + tag + "\n").utf8)
    precondition(VMAFJob.Failure.fromCLI(code, exitCode:1).message.contains(expected))
    precondition(!VMAFJob.Failure.fromCLI(code + Data([10]), exitCode:1).message.contains(expected))
}
