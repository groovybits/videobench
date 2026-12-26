// SPDX-License-Identifier: LGPL-2.1-or-later
import CryptoKit
import Foundation

let root = URL(fileURLWithPath:CommandLine.arguments[1], isDirectory:true)
func pick(_ name: String) -> Pick { Pick(root.appendingPathComponent(name))! }
func hash(_ clip: Pick) throws -> String {
    SHA256.hash(data:try Data(contentsOf:clip.url)).map { String(format:"%02x",$0) }.joined()
}
func progress() -> Progress { Progress(totalUnitCount:0) }
if let bars = Pick(root.appendingPathComponent("bars.mp4")) {
    let stage = try CameraCopy.prepare(bars, inside:root, task:VMAFJob())
    _ = try stage.publish()
    print("PASS WebKit bars retain all decoded sample values and timestamps after copy")
}
let camera = pick("camera.mp4")
let original = try hash(camera)
let tools = try VMAFJob.Tools.installed()
for flag in ["true","false"] {
    do {
        _ = try VMAFJob().score(camera.url, camera.url, tools:tools, settings:Data("{\"assume709\":\(flag)}".utf8))
        fatalError("scored inconsistent original")
    } catch VMAFJob.Failure.rangeConflict(.reference) {}
}
for file in ["input.mp4","other.mp4"] {
    precondition((try? CameraCopy.prepare(pick(file), inside:root, task:VMAFJob())) == nil)
}
let cancelled = VMAFJob()
cancelled.cancel()
precondition((try? CameraCopy.prepare(camera, inside:root, task:cancelled)) == nil)
print("PASS rejected conflicting scores, other color profiles and cancelled preparation")

let copy = try CameraCopy.prepare(camera, inside:root, task:VMAFJob())
let saved = try copy.publish()
let a = pick((saved["folder"] as! String) + "/" + CameraCopy.name)
let bytes = try Data(contentsOf:a.url)
precondition(bytes.range(of:Data("User confirmed limited-range sRGB".utf8)) != nil)
let initialMatches = try hash(camera) == original
precondition(initialMatches && camera.current && camera.identity != a.identity)
precondition((try? CameraCopy.prepare(a, inside:root, task:VMAFJob())) == nil)
print("PASS checked H.264 picture values, AAC packets and timing, source unchanged")

let player = try Data(contentsOf:root.appendingPathComponent("bench.js"))
let recipe = try DeliveryEncode(settings:["codec":"av1","size":"source","fps":"source",
    "color":"source","range":"source","mode":"crf","crf":"22","avSpeed":"8"], player:player)
let (replacement, _) = try recipe.prepareDeckB(master:a, task:VMAFJob())
let b = replacement.file.source
let digests = try [hash(a), hash(b)]
let tape = try Tape.save(Tape.Settings(sides:["a","b"],startMs:[0,0],lengthMs:nil,preview:nil),
                         files:["a":a,"b":b], inside:root, progress:progress())
var recents = RecentTapes()
recents.record(manifest:Pick(tape.appendingPathComponent("Tape.json"))!,labels:[a.label,b.label])
let restored = try RecentTapes(data:recents.data).entries[0].reopen(progress:progress())
precondition(restored.manifest.settings.vmaf == nil)
let playback = try PlaybackCopy.prepare(restored.picks[1],task:VMAFJob())
let report = try VMAFJob().score(restored.picks[0].url,playback.source.url,tools:tools,settings:Data("{}".utf8))
let json = try JSONSerialization.jsonObject(with:Data(report.utf8)) as! [String:Any]
precondition(json["source_sha256"] as? [String] == digests)
let work = json["working"] as! [String:Any]
let decks = work["decks"] as! [[String:Any]]
precondition(decks.compactMap { $0["codec"] as? String } == ["h264","av1"])
precondition(work["assumed709"] as? [Bool] == [false,false])
precondition(work["sources"] as? [[Int]] == [[640,480],[640,480]])
precondition(work["pad"] as? [[Int]] == [[0,0,0,0],[0,0,0,0]])
precondition(decks.allSatisfy { $0["transfer"] as? String == "iec61966-2-1" &&
    $0["matrix"] as? String == "bt709" && $0["primaries"] as? String == "bt709" &&
    $0["tagged_range"] as? String == "limited" && ($0["filter"] as? String)?.contains("colorspace=") == true })
let alignment = json["alignment"] as! [String:Any]
let times = alignment["times_us"] as! [[Int]]
let pairs = alignment["pairs"] as! [[Int]]
precondition(times[0].count == 60 && times[0] == times[1] && times[0][31] == 1_001_667)
precondition(pairs.count == 60 && pairs.enumerated().allSatisfy { $0.offset == $0.element[0] && $0.offset == $0.element[1] })
print("PASS saved tape reopened, original AV1 measured, 60/60 pairs, source timing, 640×480, no bars or color assumptions")
