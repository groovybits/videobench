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

func checkReceipts(_ files: [Pick], _ payload: [[String:Any]]) throws {
    let url = files[0].url.deletingLastPathComponent().appendingPathComponent("manifest.json")
    let manifest = try JSONSerialization.jsonObject(with:Data(contentsOf:url)) as! [String:Any]
    let items = manifest["variants"] as! [[String:Any]]
    let requests = recipe["variants"] as! [[String:Any]]
    for i in items.indices {
        let receipt = payload[i]["receipt"] as! [String:Any]
        let rows = receipt["rows"] as! [[String:String]]
        precondition(NSDictionary(dictionary:receipt).isEqual(to:items[i]["receipt"] as! [String:Any]))
        precondition(receipt["schema"] as? String == "videobench.encode-check.v1" &&
                     rows.map { $0["option"]! } == ["Video","Rate","Preset","Pixel format","Size","Timing","GOP","Audio"])
        let crf = requests[i]["crf"] as! Int
        precondition(rows[1]["requested"] == "CRF \(crf)" && rows[1]["resolved"] == "-crf \(crf)" &&
                     rows[1]["observed"]!.hasSuffix("kb/s file average") && rows[4]["observed"] == "1920x1080")
    }
    let bytes = try Data(contentsOf:files[0].url)
    let receipt = items[0]["receipt"] as! [String:Any]
    let rows = receipt["rows"] as! [[String:String]]
    func accepts(_ changes: [String:Any], data: Data? = nil) -> Bool {
        let item = items[0].merging(changes) { _, new in new }
        return QuickEncodes.receipt(item,request:requests[0],index:0,file:files[0],data:data ?? bytes) != nil
    }
    var changed = bytes
    changed[0] ^= 1
    precondition(accepts([:]) && !accepts([:],data:changed))
    let invalid: [[String:Any]] = [
        ["id":"VB02"],["file":files[1].label],["bytes":files[0].size+1],["sha256":items[1]["sha256"]!],
        ["same_window_pts":1],["same_window_pts":false],["receipt":NSNull()],["receipt":items[1]["receipt"]!],
        ["receipt":["schema":"other","rows":rows]],["receipt":receipt.merging(["path":"/private"]) { _, new in new }],
        ["receipt":["schema":receipt["schema"]!,"rows":Array(rows.dropLast())]]
    ]
    for fields in invalid { precondition(!accepts(fields)) }
    func table(_ rows: [[String:String]]) -> [String:Any] { ["schema":receipt["schema"]!,"rows":rows] }
    for (field,value) in [("option","Audio"),("path","private"),("status","warning"),("observed",""),
                          ("resolved","line\nbreak"),("requested","é"),("observed",String(repeating:"a",count:129))] {
        var bad = rows
        bad[0][field] = value
        precondition(!accepts(["receipt":table(bad)]))
    }
    var drift = rows
    drift[5]["status"] = "warning"
    drift[5]["observed"] = "16 frames, 24/1 fps average, source timestamps differ"
    precondition(!accepts(["receipt":table(drift)]))
    precondition(accepts(["same_window_pts":false,"receipt":table(drift)]))
    print("PASS per-file receipts, request order, SHA-256, source clock warning and malformed readbacks")
}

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
        precondition(metadata.keys.sorted() == ["base64","mime","modified","name","receipt","size"])
        precondition(pick.current && pick.matches(metadata) && !batch.files[1-i].matches(metadata))
        let bytes = try Data(contentsOf: pick.url)
        precondition(metadata["mime"] as? String == "video/mp4" &&
                     Data(base64Encoded:metadata["base64"] as! String) == bytes)
    }
    try checkReceipts(batch.files,payload)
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

// The encoder can finish and release its own worker before the player
// accepts the output. A selected pick must still own the temporary movie.
func makeCopy(_ original: Pick) throws -> Pick {
    let single = try QuickEncodes.settings(["schema":"videobench.sweep.v1","seconds":"end",
        "variants":[["crf":22,"preset":"fast","width":320,"height":180]]] as [String:Any])
    let batch = try QuickEncodes()
    _ = try batch.run(master:original, settings:single, directory:tools, task:VMAFJob())
    return batch.files[0]
}

func checkRoutes() throws -> [URL] {
    let source = try makeCopy(master)
    precondition(source.current)
    let copy = try makeCopy(source)
    precondition(source.current && copy.current && source.identity != copy.identity)
    for from in ["a","b"] {
        for to in ["a","b"] {
            var decks = [from:source, (from == "a" ? "b" : "a"):master]
            let grant = QuickEncodes.Replacement(from:from, to:to, master:source,
                previous:decks[to]?.identity, files:[copy])
            let request: [String:Any] = ["op":"select","side":to,"source":"encode","token":grant.token,
                "name":copy.label,"size":copy.size,"modified":copy.modified.timeIntervalSince1970*1000]
            for (key,wrong) in [("side",to == "a" ? "b" : "a"), ("token","stale"), ("name","other.mp4")] {
                var stale = request
                stale[key] = wrong
                precondition(grant.selected(stale,decks:decks) == nil)
            }
            var changed = decks
            changed[to] = nil
            precondition(grant.selected(request,decks:changed) == nil)
            changed = decks
            changed[from] = nil
            precondition(grant.selected(request,decks:changed) == nil)
            let other = to == "a" ? "b" : "a"
            let untouched = decks[other]!.identity
            decks[to] = grant.selected(request,decks:decks)
            precondition(decks[to]?.identity == copy.identity && decks[other]?.identity == untouched)
            precondition(grant.selected(request,decks:decks) == nil)
        }
    }
    return [source.url,copy.url]
}
let copies = try checkRoutes()
precondition(copies.allSatisfy { !FileManager.default.fileExists(atPath:$0.path) })
print("PASS all four REC routes, refused stale selections, independent output lifetimes and cleanup")

// The full batch has no two-output tape grant. A requested cadence change
// also differs from a source-clock mismatch and must not show a warning.
func checkFullSweep() throws {
    let variants: [[String:Any]] = (1...6).map { i in
        ["preset":"ultrafast","bitrate_kbps":i*100,"fps":"30","width":320,"height":180]
    }
    let settings = try QuickEncodes.settings(["schema":"videobench.sweep.v1","seconds":"end",
                                             "variants":variants] as [String:Any])
    let batch = try QuickEncodes()
    let files = try batch.run(master:master, settings:settings, directory:tools, task:VMAFJob())
    precondition(files.count == 6 && batch.files.count == 6)
    for (i,file) in files.enumerated() {
        let receipt = file["receipt"] as! [String:Any]
        let rows = receipt["rows"] as! [[String:String]]
        precondition(rows[1]["requested"] == "\((i+1)*100) kb/s" && rows[4]["observed"] == "320x180" &&
                     rows[5]["status"] == "match")
    }
    print("PASS six ordered bitrate receipts and explicit frame-rate conversion")
}
try checkFullSweep()

func checkBalanced(_ pick: Pick, camera: Bool) throws -> Int {
    let settings = try QuickEncodes.settings(["schema":"videobench.sweep.v1","seconds":"end",
        "variants":[["crf":22,"preset":"fast","max_gop":48]]] as [String:Any])
    let batch = try QuickEncodes()
    let files = try batch.run(master:pick, settings:settings, directory:tools, task:VMAFJob())
    precondition(files.count == 1 && batch.files.count == 1 && pick.current)
    let receipt = files[0]["receipt"] as! [String:Any]
    let rows = receipt["rows"] as! [[String:String]]
    precondition(rows[1]["requested"] == "CRF 22" && rows[6]["resolved"] == "-g 48")
    if camera {
        precondition(rows[3]["observed"]?.hasSuffix("(full range)") == true &&
                     rows[4]["observed"] == "640x360" && rows[5]["status"] == "match")
    }
    let reader = try MovieReader(url:batch.files[0].url, startUs:0, endUs:2_000_000, width:64, height:36)
    var count = 0
    while try reader.next() != nil { count += 1 }
    precondition(count == (camera ? 59 : 16))
    return count
}

func checkTake() throws {
    let root = tools.deletingLastPathComponent()
    let bytes = try Data(contentsOf:root.appendingPathComponent("take.mp4"))
    let take = CameraTake(["op":"startTake","side":"a","kind":"camera",
                           "stamp":1_764_081_234_567,"size":bytes.count], in:root)!
    for offset in stride(from:0, to:bytes.count, by:CameraTake.chunkSize) {
        try take.append(["op":"appendTake","token":take.token,"offset":offset,
                         "data":bytes.dropFirst(offset).prefix(CameraTake.chunkSize).base64EncodedString()])
    }
    let pick = take.selected(["op":"select","side":"a","source":"take","token":take.token])!
    _ = try checkBalanced(pick, camera:true)
    let original = try Data(contentsOf:pick.url)
    precondition(original == bytes && pick.current)
    print("PASS full-range camera take on A, Balanced to B, original intact and 59 pictures decoded")
}
try checkTake()

func checkProgram(_ program: Int) throws {
    let multiplex = tools.deletingLastPathComponent().appendingPathComponent("programs.ts")
    let copies = try TransportMovie.prepare([multiplex], task:VMAFJob(), choose:{ _,choices in
        precondition(choices.count == 3)
        return choices.firstIndex { $0.hasPrefix("Program \(program) ·") }
    })
    let pick = copies[0]
    precondition(pick.recording?.program == program && pick.recording?.pid == program*256+1 && !pick.isPreviewProxy)
    let count = try checkBalanced(pick, camera:program == 2)
    print("PASS native program \(program) from three-service TS, encoded and decoded \(count) pictures")
}
try checkProgram(1)
try checkProgram(2)
for (tag, expected) in [("quick-space","336 MiB"), ("quick-limit","48 MiB")] {
    let code = Data(("framealign: " + tag + "\n").utf8)
    precondition(VMAFJob.Failure.fromCLI(code, exitCode:1).message.contains(expected))
    precondition(!VMAFJob.Failure.fromCLI(code + Data([10]), exitCode:1).message.contains(expected))
}
