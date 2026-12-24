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
