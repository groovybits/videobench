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
