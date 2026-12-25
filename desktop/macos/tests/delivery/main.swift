// SPDX-License-Identifier: LGPL-2.1-or-later
import Foundation

let temp = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let server = try StaticServer(root:temp.appendingPathComponent("Resources/Web"))
let player = server.deliveryPlayer!
let response = server.reply(method:"GET", target:"/\(server.token)/lab/videobench/bench.js",
                            headers:["host":"127.0.0.1:\(server.port)"])
precondition(response.status == 200 && response.body == player)
print("PASS delivery validator uses the exact player served from staged Resources/Web")
let url = temp.appendingPathComponent("Selected deck A's master.mp4")
let master = Pick(url)!
let common = ["size":"320x180", "fps":"24", "speed":"veryfast", "bitrate":"500", "segment":"1", "gop":"24"]
func recipe(_ options: [String:String]) throws -> DeliveryEncode {
    try DeliveryEncode(settings:common.merging(options) { _,new in new }, player:player)
}
func entries() throws -> [String] {
    try FileManager.default.contentsOfDirectory(atPath: temp.path).sorted()
}

// Ignore similarly named encoders, wrong media types and raw diagnostic text.
let sample = """
Encoders:
 ------
 V....D libx264rgb     RGB only
 V....D libx264        /private/encoder
 A....D libx265        wrong media type
 A..... aac_at         alternate AAC
 Abogus aac            malformed flags
 A..... mp2            MPEG audio
 V..... /private/tool  diagnostic
"""
let limited = try DeliveryEncode.Capabilities(listing: sample) { name in
    precondition(name == "libx264")
    return "Encoder libx264 [encoder]:\n    Supported pixel formats: yuv420p yuvj420p /private/path\n"
}
precondition(limited.encoders == ["libx264", "mp2"] && limited.pixelFormats == ["libx264":["yuv420p"]])
let silent = try recipe(["audio":"none"])
let defaultRecipe = try recipe([:])
let unsupportedPixels = try recipe(["audio":"none", "pixel":"yuv420p10le"])
let missingVideo = try recipe(["audio":"none", "codec":"hevc"])
precondition(limited.supports(silent) && !limited.supports(defaultRecipe) &&
             !limited.supports(unsupportedPixels) && !limited.supports(missingVideo))
precondition((try? DeliveryEncode.Capabilities(listing: sample) { _ in "Encoder libx264rgb [RGB]:" }) == nil)
precondition((try? DeliveryEncode.Capabilities(listing: "") { _ in "" }) == nil)
print("PASS exact delivery encoder and pixel-format matching, missing audio and malformed replies")

let report = try DeliveryEncode.capabilities()
let payload = try JSONSerialization.data(withJSONObject: report.payload)
precondition(!String(decoding: payload, as: UTF8.self).contains("/") && report.payload.count == 2)
precondition(report.supports(defaultRecipe) && report.encoders.contains("pcm_s16le") &&
             report.pixelFormats["prores_ks"]?.contains("yuv422p10le") == true)
print("PASS local delivery probe", report.encoders, report.pixelFormats)

// Neither untrusted settings nor an unmarked source can supply executable text.
for bad: Any in [["codec":"h264", "argv":"-y"], ["size":"320x180;throw Error()"],
                 ["container":"../missing"], ["audio":"file:/tmp/no"], ["bitrate":"-1"],
                 ["codec":1], ["input":"input.mov"], ["__proto__":"x"]] {
    precondition((try? DeliveryEncode(settings:bad, player:player)) == nil)
}
precondition((try? DeliveryEncode(settings:common, player:Data())) == nil)
precondition((try? DeliveryEncode(settings:common, player:player + player)) == nil)
precondition(!DeliveryEncode.supported(Pick(url, label:"Sample (TS preview).mp4")!))
let raw = temp.appendingPathComponent("raw.ts")
try Data([1,2,3]).write(to: raw)
precondition(!DeliveryEncode.supported(Pick(raw)!))
for format in ["mp4", "ts", "hls", "mov"] {
    let plan = try recipe(format == "mov" ?
        ["container":"mov", "codec":"prores", "profile":"hq", "pixel":"yuv422p10le", "audio":"pcm"] :
        ["container":format])
    let stage = try plan.run(master:master, parent:temp, task:VMAFJob())
    let delivered = try stage.publish()
    let file = delivered["file"] as! String
    let folder = delivered["folder"] as! String
    precondition(file == (format == "hls" ? "output.m3u8" : "output." + format))
    precondition((delivered["files"] as! Int) >= (format == "hls" ? 3 : 1))
    precondition((try? stage.publish()) == nil)
    precondition(folder.hasPrefix("VideoBench Delivery ") && !folder.contains("/"))
    print("PASS",format,file,delivered["files"]!)
}
// A temporary copy uses the same declarative settings as delivery to a
// folder. Only the single verified, selected file can become the B grant.
for options in [["container":"ts"], ["container":"hls"], ["scan":"tff", "fps":"25"],
                ["container":"webm", "codec":"vp9", "audio":"opus"],
                ["container":"mxf", "codec":"mpeg2", "audio":"pcm"],
                ["pixel":"yuv420p10le"], ["codec":"av1","pixel":"yuv420p10le"], ["audio":"ac3"]] {
    let folderOnly = try recipe(options)
    precondition(!folderOnly.supportsDeckB)
    do {
        _ = try folderOnly.prepareDeckB(master:master, task:VMAFJob())
        fatalError("Unexpected deck format")
    } catch DeliveryEncode.Failure.deckFormat {}
}
let deinterlaced = try recipe(["scan":"deinterlace", "codec":"hevc", "pixel":"yuv420p10le"])
precondition(deinterlaced.supportsDeckB)
print("PASS folder-only profiles and interlace rejected before a deck encode")

func checkDeck(_ options: [String:String], ext: String, copy: Bool = false) throws -> URL {
    let plan = try recipe(options.merging(["trimStart":"0.500","trimLength":"1.000"]) { _,v in v })
    precondition(plan.supportsDeckB)
    let av1 = options["codec"] == "av1"
    var selected: Pick?
    let fileURL: URL
    do {
        let (grant, payload) = try plan.prepareDeckB(master:master, task:VMAFJob())
        fileURL = grant.file.url
        let name = payload["name"] as! String
        let bytes = Data(base64Encoded:payload["base64"] as! String)!
        let stored = try Data(contentsOf:fileURL)
        let fields: Set<String> = ["name","modified","size","mime","base64"]
        precondition(Set(payload.keys) == (grant.file.original == nil ? fields : fields.union(["original"])))
        precondition(name.hasPrefix("VideoBench-B-") && name.hasSuffix("." + ext))
        precondition(name == fileURL.lastPathComponent && fileURL != url && bytes == stored)
        precondition(payload["mime"] as? String == (ext == "mp4" ? "video/mp4" : "video/quicktime"))
        // WebKit sends numbers as NSNumber, including integral millisecond timestamps.
        let metadata: [String:Any] = ["op":"select", "side":"b", "source":"delivery", "name":name,
                                      "modified":payload["modified"]!, "size":bytes.count]
        let request = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject:metadata)) as! [String:Any]
        var picker = request
        picker["source"] = nil
        precondition(grant.selected(picker, source:master) == nil)
        for change: [String:Any] in [["source":"picker"], ["slot":0], ["size":bytes.count + 1], ["modified":0],
                                    ["name":"other.mp4"], ["side":"a"]] {
            let forged = request.merging(change) { _,v in v }
            precondition(grant.selected(forged, source:master) == nil)
        }
        precondition(grant.selected(request, source:nil) == nil)
        precondition(grant.selected(request, source:grant.file) == nil)
        selected = grant.selected(request, source:master)
        precondition(selected?.identity == grant.file.identity)
        precondition(selected?.source.identity != master.identity && selected?.recording == nil)
        if av1 {
            let delivery = grant.file.source
            if let original = grant.file.original {
                precondition(name == original.url.deletingPathExtension().lastPathComponent + " (AV1 playback).mp4")
                precondition(original.identity == selected?.source.identity && original.identity != grant.file.identity)
                precondition(original.size + bytes.count <= QuickEncodes.limit)
                var wrong = request
                wrong["name"] = original.label
                precondition(grant.selected(wrong, source:master) == nil)
            }
            let save = payload["original"] as? [String:Any] ?? payload
            let download = Data(base64Encoded:save["base64"] as! String)!
            let originalBytes = try Data(contentsOf:delivery.url)
            precondition(Set(save.keys) == fields && save["mime"] as? String == "video/mp4")
            precondition(save["name"] as? String == delivery.label && download == originalBytes)
            try download.write(to:temp.appendingPathComponent("saved-av1.mp4"), options:.withoutOverwriting)
            print("PASS AV1 MP4 delivery, exact download bytes, B uses", grant.file.original == nil ? "native AV1" : "H.264 playback")
        } else {
            precondition(grant.file.original == nil)
            if copy {
                try bytes.write(to: temp.appendingPathComponent("trimmed." + ext), options:.withoutOverwriting)
            }
        }
    }
    // A retained Pick, including one held by an analysis or save operation,
    // owns the file after the pending delivery has gone out of scope.
    precondition(selected?.current == true && master.current)
    let reader = try MovieReader(url:fileURL, startUs:0, endUs:3_000_000, width:64, height:36)
    var times = [Int]()
    while let frame = try reader.next() { times.append(frame.timeUs) }
    reader.cancel()
    precondition(times == (0..<24).map { Int((Double($0) * 1_000_000 / 24).rounded()) })
    let sourceURL = selected!.source.url
    selected = nil
    precondition(!FileManager.default.fileExists(atPath:sourceURL.path))
    return fileURL
}

let h264 = try checkDeck(["audio":"aac"],ext:"mp4",copy:true)
let mov = try checkDeck(["container":"mov","codec":"prores","profile":"hq",
                         "pixel":"yuv422p10le","audio":"pcm"],ext:"mov",copy:true)
precondition(!FileManager.default.fileExists(atPath:h264.path) && !FileManager.default.fileExists(atPath:mov.path))
if report.encoders.contains("libsvtav1") {
    let av1 = try checkDeck(["codec":"av1","audio":"aac","avSpeed":"8"], ext:"mp4")
    precondition(!FileManager.default.fileExists(atPath:av1.path))
}
if report.encoders.contains("libx265") {
    let hevc = try checkDeck(["codec":"hevc","audio":"none"],ext:"mp4")
    precondition(!FileManager.default.fileExists(atPath:hevc.path))
}
print("PASS B grant, exact file bytes, 24 trimmed presentation timestamps, audio profiles and private cleanup")
do {
    let (proposal, payload) = try silent.prepareDeckB(master:master, task:VMAFJob())
    var request = payload
    request["op"] = "select"
    request["source"] = "delivery"
    request["side"] = "b"
    request["mime"] = nil
    request["base64"] = nil
    request = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject:request)) as! [String:Any]
    precondition(proposal.selected(request, source:master) != nil)
    try Data([1,2,3]).write(to:proposal.file.url, options:.atomic)
    precondition(proposal.selected(request, source:master) == nil)
}
let aborted = VMAFJob()
aborted.cancel()
do {
    _ = try silent.prepareDeckB(master:master, task:aborted)
    fatalError("Cancelled delivery created a grant")
} catch VMAFJob.Failure.cancelled {}
let huge = try recipe(["container":"mov","codec":"prores","profile":"4444","pixel":"yuv444p10le",
                       "fps":"60","size":"3840x2160","audio":"none"])
do {
    _ = try huge.prepareDeckB(master:master, task:VMAFJob())
    fatalError("Oversized delivery created a grant")
} catch DeliveryEncode.Failure.deckLimit {
    let note = DeliveryEncode.Failure.message(DeliveryEncode.Failure.deckLimit)
    precondition(note.contains("48 MiB") && note.contains("Encode to folder"))
}
print("PASS changed, cancelled and oversized B deliveries produce no usable grant")

let before = try entries()
let cancelled = VMAFJob()
let plan = try recipe(["size":"1920x1080","speed":"veryslow"])
let stop = DispatchWorkItem {
    // Wait for the new directory before cancelling an active FFmpeg child.
    for _ in 0..<300 {
        if (try? entries().contains { $0.hasPrefix(".videobench-delivery-") }) == true { break }
        usleep(10_000)
    }
    usleep(150_000)
    cancelled.cancel()
}
DispatchQueue.global().async(execute: stop)
do {
    _ = try plan.run(master:master, parent:temp, task:cancelled)
    fatalError("Cancelled encode finished")
} catch VMAFJob.Failure.cancelled {}
stop.wait()
let after = try entries()
precondition(before == after && master.current)
try Data([1,2,3]).write(to: url, options: .atomic)
precondition(!DeliveryEncode.supported(master))
print("PASS invalid settings, unmarked source, preview, raw TS, cancellation cleanup and replaced grant")
